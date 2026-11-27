import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import {
  NOTIFICATION_DATABASE_URL,
  NotificationDatabase,
} from './notification-database.js';
import { NotificationController } from './notification.controller.js';
import { Notifications } from './notifications.js';
import {
  REMINDER_WORKER_ENABLED,
  ReminderWorker,
} from './reminder-worker.js';

export interface NotificationOptions {
  databaseUrl?: string;
  worker?: boolean;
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
        NotificationDatabase,
        Notifications,
        ReminderWorker,
      ],
    };
  }
}
