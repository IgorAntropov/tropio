import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { CompletionProgressProjection } from './completion-progress-projection.js';
import { FeedMediaRetention } from './feed-media-retention.js';
import { SocialFriendships } from './friendships.js';
import {
  SOCIAL_DATABASE_URL,
  SocialDatabase,
} from './profile-social.js';

@Module({})
export class SocialModule {
  static configure(databaseUrl?: string): DynamicModule {
    return {
      module: SocialModule,
      providers: [{ provide: SOCIAL_DATABASE_URL, useValue: databaseUrl }, SocialDatabase, SocialFriendships, FeedMediaRetention, CompletionProgressProjection],
      exports: [SocialDatabase, SocialFriendships, CompletionProgressProjection],
    };
  }
}
