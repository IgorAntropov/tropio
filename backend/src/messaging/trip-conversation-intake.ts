import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { TripChatPublicationFacts } from '../travel/trip-chat-publication-facts.js';
import { Conversations } from './conversations.js';

export const TRIP_CONVERSATION_INTAKE_ENABLED = Symbol('trip conversation intake enabled');

@Injectable()
export class TripConversationIntake {
  constructor(
    @Inject(TripChatPublicationFacts) private readonly facts: TripChatPublicationFacts,
    @Inject(Conversations) private readonly conversations: Conversations,
  ) {}

  async run(): Promise<boolean> {
    const fact = await this.facts.claim();
    if (!fact) {
      return false;
    }
    await this.conversations.ensureTrip(fact.trip_id);
    await this.facts.acknowledge(fact.publication_id);
    return true;
  }
}

@Injectable()
export class TripConversationIntakeWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TripConversationIntakeWorker.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;

  constructor(
    @Inject(TripConversationIntake) private readonly intake: TripConversationIntake,
    @Inject(TRIP_CONVERSATION_INTAKE_ENABLED) private readonly enabled: boolean,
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
      this.running = this.intake.run()
        .then(worked => this.schedule(worked ? 0 : 500))
        .catch(() => {
          this.logger.warn('Trip conversation delivery unavailable, retrying');
          this.schedule(2000);
        });
    }, delay);
    this.timer.unref();
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }
}
