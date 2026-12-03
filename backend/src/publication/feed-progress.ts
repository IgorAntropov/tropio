import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { IdentityService } from '../identity/identity.service.js';
import type { PublicOrganizer } from '../identity/identity.service.js';
import { AchievementFeedIndex } from '../social/achievement-feed-index.js';
import { SocialFriendships } from '../social/friendships.js';
import {
  travelMilestone,
  travelMilestoneCounts,
} from '../social/profile-rules.js';
import type { FeedAchievement } from '../social/profile-rules.js';
import { ProfileTrips } from '../travel/profile-trips.js';
import type { CompletionMilestone } from '../travel/profile-trips.js';
import type {
  FeedPosition,
  TravelFeedQuery,
} from '../travel/public-catalog.js';
import { CatalogService } from './catalog.service.js';
import { FeedAchievements } from './feed-achievements.js';
import type { AchievementMilestone } from './feed-achievements.js';

type Scope = 'friends' | 'world' | 'profile';
type ProgressQuery = TravelFeedQuery & { scope: Scope };
type Milestone = CompletionMilestone | AchievementMilestone;

function latestFirst(a: FeedPosition, b: FeedPosition) {
  return b.published_at.localeCompare(a.published_at) || b.id.localeCompare(a.id);
}

function completionGroup(candidate: Milestone): 'travel' | 'organizing' | undefined {
  if ('completed' in candidate) {
    return 'travel';
  }
  if (candidate.progress.group === 'organizing') {
    return 'organizing';
  }
}

function matchesQuery(query: TravelFeedQuery) {
  const excluded = new Set(query.excludeIds);
  const owners = query.owners && new Set(query.owners);
  return (item: Milestone) => (!owners || owners.has(item.participant_id)) && !excluded.has(item.id)
    && (!query.asOf || item.published_at <= query.asOf) && (!query.after || latestFirst(query.after, item) < 0);
}

export interface FeedProgressEntry extends FeedPosition {
  kind: 'progress';
  audience: 'world' | 'friends' | 'private';
  text: '';
  photos: [];
  organizer: PublicOrganizer;
  progress: ReturnType<typeof travelMilestone> | FeedAchievement;
}

@Injectable()
export class FeedProgress {
  constructor(
    @Inject(ProfileTrips) private readonly trips: ProfileTrips,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(SocialFriendships) private readonly friendships: SocialFriendships,
    @Inject(FeedAchievements) private readonly achievements: FeedAchievements,
    @Inject(AchievementFeedIndex) private readonly index: AchievementFeedIndex,
  ) {}

  private async publicSources(ids: string[]) {
    if (!ids.length) {
      return new Set<string>();
    }
    const results = await this.catalog.listFeedTrips({ owners: null, includeIds: ids, limit: ids.length });
    return new Set(results.map(({ candidate }) => candidate.tripId));
  }

  async publicTravelCount(authorId: string) {
    return (await this.publicSources(await this.trips.publishedCompletionTripIds(authorId))).size;
  }

  async positions(ids: string[], asOf: string) {
    const anchors = (await this.indexedMilestones(ids, asOf)).filter(item => item.published_at <= asOf);
    const completionVisibility = await this.completionSourceVisibility(anchors);
    return anchors.filter(item => !completionGroup(item) || completionVisibility.get(item.id))
      .map(({ id, published_at }) => ({ id, published_at }));
  }

  private completionSourceVisibility(candidates: Milestone[]) {
    const sources = candidates.flatMap((candidate) => {
      const kind = completionGroup(candidate);
      const { id, participant_id, source_ids } = candidate;
      return kind
        ? [{
            id,
            participant_id,
            source_ids,
            kind,
          }]
        : [];
    });
    return this.trips.completionSourceVisibility(sources);
  }

  private async anchorCompletions(candidates: CompletionMilestone[]) {
    const rows = await this.index.completionEntries(candidates.map(candidate => candidate.id), candidates);
    const byId = new Map(rows.map(row => [row.id, row]));
    return candidates.flatMap((candidate) => {
      const anchor = byId.get(candidate.id);
      return anchor?.participant_id === candidate.participant_id && anchor.completed === candidate.completed ? [anchor] : [];
    });
  }

  private async indexedMilestones(ids: string[], asOf?: string, connection?: PoolClient) {
    const [travel, achievements] = connection
      ? [await this.index.completionEntries(ids, [], connection), await this.achievements.find(ids, connection)]
      : await Promise.all([this.index.completionEntries(ids), this.achievements.find(ids)]);
    const indexed = [...travel, ...achievements];
    if (connection) {
      return indexed;
    }
    const indexedIds = new Set(indexed.map(anchor => anchor.id));
    const missingIds = ids.filter(id => !indexedIds.has(id));
    if (!missingIds.length) {
      return indexed;
    }
    const candidates = await this.trips.milestones(travelMilestoneCounts, {
      owners: null,
      asOf,
      includeIds: missingIds,
      limit: missingIds.length,
    });
    return [...indexed, ...await this.anchorCompletions(candidates)];
  }

