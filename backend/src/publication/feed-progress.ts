import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { IdentityService } from '../identity/identity.service.js';
import type { PublicOrganizer } from '../identity/identity.service.js';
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
  ) {}

  private async publicSources(ids: string[]) {
    if (!ids.length) {
      return new Set<string>();
    }
    const results = await this.catalog.listFeedTrips({ owners: null, includeIds: ids, limit: ids.length });
    return new Set(results.map(({ candidate }) => candidate.tripId));
  }

  async publicTravelCount(authorId: string) {
    return (await this.publicSources(await this.trips.completionTripIds(authorId))).size;
  }

  async positions(ids: string[], asOf: string) {
    const [travel, achievements] = await Promise.all([this.trips.milestonePositions(ids, asOf), this.achievements.find(ids)]);
    return [...travel, ...achievements.filter(item => item.published_at <= asOf)];
  }

  private async visible(viewerId: string, scope: Scope, candidates: Milestone[]): Promise<FeedProgressEntry[]> {
    if (!candidates.length) {
      return [];
    }
    const authors = [...new Set(candidates.map(candidate => candidate.participant_id))];
    const [profiles, friends] = await Promise.all([
      this.identity.achievementProfiles(authors),
      scope !== 'world' && authors.some(author => author !== viewerId) ? this.friendships.activeFriendIds(viewerId) : [],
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
    return allowed.flatMap((candidate) => {
      const { id, published_at, participant_id, source_ids } = candidate;
      const publicSourcesOnly = source_ids.every(source => publicSources.has(source));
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
    const [travel, achievements] = await Promise.all([this.travelEntries(viewerId, query), this.achievementEntries(viewerId, query)]);
    return [...travel, ...achievements].sort(latestFirst).slice(0, query.limit);
  }

  private async achievementEntries(viewerId: string, query: ProgressQuery) {
    const exclude = new Set(query.excludeIds);
    const owners = query.owners && new Set(query.owners);
    const matched = (item: AchievementMilestone) => (!owners || owners.has(item.participant_id)) && !exclude.has(item.id)
      && (!query.asOf || item.published_at <= query.asOf) && (!query.after || latestFirst(query.after, item) < 0);
    if (query.includeIds) {
      const entries = (await this.achievements.find(query.includeIds)).filter(matched).sort(latestFirst);
      return (await this.visible(viewerId, query.scope, entries)).slice(0, query.limit);
    }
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
    let { after } = query;
    do {
      const facts = await this.trips.milestones(travelMilestoneCounts, { ...query, after, limit: batch });
      results.push(...await this.visible(viewerId, query.scope, facts));
      after = facts.length === batch ? facts.at(-1) : undefined;
    } while (after && results.length < query.limit);
    return results.slice(0, query.limit);
  }

  async canRead(id: string, viewerId: string) {
    return (await this.list(viewerId, {
      owners: null,
      includeIds: [id],
      limit: 1,
      scope: 'profile',
    })).length === 1;
  }
}
