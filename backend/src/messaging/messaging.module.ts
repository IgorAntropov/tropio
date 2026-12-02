import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { ChatNotificationFacts } from './chat-notification-facts.js';
import { ConversationAccess } from './conversation-access.js';
import { ConversationAttachments } from './conversation-attachments.js';
import { ConversationMedia } from './conversation-media.js';
import { ConversationSocket } from './conversation-socket.js';
import { Conversations } from './conversations.js';
import { ConversationsController } from './conversations.controller.js';
import {
  MESSAGING_DATABASE_URL,
  MessagingDatabase,
} from './messaging-database.js';
import {
  TRIP_CONVERSATION_INTAKE_ENABLED,
  TripConversationIntake,
  TripConversationIntakeWorker,
} from './trip-conversation-intake.js';

@Module({})
export class MessagingModule {
  static configure(identity: DynamicModule, travel: DynamicModule, social: DynamicModule, databaseUrl?: string, intakeEnabled = false): DynamicModule {
    return {
      module: MessagingModule,
      imports: [identity, travel, social],
      controllers: [ConversationsController],
      providers: [
        { provide: MESSAGING_DATABASE_URL, useValue: databaseUrl },
        { provide: TRIP_CONVERSATION_INTAKE_ENABLED, useValue: intakeEnabled },
        MessagingDatabase,
        ChatNotificationFacts,
        ConversationAccess,
        ConversationAttachments,
        ConversationMedia,
        ConversationSocket,
        Conversations,
        TripConversationIntake,
        TripConversationIntakeWorker,
      ],
      exports: [ChatNotificationFacts, Conversations],
    };
  }
}
