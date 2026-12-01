import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import type { ApplicationEmailSender } from '../mail/application-request-mail.js';
import {
  APPLICATION_EMAIL_SENDER,
  ApplicationEmails,
} from './application-emails.js';
import { ApplicationNotificationIntake } from './application-notification-intake.js';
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
import {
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
}

@Module({})
export class NotificationModule {
  static configure(identity: DynamicModule, travel: DynamicModule, publication: DynamicModule, options: NotificationOptions): DynamicModule {
    return {
      module: NotificationModule,
      imports: [identity, travel, publication],
      controllers: [NotificationController],
      providers: [
        { provide: NOTIFICATION_DATABASE_URL, useValue: options.databaseUrl },
        { provide: REMINDER_WORKER_ENABLED, useValue: Boolean(options.databaseUrl) && options.worker !== false },
        { provide: WEB_PUSH_CONFIGURATION, useValue: pushConfiguration(options.push) },
        { provide: WEB_PUSH_SENDER, useValue: options.pushSender },
        { provide: APPLICATION_EMAIL_SENDER, useValue: options.emailSender },
        ApplicationEmails,
        ApplicationNotificationIntake,
        NotificationDatabase,
        NotificationPush,
        Notifications,
        ReminderWorker,
      ],
    };
  }
}
