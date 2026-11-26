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
import { ProfileTrips } from '../travel/profile-trips.js';
import type { CompletionMilestone } from '../travel/profile-trips.js';
import type {
  FeedPosition,
  TravelFeedQuery,
} from '../travel/public-catalog.js';
import { CatalogService } from './catalog.service.js';

type Scope = 'friends' | 'world' | 'profile';
type ProgressQuery = TravelFeedQuery & { scope: Scope };

export interface FeedProgressEntry extends FeedPosition {
  kind: 'progress';
  audience: 'world' | 'friends' | 'private';
  text: '';
  photos: [];
  organizer: PublicOrganizer;
  progress: ReturnType<typeof travelMilestone>;
}

@Injectable()
export class FeedProgress {
  constructor(
    @Inject(ProfileTrips) private readonly trips: ProfileTrips,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(SocialFriendships) private readonly friendships: SocialFriendships,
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

  positions(ids: string[], asOf: string) {
    return this.trips.milestonePositions(ids, asOf);
  }

  private async visible(viewerId: string, scope: Scope, candidates: CompletionMilestone[]): Promise<FeedProgressEntry[]> {
    if (!candidates.length) {
      return [];
    }
    const authors = [...new Set(candidates.map(candidate => candidate.participant_id))];
    const sourceIds = [...new Set(candidates.flatMap(candidate => candidate.source_ids))];
    const publicSources = await this.publicSources(sourceIds);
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
    return allowed.flatMap(({ id, published_at, completed, participant_id, source_ids }) => {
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
        progress: travelMilestone(completed),
      }];
    });
  }

  async list(viewerId: string, query: ProgressQuery) {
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
