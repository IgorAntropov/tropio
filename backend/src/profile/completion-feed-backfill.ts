import { log } from 'node:console';
import { AchievementFeedIndex } from '../social/achievement-feed-index.js';
import { SocialDatabase } from '../social/profile-social.js';
import { travelMilestoneCounts } from '../social/profile-rules.js';
import { ProfileTrips } from '../travel/profile-trips.js';
import { TravelDatabase } from '../travel/travel-database.js';

export async function backfillCompletionFeed(trips: ProfileTrips, index: AchievementFeedIndex, batchSize = 128) {
  const asOf = await trips.completionFeedBackfillBoundary();
  let after: string | null = null;
  let count = 0;
  for (;;) {
    const owners = await trips.completionMilestoneOwners(after, asOf, batchSize);
    if (!owners.length) {
      await trips.completionFeedBackfillBoundary();
      return count;
    }

    const milestones = await trips.completionMilestonesForBackfill(travelMilestoneCounts, owners, asOf);
    const entries = await index.completionEntries(milestones.map(milestone => milestone.id), milestones);
    const pinned = new Map(entries.map(entry => [entry.id, entry]));
    for (const milestone of milestones) {
      const entry = pinned.get(milestone.id);
      if (!entry || entry.participant_id !== milestone.participant_id || entry.completed !== milestone.completed
        || entry.published_at !== milestone.published_at || entry.source_ids.join(',') !== milestone.source_ids.join(',')) {
        throw new Error(`Conflicting travel progress entry ${milestone.id}`);
      }
    }
    count += entries.length;
    after = owners.at(-1)!;
  }
}

export async function runCompletionFeedBackfill(travelUrl: string, socialUrl: string) {
  const travel = new TravelDatabase(travelUrl);
  const social = new SocialDatabase(socialUrl);
  try {
    const count = await backfillCompletionFeed(new ProfileTrips(travel), new AchievementFeedIndex(social));
    log(`Проверено записей личного прогресса: ${count}`);
  }
  finally {
    await Promise.all([travel.onModuleDestroy(), social.onModuleDestroy()]);
  }
}
