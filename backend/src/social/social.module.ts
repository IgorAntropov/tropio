import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { CompletionProgressProjection } from './completion-progress-projection.js';
import { FeedCommentReports } from './feed-comment-reports.js';
import { FeedEntryReports } from './feed-entry-reports.js';
import { FeedMediaRetention } from './feed-media-retention.js';
import { SocialFriendships } from './friendships.js';
import { OrganizationAchievements } from './organization-achievements.js';
import { PlaceExpertSocial } from './place-expert-social.js';
import { PoiAuthorSubscriptions } from './poi-author-subscriptions.js';
import { PoiCollections } from './poi-collections.js';
import { PoiCommentReports } from './poi-comment-reports.js';
import { PoiDiscussionActivity } from './poi-discussion-activity.js';
import { PoiDiscussions } from './poi-discussions.js';
import { PoiFavoriteSocial } from './poi-favorite-social.js';
import { PoiGuideSocial } from './poi-guide-social.js';
import { PoiRatings } from './poi-ratings.js';
import { PoiSaveCounts } from './poi-save-counts.js';
import { PoiSaves } from './poi-saves.js';
import { PoiTripUseCounts } from './poi-trip-use-counts.js';
import { PoiViewRetention } from './poi-view-retention.js';
import { PoiViews } from './poi-views.js';
import {
  SOCIAL_DATABASE_URL,
  SocialDatabase,
} from './profile-social.js';
import { TripReviewDiscussions } from './trip-review-discussions.js';
import { TripReviewReports } from './trip-review-reports.js';
import { TripReviews } from './trip-reviews.js';

@Module({})
export class SocialModule {
  static configure(databaseUrl?: string): DynamicModule {
    return {
      module: SocialModule,
      providers: [{ provide: SOCIAL_DATABASE_URL, useValue: databaseUrl }, SocialDatabase, SocialFriendships, FeedMediaRetention, CompletionProgressProjection, FeedCommentReports, FeedEntryReports, OrganizationAchievements, PlaceExpertSocial, TripReviews, TripReviewReports, TripReviewDiscussions, PoiDiscussions, PoiCommentReports, PoiDiscussionActivity, PoiAuthorSubscriptions, PoiCollections, PoiFavoriteSocial, PoiGuideSocial, PoiRatings, PoiSaves, PoiSaveCounts, PoiTripUseCounts, PoiViews, PoiViewRetention],
      exports: [SocialDatabase, SocialFriendships, CompletionProgressProjection, FeedCommentReports, FeedEntryReports, OrganizationAchievements, PlaceExpertSocial, TripReviews, TripReviewReports, TripReviewDiscussions, PoiDiscussions, PoiCommentReports, PoiDiscussionActivity, PoiAuthorSubscriptions, PoiCollections, PoiFavoriteSocial, PoiGuideSocial, PoiRatings, PoiSaves, PoiSaveCounts, PoiTripUseCounts, PoiViews],
    };
  }
}
