import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { ConversationAccess } from './conversation-access.js';
import { Conversations } from './conversations.js';
import {
  MESSAGING_DATABASE_URL,
  MessagingDatabase,
} from './messaging-database.js';

@Module({})
export class MessagingModule {
  static configure(travel: DynamicModule, social: DynamicModule, databaseUrl?: string): DynamicModule {
    return {
      module: MessagingModule,
      imports: [travel, social],
      providers: [
        { provide: MESSAGING_DATABASE_URL, useValue: databaseUrl },
        MessagingDatabase,
        ConversationAccess,
        Conversations,
      ],
      exports: [Conversations],
    };
  }
}
