import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import type { ApplicationEmailSender } from '../mail/application-request-mail.js';
import type { ChatEmailSender } from '../mail/chat-digest-mail.js';
import {
  APPLICATION_EMAIL_SENDER,
  ApplicationEmails,
} from './application-emails.js';
import { ApplicationNotificationIntake } from './application-notification-intake.js';
import {
  CHAT_EMAIL_SENDER,
  ChatEmails,
} from './chat-emails.js';
import { ChatNotificationIntake } from './chat-notification-intake.js';
import { ChatPush } from './chat-push.js';
import {
  NOTIFICATION_DATABASE_URL,
  NotificationDatabase,
} from './notification-database.js';
import {
  NotificationPush,
  WEB_PUSH_CONFIGURATION,
  WEB_PUSH_SENDER,
} from './notification-push.js';
import { NotificationController } from './notification.controller.js';
import { Notifications } from './notifications.js';
import { PoiActivityInbox } from './poi-activity-inbox.js';
import {
  POI_ACTIVITY_WORKER_ENABLED,
  PoiActivityIntake,
} from './poi-activity-intake.js';
import {
  POI_AUTHOR_SUBSCRIPTION_WORKER_ENABLED,
  PoiAuthorSubscriptionIntake,
} from './poi-author-subscription-intake.js';
import {
  CHAT_NOTIFICATIONS_WORKER_ENABLED,
  REMINDER_WORKER_ENABLED,
  ReminderWorker,
} from './reminder-worker.js';
import { pushConfiguration } from './web-push.js';
import type {
  PushSender,
  WebPushConfiguration,
} from './web-push.js';

export interface NotificationOptions {
  databaseUrl?: string;
  worker?: boolean;
  push?: Partial<WebPushConfiguration>;
  pushSender?: PushSender;
  emailSender?: ApplicationEmailSender;
  chatEmailSender?: ChatEmailSender;
}

@Module({})
export class NotificationModule {
  static configure(
    identity: DynamicModule, travel: DynamicModule, publication: DynamicModule, messaging: DynamicModule,
    options: NotificationOptions, chatWorker: boolean, geo: DynamicModule, social: DynamicModule, poiActivityWorker: boolean, poiAuthorSubscriptionWorker = false,
  ): DynamicModule {
    return {
      module: NotificationModule,
      imports: [identity, travel, publication, messaging, geo, social],
      controllers: [NotificationController],
      providers: [
        { provide: NOTIFICATION_DATABASE_URL, useValue: options.databaseUrl },
        { provide: REMINDER_WORKER_ENABLED, useValue: Boolean(options.databaseUrl) && options.worker !== false },
        { provide: CHAT_NOTIFICATIONS_WORKER_ENABLED, useValue: Boolean(options.databaseUrl) && chatWorker },
        { provide: POI_ACTIVITY_WORKER_ENABLED, useValue: Boolean(options.databaseUrl) && poiActivityWorker },
        { provide: POI_AUTHOR_SUBSCRIPTION_WORKER_ENABLED, useValue: Boolean(options.databaseUrl) && poiAuthorSubscriptionWorker },
        { provide: WEB_PUSH_CONFIGURATION, useValue: pushConfiguration(options.push) },
        { provide: WEB_PUSH_SENDER, useValue: options.pushSender },
        { provide: APPLICATION_EMAIL_SENDER, useValue: options.emailSender },
        { provide: CHAT_EMAIL_SENDER, useValue: options.chatEmailSender },
        ApplicationEmails,
        ApplicationNotificationIntake,
        ChatEmails,
        ChatNotificationIntake,
        ChatPush,
        NotificationDatabase,
        NotificationPush,
        Notifications,
        PoiActivityInbox,
        PoiActivityIntake,
        PoiAuthorSubscriptionIntake,
        ReminderWorker,
      ],
    };
  }
}
