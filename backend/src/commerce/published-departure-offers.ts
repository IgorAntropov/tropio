import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import type { PaidDepartureOffer } from '../contracts/paid-departure-offer.js';
import { BffProblem } from '../http/bff-problem.js';
import {
  COMMERCE_DATABASE_URL,
  CommerceDatabase,
} from './commerce-database.js';

@Injectable()
export class PublishedDepartureOffers implements OnModuleDestroy {
  private readonly database: CommerceDatabase;

  constructor(@Inject(COMMERCE_DATABASE_URL) databaseUrl: string | undefined) {
    this.database = new CommerceDatabase(databaseUrl);
  }

  onModuleDestroy() {
    return this.database.onModuleDestroy();
  }

  isActive(offer: PaidDepartureOffer): Promise<boolean> {
    return this.database.transaction(async (client) => {
      const { rowCount } = await client.query(
        `SELECT FROM commerce.departure_inventory
         WHERE (trip_id, organization_id, publication_id, offer_revision_id) = ($1, $2, $3, $4) AND active`,
        [offer.trip_id, offer.organization_id, offer.publication_id, offer.offer_revision_id],
      );
      return Boolean(rowCount);
    });
  }

  activate(offer: PaidDepartureOffer): Promise<'active' | 'closed'> {
    return this.transition(offer, true);
  }

  async close(offer: PaidDepartureOffer): Promise<void> {
    await this.transition(offer, false);
  }

  private transition(offer: PaidDepartureOffer, activate: boolean): Promise<'active' | 'closed'> {
    const terms = [offer.trip_id, offer.organization_id, offer.publication_id, offer.offer_revision_id,
      offer.capacity, offer.price_minor, offer.currency, offer.sales_from, offer.sales_until];
    return this.database.transaction(async (client) => {
      await client.query(
        `INSERT INTO commerce.departure_inventory
           (trip_id, organization_id, publication_id, offer_revision_id, capacity, price_minor, currency,
            sales_from, sales_until, active, sales_closed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $10 THEN NULL ELSE clock_timestamp() END)
         ON CONFLICT (trip_id) DO NOTHING`,
        [...terms, activate],
      );
      const { rows: [inventory] } = await client.query<{ matches: boolean; active: boolean; closed: boolean }>(
        `SELECT ROW(organization_id, publication_id, offer_revision_id, capacity, price_minor, currency, sales_from, sales_until)
           IS NOT DISTINCT FROM ROW($2::uuid, $3::uuid, $4::uuid, $5::integer, $6::bigint, $7::text, $8::timestamptz, $9::timestamptz)
           AS matches, active, sales_closed_at IS NOT NULL AS closed
         FROM commerce.departure_inventory WHERE trip_id = $1 FOR UPDATE`,
        terms,
      );
      if (!inventory?.matches) {
        throw new BffProblem('TRIP_REVISION_CONFLICT');
      }
      if (inventory.closed) {
        return 'closed';
      }
      if (!activate || !inventory.active) {
        await client.query(
          `UPDATE commerce.departure_inventory
           SET active = $2, sales_closed_at = CASE WHEN $2 THEN NULL ELSE clock_timestamp() END WHERE trip_id = $1`,
          [offer.trip_id, activate],
        );
      }
      return activate ? 'active' : 'closed';
    });
  }
}
