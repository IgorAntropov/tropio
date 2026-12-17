import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { PoiAuthorWithdrawals } from '../geo/pois/poi-author-withdrawals.js';
import { IdentityAccountDeletion } from '../identity/identity-account-deletion.js';

export const ACCOUNT_DELETION_WORKER_ENABLED = Symbol('account deletion worker enabled');

@Injectable()
export class AccountDeletionFlow implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(AccountDeletionFlow.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;
  private nextReceiptCleanup = 0;

  constructor(
    @Inject(IdentityAccountDeletion) private readonly identity: IdentityAccountDeletion,
    @Inject(PoiAuthorWithdrawals) private readonly geo: PoiAuthorWithdrawals,
    @Inject(ACCOUNT_DELETION_WORKER_ENABLED) private readonly enabled: boolean,
  ) {}

  async preview(token: string) {
    const authorId = await this.identity.previewOwner(token);
    return this.identity.createPreview(token, authorId, await this.geo.preview(authorId));
  }

  async confirm(token: string, operationId: string, key: string, password: string) {
    const accepted = await this.identity.accept(token, operationId, key, password);
    if (accepted.state !== 'processing') {
      return accepted;
    }
    try {
      return await this.processIntent(operationId) ?? accepted;
    }
    catch {
      this.logger.warn('Accepted account deletion awaits retry');
      return accepted;
    }
  }

  private async processIntent(operationId?: string) {
    const intent = await this.identity.claimIntent(operationId);
    if (!intent) {
      return;
    }
    const outcome = await this.geo.withdrawAuthorPublications(intent.operationId, intent.authorId, intent.expectedPreview);
    return this.identity.finishIntent(intent, outcome);
  }

  private async deliverWithdrawal() {
    const event = await this.identity.claimWithdrawalEvent();
    if (!event) {
      return false;
    }
    await this.geo.finishAfterAccountDeletion(event.operationId, event.authorId);
    await this.identity.ackWithdrawalEvent(event);
    return true;
  }

  async runOnce() {
    const intent = await this.processIntent();
    const delivered = await this.deliverWithdrawal();
    if (Date.now() >= this.nextReceiptCleanup) {
      await this.identity.pruneExpiredReceipts();
      this.nextReceiptCleanup = Date.now() + 60_000;
    }
    return Boolean(intent || delivered);
  }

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
      this.running = this.runOnce()
        .then(worked => this.schedule(worked ? 0 : 1000))
        .catch(() => {
          this.logger.warn('Account deletion worker awaits retry');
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
