import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { GeoPublicationService } from '../geo/publication/geo-publication.service.js';
import { AchievementFeedIndex } from '../social/achievement-feed-index.js';
import type { IndexedAchievement } from '../social/achievement-feed-index.js';
import { SocialFriendships } from '../social/friendships.js';
import { feedAchievementGrades } from '../social/profile-rules.js';
import type {
  FeedAchievement,
  FeedAchievementGroup,
} from '../social/profile-rules.js';
import { ProfileTrips } from '../travel/profile-trips.js';

export interface AchievementMilestone extends IndexedAchievement {
  progress: FeedAchievement;
}

const gradesByCode = new Map(Object.entries(feedAchievementGrades).flatMap(([group, grades]) =>
  grades.map(({ code, threshold }) => [code, { group: group as FeedAchievementGroup, achievement: code, threshold }] as const)));

function milestoneId(participantId: string, code: string) {
  const hash = createHash('sha256').update(`feed.achievement:${participantId}:${code}`).digest('hex');
  const variant = (8 | (Number.parseInt(hash[16]!, 16) & 3)).toString(16);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function milestone(participant_id: string, published_at: string, code: string, source_ids: string[]): IndexedAchievement {
  return {
    id: milestoneId(participant_id, code),
    participant_id,
    published_at,
    code,
    source_ids,
  };
}

function progressEntries(entries: IndexedAchievement[]): AchievementMilestone[] {
  return entries.flatMap((entry) => {
    const progress = gradesByCode.get(entry.code);
    return progress ? [{ ...entry, progress }] : [];
  });
}

@Injectable()
export class FeedAchievements {
  constructor(
    @Inject(ProfileTrips) private readonly trips: ProfileTrips,
    @Inject(GeoPublicationService) private readonly geo: GeoPublicationService,
    @Inject(SocialFriendships) private readonly friendships: SocialFriendships,
    @Inject(AchievementFeedIndex) private readonly index: AchievementFeedIndex,
  ) {}

  async list(owners: string[] | null, privateOwner: string | null) {
    const [friends, cartography, organizing] = await Promise.all([
      this.friends(owners), this.cartography(owners, privateOwner), this.organizing(owners),
    ]);
    const candidates = [...friends, ...cartography, ...organizing];
    const indexed = new Map((await this.index.find(candidates.map(item => item.id))).map(item => [item.id, item]));
    return progressEntries(candidates.map(item => indexed.get(item.id) ?? item));
  }

  async find(ids: string[], connection?: PoolClient) {
    return progressEntries(await this.index.find(ids, [], connection));
  }

  async remember(entries: AchievementMilestone[]) {
    return progressEntries(await this.index.find(entries.map(entry => entry.id), entries));
  }

  private async friends(owners: string[] | null) {
    const grades = new Map(feedAchievementGrades.friends.map(grade => [grade.threshold, grade.code]));
    const facts = await this.friendships.milestones(owners, [...grades.keys()]);
    return facts.map(({ participant_id, threshold, published_at }) => milestone(participant_id, published_at, grades.get(threshold)!, []));
  }

  private async organizing(owners: string[] | null) {
    const grades = new Map(feedAchievementGrades.organizing.map(grade => [grade.threshold, grade.code]));
    const facts = await this.trips.organizerMilestones(owners, [...grades.keys()]);
    return facts.map(({ organizer_id, threshold, published_at, source_ids }) =>
      milestone(organizer_id, published_at, grades.get(threshold)!, source_ids));
  }

  private async cartography(owners: string[] | null, privateOwner: string | null) {
    const routes = await this.trips.authoredRoutes(owners, privateOwner);
    const dates = new Map((await this.geo.mappedRouteDates(routes.map(route => route.route_id)))
      .map(({ route_id, mapped_at }) => [route_id, mapped_at]));
    const mapped = new Map<string, Map<string, string>>();
    for (const { route_id, trip_id, participant_id } of routes) {
      const date = dates.get(route_id);
      if (!date) {
        continue;
      }
      const trips = mapped.get(participant_id) ?? new Map<string, string>();
      const earlier = trips.get(trip_id);
      if (!earlier || earlier > date) {
        trips.set(trip_id, date);
      }
      mapped.set(participant_id, trips);
    }
    return [...mapped].flatMap(([participantId, trips]) => {
      const ordered = [...trips].sort(([id, date], [otherId, otherDate]) => date.localeCompare(otherDate) || id.localeCompare(otherId));
      return feedAchievementGrades.cartography.filter(grade => grade.threshold <= ordered.length).map(({ code, threshold }) =>
        milestone(participantId, ordered[threshold - 1]![1], code,
          ordered.slice(0, threshold).map(([id]) => id)));
    });
  }
}
