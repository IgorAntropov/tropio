import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import type {
  PaidDepartureOffer,
  PublicPaidOffer,
} from '../contracts/paid-departure-offer.js';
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

  async publicOffers(publications: Pick<PaidDepartureOffer, 'trip_id' | 'publication_id' | 'offer_revision_id' | 'organization_id'>[]) {
    if (!publications.length) {
      return new Map<string, PublicPaidOffer>();
    }
    const rows = await this.database.transaction(async (client) => {
      const offerIds = publications.map(row => row.offer_revision_id);
      const tripIds = publications.map(row => row.trip_id);
      const publicationIds = publications.map(row => row.publication_id);
      const ownerIds = publications.map(row => row.organization_id);
      return (await client.query<Omit<PublicPaidOffer, 'sales_from' | 'sales_until'> & { sales_from: Date; sales_until: Date }>(
        `SELECT i.publication_id, i.offer_revision_id, i.price_minor::float8 AS price_minor, i.currency,
           i.sales_from, i.sales_until, stock.available_seats,
           CASE WHEN NOT i.active OR o.status <> 'active' OR i.sales_until <= statement_timestamp() THEN 'closed'
             WHEN i.sales_from > statement_timestamp() THEN 'not_started'
             WHEN stock.available_seats = 0 THEN 'sold_out' ELSE 'open' END AS sales_state
         FROM unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::uuid[]) snapshot(trip_id, publication_id, offer_revision_id, organization_id)
         JOIN commerce.departure_inventory i USING (trip_id, publication_id, offer_revision_id, organization_id)
         JOIN commerce.organizations o ON o.id = i.organization_id
         CROSS JOIN LATERAL (
           SELECT greatest(0, i.capacity - count(*)::int) AS available_seats FROM commerce.seat_reservations r
           WHERE r.inventory_id = i.id AND (r.state = 'committed' OR (r.state = 'held' AND r.expires_at > statement_timestamp()))
         ) stock`,
        [tripIds, publicationIds, offerIds, ownerIds],
      )).rows;
    });
    return new Map<string, PublicPaidOffer>(rows.map(row => [row.publication_id, {
      ...row,
      sales_from: row.sales_from.toISOString(),
      sales_until: row.sales_until.toISOString(),
    }]));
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
