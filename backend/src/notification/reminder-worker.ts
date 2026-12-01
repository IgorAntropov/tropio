import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ApplicationEmails } from './application-emails.js';
import { NotificationPush } from './notification-push.js';
import { Notifications } from './notifications.js';

export const REMINDER_WORKER_ENABLED = Symbol('meeting reminder worker enabled');
const interval = 15_000;

interface WorkerLoop {
  timer?: NodeJS.Timeout;
  running?: Promise<void>;
}

@Injectable()
export class ReminderWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ReminderWorker.name);
  private readonly reminderLoop: WorkerLoop = {};
  private readonly emailLoop: WorkerLoop = {};
  private stopped = false;

  constructor(
    @Inject(Notifications) private readonly notifications: Pick<Notifications, 'runTick'>,
    @Inject(NotificationPush) private readonly push: Pick<NotificationPush, 'runDelivery'>,
    @Inject(ApplicationEmails) private readonly email: Pick<ApplicationEmails, 'run'>,
    @Inject(REMINDER_WORKER_ENABLED) private readonly enabled: boolean,
  ) {}

  onApplicationBootstrap() {
    if (this.enabled) {
      this.schedule(this.reminderLoop, () => this.runReminders(), 0);
      this.schedule(this.emailLoop, () => this.runEmails(), 0);
    }
  }

  private schedule(loop: WorkerLoop, work: () => Promise<unknown>, delay: number) {
    if (this.stopped) {
      return;
    }
    loop.timer = setTimeout(() => {
      loop.running = work().then(() => this.schedule(loop, work, interval));
    }, delay);
    loop.timer.unref();
  }

  private runReminders() {
    return this.notifications.runTick()
      .catch(() => {
        this.logger.warn('Trip meeting reminders unavailable, retrying');
      })
      .then(() => this.push.runDelivery())
      .catch(() => {
        this.logger.warn('Web Push delivery unavailable, retrying');
      });
  }

  private runEmails() {
    return this.email.run().catch(() => {
      this.logger.warn('Application email delivery unavailable, retrying');
    });
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.reminderLoop.timer);
    clearTimeout(this.emailLoop.timer);
    await Promise.all([this.reminderLoop.running, this.emailLoop.running]);
  }
}
