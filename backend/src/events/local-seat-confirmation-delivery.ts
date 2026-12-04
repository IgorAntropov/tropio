import type { SeatConfirmationOutbox } from '../commerce/seat-confirmation-outbox.js';
import type {
  PaidParticipationResult,
  SeatReservationConfirmed,
} from '../contracts/seat-reservation-confirmed.js';

export class LocalSeatConfirmationDelivery {
  constructor(
    private readonly outbox: Pick<SeatConfirmationOutbox, 'pending' | 'finish' | 'retry'>,
    private readonly travel: { confirm(event: SeatReservationConfirmed): Promise<PaidParticipationResult> },
  ) {}

  async runOnce(limit: number): Promise<number> {
    const events = await this.outbox.pending(limit);
    for (const event of events) {
      let result: PaidParticipationResult;
      try {
        result = await this.travel.confirm(event);
      }
      catch {
        await this.outbox.retry(event.event_id);
        continue;
      }
      await this.outbox.finish(event.event_id, result);
    }
    return events.length;
  }
}
