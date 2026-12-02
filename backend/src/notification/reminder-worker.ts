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
import { ApplicationNotificationIntake } from './application-notification-intake.js';
import { ChatEmails } from './chat-emails.js';
import { ChatNotificationIntake } from './chat-notification-intake.js';
import { ChatPush } from './chat-push.js';
import { NotificationPush } from './notification-push.js';
import { Notifications } from './notifications.js';

export const REMINDER_WORKER_ENABLED = Symbol('meeting reminder worker enabled');
export const CHAT_NOTIFICATIONS_WORKER_ENABLED = Symbol('chat notifications worker enabled');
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
  private readonly intakeLoop: WorkerLoop = {};
  private readonly chatPushLoop: WorkerLoop = {};
  private readonly chatEmailLoop: WorkerLoop = {};
  private stopped = false;

  constructor(
    @Inject(Notifications) private readonly notifications: Pick<Notifications, 'runTick'>,
    @Inject(NotificationPush) private readonly push: Pick<NotificationPush, 'runDelivery'>,
    @Inject(ApplicationEmails) private readonly email: Pick<ApplicationEmails, 'run'>,
    @Inject(ApplicationNotificationIntake) private readonly intake: Pick<ApplicationNotificationIntake, 'run'>,
    @Inject(REMINDER_WORKER_ENABLED) private readonly enabled: boolean,
    @Inject(ChatNotificationIntake) private readonly chatIntake: Pick<ChatNotificationIntake, 'run'>,
    @Inject(ChatPush) private readonly chatPush: Pick<ChatPush, 'run'>,
    @Inject(ChatEmails) private readonly chatEmail: Pick<ChatEmails, 'run'>,
    @Inject(CHAT_NOTIFICATIONS_WORKER_ENABLED) private readonly chatEnabled: boolean,
  ) {}

  onApplicationBootstrap() {
    if (this.enabled) {
      this.schedule(this.reminderLoop, () => this.runReminders(), 0);
      this.schedule(this.emailLoop, () => this.runEmails(), 0);
      this.schedule(this.intakeLoop, () => this.runIntake(), 0);
    }
    if (this.chatEnabled) {
      this.schedule(this.chatPushLoop, () => this.runChatPush(), 0);
      this.schedule(this.chatEmailLoop, () => this.runChatEmails(), 0);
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

  private runIntake() {
    return this.intake.run().catch(() => {
      this.logger.warn('Trip participation notifications unavailable, retrying');
    });
  }

  private runChatPush() {
    return this.chatIntake.run()
      .catch(() => {
        this.logger.warn('Chat notification intake unavailable, retrying');
      })
      .then(() => this.chatPush.run())
      .catch(() => {
        this.logger.warn('Chat Web Push delivery unavailable, retrying');
      });
  }

  private runChatEmails() {
    return this.chatEmail.run().catch(() => {
      this.logger.warn('Chat digest delivery unavailable, retrying');
    });
  }

  async onModuleDestroy() {
    this.stopped = true;
    const loops = [this.reminderLoop, this.emailLoop, this.intakeLoop, this.chatPushLoop, this.chatEmailLoop];
    for (const loop of loops) {
      clearTimeout(loop.timer);
    }
    await Promise.all(loops.map(loop => loop.running));
  }
}
