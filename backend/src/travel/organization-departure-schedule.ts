import type { PoolClient } from 'pg';

export async function lockOrganizationDepartureDates(client: PoolClient, templateId: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended(\'travel.departure-dates:\' || $1, 0))', [templateId]);
}

export function organizationDepartureMatchesDates(start: string, end: string) {
  return `((t.start_date, t.end_date) = (${start}, ${end})
    OR (t.visibility = 'public' AND EXISTS (
      SELECT FROM travel.trip_versions v WHERE (v.trip_id, v.publication_id) = (t.id, t.publication_id)
        AND (v.snapshot->>'start_date', v.snapshot->>'end_date') = (to_char(${start}, 'YYYY-MM-DD'), to_char(${end}, 'YYYY-MM-DD'))
    )))`;
}

export async function organizationDepartureDatesOccupied(
  client: PoolClient, organizationId: string, templateId: string, start: string, end: string, except?: string,
) {
  const { rows: [result] } = await client.query<{ occupied: boolean }>(
    `SELECT EXISTS (SELECT FROM travel.trips t WHERE (t.organization_id, t.template_id) = ($1, $2)
       AND ($5::uuid IS NULL OR t.id <> $5) AND ${organizationDepartureMatchesDates('$3::date', '$4::date')}) AS occupied`,
    [organizationId, templateId, start, end, except ?? null],
  );
  return result?.occupied ?? false;
}
