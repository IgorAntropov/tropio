import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { FeedAchievements } from '../publication/feed-achievements.js';
import { FeedProgress } from '../publication/feed-progress.js';
import { AchievementFeedIndex } from '../social/achievement-feed-index.js';
import { FeedContent } from '../social/feed-content.js';
import { FeedEngagement } from '../social/feed-engagement.js';
import { FeedMediaRetention } from '../social/feed-media-retention.js';
import { FeedRankSnapshots } from '../social/feed-rank-snapshots.js';
import { SocialFriendships } from '../social/friendships.js';
import {
  ProfileSocial,
  SOCIAL_DATABASE_URL,
  SocialDatabase,
} from '../social/profile-social.js';
import { FeedActionsController } from './feed-actions.controller.js';
import { FeedPeopleController } from './feed-people.controller.js';
import { FeedTimeline } from './feed-timeline.js';
import { FeedController } from './feed.controller.js';
import { FriendshipsController } from './friendships.controller.js';
import { ProfileController } from './profile.controller.js';

@Module({})
export class ProfileModule {
  static configure(identity: DynamicModule, travel: DynamicModule, geo: DynamicModule, publication: DynamicModule, socialUrl?: string): DynamicModule {
    return {
      module: ProfileModule,
      imports: [identity, travel, geo, publication],
      controllers: [ProfileController, FriendshipsController, FeedController, FeedActionsController, FeedPeopleController],
      providers: [{ provide: SOCIAL_DATABASE_URL, useValue: socialUrl }, SocialDatabase, ProfileSocial, SocialFriendships, AchievementFeedIndex, FeedContent, FeedEngagement, FeedMediaRetention, FeedRankSnapshots, FeedAchievements, FeedProgress, FeedTimeline],
    };
  }
}
