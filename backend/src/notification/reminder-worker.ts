import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { NotificationPush } from './notification-push.js';
import { Notifications } from './notifications.js';

export const REMINDER_WORKER_ENABLED = Symbol('meeting reminder worker enabled');
const interval = 15_000;

@Injectable()
export class ReminderWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ReminderWorker.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;

  constructor(
    @Inject(Notifications) private readonly notifications: Notifications,
    @Inject(NotificationPush) private readonly push: NotificationPush,
    @Inject(REMINDER_WORKER_ENABLED) private readonly enabled: boolean,
  ) {}

  onApplicationBootstrap() {
    if (this.enabled) {
      this.schedule(0);
    }
  }

  private schedule(delay: number) {
    if (this.stopped) {
      return;
    }
    this.timer = setTimeout(() => {
      this.running = this.notifications.runTick()
        .catch(() => {
          this.logger.warn('Trip meeting reminders unavailable, retrying');
        })
        .then(() => this.push.runDelivery())
        .catch(() => {
          this.logger.warn('Web Push delivery unavailable, retrying');
        })
        .then(() => this.schedule(interval));
    }, delay);
    this.timer.unref();
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }
}
