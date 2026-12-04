import type { PoolClient } from 'pg';
import type { PaidDepartureOffer } from '../contracts/paid-departure-offer.js';

const offerColumns = `p.trip_id, p.organization_id, p.publication_id, p.offer_revision_id, p.capacity,
  p.price_minor::float8 AS price_minor, p.currency, p.sales_from::text AS sales_from, p.sales_until::text AS sales_until`;

export function paidPublicationVisibleSql(publicationId: string) {
  return `NOT EXISTS (SELECT FROM travel.paid_departure_publications paid
    WHERE paid.publication_id = ${publicationId} AND (paid.activated_at IS NULL OR paid.withdrawn_at IS NOT NULL))`;
}

export async function paidDepartureOffer(
  client: PoolClient, tripId: string, publicationId: string, operationId: string, timezone: string | null, meetingAt: Date | null,
) {
  const { rows: [offer] } = await client.query<PaidDepartureOffer>(
    `WITH terms AS (
       SELECT t.id AS trip_id, t.organization_id, t.free_capacity AS capacity, t.departure_price_minor::float8 AS price_minor,
         t.departure_currency AS currency, coalesce(t.sales_start_date::timestamp AT TIME ZONE zone.name, clock_timestamp()) AS sales_from,
         least(coalesce($3::timestamptz, t.start_date::timestamp AT TIME ZONE zone.name),
           (t.sales_end_date + 1)::timestamp AT TIME ZONE zone.name) AS sales_until
       FROM travel.trips t
       JOIN pg_catalog.pg_timezone_names zone ON lower(zone.name) = lower(coalesce($2, 'UTC'))
       WHERE t.id = $1 AND t.organization_id IS NOT NULL AND t.departure_price_minor > 0 AND t.free_capacity > 0
     ) SELECT trip_id, organization_id, capacity, price_minor, currency, sales_from::text AS sales_from,
         sales_until::text AS sales_until, $4::uuid AS publication_id, $5::uuid AS offer_revision_id
       FROM terms WHERE sales_from < sales_until AND sales_until > clock_timestamp()`,
    [tripId, timezone, meetingAt, publicationId, operationId],
  );
  return offer;
}

export async function storePaidDepartureOffer(client: PoolClient, offer: PaidDepartureOffer) {
  await client.query(
    `INSERT INTO travel.paid_departure_publications
       (trip_id, organization_id, publication_id, offer_revision_id, capacity, price_minor, currency, sales_from, sales_until)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [offer.trip_id, offer.organization_id, offer.publication_id, offer.offer_revision_id, offer.capacity,
      offer.price_minor, offer.currency, offer.sales_from, offer.sales_until],
  );
}

export async function claimPaidDepartureOffer(client: PoolClient) {
  const { rows: [offer] } = await client.query<PaidDepartureOffer>(
    `WITH next_offer AS (
       SELECT publication_id FROM travel.paid_departure_publications
       WHERE activated_at IS NULL AND withdrawn_at IS NULL AND next_attempt_at <= clock_timestamp()
       ORDER BY next_attempt_at, publication_id LIMIT 1 FOR UPDATE SKIP LOCKED
     ) UPDATE travel.paid_departure_publications p
       SET attempts = attempts + 1, next_attempt_at = clock_timestamp() + make_interval(secs => power(2, least(5, attempts))::int)
     FROM next_offer WHERE p.publication_id = next_offer.publication_id RETURNING ${offerColumns}`,
  );
  return offer;
}

export async function currentPaidDepartureOffer(client: PoolClient, tripId: string, publicationId: string) {
  const { rows: [offer] } = await client.query<PaidDepartureOffer & { activated_at: Date | null; withdrawn_at: Date | null }>(
    `SELECT ${offerColumns}, activated_at, withdrawn_at FROM travel.paid_departure_publications p
     WHERE (p.trip_id, p.publication_id) = ($1,$2)`,
    [tripId, publicationId],
  );
  return offer;
}
