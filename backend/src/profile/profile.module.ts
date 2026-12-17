import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { FeedAchievements } from '../publication/feed-achievements.js';
import { FeedProgress } from '../publication/feed-progress.js';
import { AchievementFeedIndex } from '../social/achievement-feed-index.js';
import { FeedContent } from '../social/feed-content.js';
import { FeedEngagement } from '../social/feed-engagement.js';
import { FeedRankSnapshots } from '../social/feed-rank-snapshots.js';
import { ProfileSocial } from '../social/profile-social.js';
import { AdminFeedCommentReportsController } from './admin-feed-comment-reports.controller.js';
import { AdminFeedEntryReportsController } from './admin-feed-entry-reports.controller.js';
import { AdminPoiCommentReportsController } from './admin-poi-comment-reports.controller.js';
import { AdminTripReviewReportsController } from './admin-trip-review-reports.controller.js';
import { AdminTripCompletionController } from './admin-trip-completion.controller.js';
import { CompletionProgressShadow } from './completion-progress-shadow.js';
import { FeedActionsController } from './feed-actions.controller.js';
import { FeedPeopleController } from './feed-people.controller.js';
import { FeedTimeline } from './feed-timeline.js';
import { FeedController } from './feed.controller.js';
import { FriendshipsController } from './friendships.controller.js';
import {
  PLACE_EXPERT_REFRESH_ENABLED,
  PlaceExpertRefreshWorker,
} from './place-expert-refresh-worker.js';
import { PoiAuthorSubscriptionsController } from './poi-author-subscriptions.controller.js';
import { PoiCollectionsController } from './poi-collections.controller.js';
import { PoiDiscussionsController } from './poi-discussions.controller.js';
import {
  POI_FAVORITE_REFRESH_ENABLED,
  PoiFavoriteRefreshWorker,
} from './poi-favorite-refresh-worker.js';
import {
  POI_GUIDE_REFRESH_ENABLED,
  PoiGuideRefreshWorker,
} from './poi-guide-refresh-worker.js';
import { PoiRatingsController } from './poi-ratings.controller.js';
import {
  POI_SAVE_COUNT_REFRESH_ENABLED,
  PoiSaveCountRefreshWorker,
} from './poi-save-count-refresh-worker.js';
import { PoiSaveCountsController } from './poi-save-counts.controller.js';
import { PoiSavesController } from './poi-saves.controller.js';
import { PoiStatisticsController } from './poi-statistics.controller.js';
import {
  POI_TRIP_USE_COUNT_REFRESH_ENABLED,
  PoiTripUseCountRefreshWorker,
} from './poi-trip-use-count-refresh-worker.js';
import { PoiTripUseCountsController } from './poi-trip-use-counts.controller.js';
import { PoiViewsController } from './poi-views.controller.js';
import { ProfilePlaceExpert } from './profile-place-expert.js';
import { ProfilePoiFavorite } from './profile-poi-favorite.js';
import { ProfilePoiGuide } from './profile-poi-guide.js';
import { ProfileController } from './profile.controller.js';
import { TripReviewDiscussionsController } from './trip-review-discussions.controller.js';
import { TripReviewsController } from './trip-reviews.controller.js';

@Module({})
export class ProfileModule {
  static configure(
    identity: DynamicModule, travel: DynamicModule, geo: DynamicModule, publication: DynamicModule,
    social: DynamicModule, countRefresh: { saves: boolean; tripUse: boolean },
  ): DynamicModule {
    return {
      module: ProfileModule,
      imports: [identity, travel, geo, publication, social],
      controllers: [ProfileController, FriendshipsController, FeedController, FeedActionsController, FeedPeopleController, AdminTripCompletionController, AdminFeedCommentReportsController, AdminFeedEntryReportsController, AdminTripReviewReportsController, TripReviewsController, TripReviewDiscussionsController, PoiDiscussionsController, AdminPoiCommentReportsController, PoiAuthorSubscriptionsController, PoiCollectionsController, PoiRatingsController, PoiSavesController, PoiSaveCountsController, PoiStatisticsController, PoiTripUseCountsController, PoiViewsController],
      providers: [ProfileSocial, AchievementFeedIndex, FeedContent, FeedEngagement, FeedRankSnapshots, FeedAchievements, FeedProgress, FeedTimeline, CompletionProgressShadow, ProfilePlaceExpert, ProfilePoiFavorite, ProfilePoiGuide,
        { provide: PLACE_EXPERT_REFRESH_ENABLED, useValue: countRefresh.saves }, PlaceExpertRefreshWorker,
        { provide: POI_FAVORITE_REFRESH_ENABLED, useValue: countRefresh.saves }, PoiFavoriteRefreshWorker,
        { provide: POI_GUIDE_REFRESH_ENABLED, useValue: countRefresh.tripUse }, PoiGuideRefreshWorker,
        { provide: POI_SAVE_COUNT_REFRESH_ENABLED, useValue: countRefresh.saves }, PoiSaveCountRefreshWorker,
        { provide: POI_TRIP_USE_COUNT_REFRESH_ENABLED, useValue: countRefresh.tripUse }, PoiTripUseCountRefreshWorker],
    };
  }
}