  private async visible(viewerId: string, scope: Scope, candidates: Milestone[], connection?: PoolClient): Promise<FeedProgressEntry[]> {
    if (!candidates.length) {
      return [];
    }
    const authors = [...new Set(candidates.map(candidate => candidate.participant_id))];
    const [profiles, friends] = await Promise.all([
      this.identity.achievementProfiles(authors),
      scope !== 'world' && authors.some(author => author !== viewerId) ? this.friendships.activeFriendIds(viewerId, connection) : [],
    ]);
    const connections = new Set(friends);
    const allowed = candidates.filter(({ participant_id }) => {
      const audience = profiles.get(participant_id)?.audience;
      if (!audience || (scope === 'world' && audience !== 'world')) {
        return false;
      }
      return participant_id === viewerId || (
        (scope !== 'friends' || connections.has(participant_id))
        && (audience === 'world' || (audience === 'friends' && connections.has(participant_id)))
      );
    });
    const sourceIds = [...new Set(allowed.flatMap(candidate => candidate.source_ids))];
    const publicSources = await this.publicSources(sourceIds);
    const completionVisibility = await this.completionSourceVisibility(allowed);
    return allowed.flatMap((candidate) => {
      const { id, published_at, participant_id, source_ids } = candidate;
      const publishedCompletions = completionGroup(candidate) ? completionVisibility.get(id) : true;
      if (publishedCompletions === undefined) {
        return [];
      }
      const publicSourcesOnly = publishedCompletions && source_ids.every(source => publicSources.has(source));
      if (!publicSourcesOnly && (participant_id !== viewerId || scope === 'world')) {
        return [];
      }
      const { organizer, audience } = profiles.get(participant_id)!;
      return [{
        id,
        kind: 'progress',
        audience: publicSourcesOnly ? audience : 'private',
        published_at,
        text: '',
        photos: [],
        organizer,
        progress: 'progress' in candidate ? candidate.progress : travelMilestone(candidate.completed),
      }];
    });
  }

  async list(viewerId: string, query: ProgressQuery) {
    if (query.includeIds) {
      const anchors = await this.indexedMilestones(query.includeIds, query.asOf);
      const matched = anchors.filter(matchesQuery(query)).sort(latestFirst);
      return (await this.visible(viewerId, query.scope, matched)).slice(0, query.limit);
    }
    const [travel, achievements] = await Promise.all([this.travelEntries(viewerId, query), this.achievementEntries(viewerId, query)]);
    return [...travel, ...achievements].sort(latestFirst).slice(0, query.limit);
  }

  private async achievementEntries(viewerId: string, query: ProgressQuery) {
    const matched = matchesQuery(query);
    const milestones = await this.achievements.list(query.owners, query.scope === 'world' ? null : viewerId);
    const candidates = milestones.filter(matched).sort(latestFirst);
    const results: FeedProgressEntry[] = [];
    const batch = Math.max(16, query.limit);
    for (let offset = 0; offset < candidates.length && results.length < query.limit; offset += batch) {
      const selection = candidates.slice(offset, offset + batch);
      const visible = new Set((await this.visible(viewerId, query.scope, selection)).map(item => item.id));
      const kept = await this.achievements.remember(selection.filter(item => visible.has(item.id)));
      results.push(...await this.visible(viewerId, query.scope, kept.filter(matched)));
    }
    return results.sort(latestFirst).slice(0, query.limit);
  }

  private async travelEntries(viewerId: string, query: ProgressQuery) {
    const results: FeedProgressEntry[] = [];
    const batch = Math.max(16, query.limit);
    const matched = matchesQuery(query);
    let { after } = query;
    do {
      const facts = await this.trips.milestones(travelMilestoneCounts, { ...query, after, limit: batch });
      const anchors = await this.anchorCompletions(facts);
      results.push(...await this.visible(viewerId, query.scope, anchors.filter(matched)));
      after = facts.length === batch ? facts.at(-1) : undefined;
    } while (after && results.length < query.limit);
    return results.sort(latestFirst).slice(0, query.limit);
  }

  async readableEntry(id: string, viewerId: string, connection?: PoolClient) {
    if (connection) {
      const anchors = await this.indexedMilestones([id], undefined, connection);
      return (await this.visible(viewerId, 'profile', anchors, connection))[0];
    }
    return (await this.list(viewerId, {
      owners: null,
      includeIds: [id],
      limit: 1,
      scope: 'profile',
    }))[0];
  }

  async canRead(id: string, viewerId: string, connection?: PoolClient) {
    return Boolean(await this.readableEntry(id, viewerId, connection));
  }
}
