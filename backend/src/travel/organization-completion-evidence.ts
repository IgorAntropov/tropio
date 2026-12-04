import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { paidPublicationVisibleSql } from './paid-departure-publication.js';
import { TravelDatabase } from './travel-database.js';

export interface OrganizationCompletionSource {
  trip_id: string;
  publication_id: string;
}

interface CompletionSourceSnapshot extends OrganizationCompletionSource {
  fact_ids: string[];
}

const evidence = `FROM travel.active_trip_completions fact
  JOIN travel.trips trip ON trip.id = fact.trip_id AND trip.organization_id = fact.organization_id
    AND trip.publication_id = fact.source_publication_id
  WHERE fact.organization_id = $1 AND fact.source_scope = 'published'
    AND trip.visibility = 'public' AND trip.archived_at IS NULL AND trip.lifecycle <> 'cancelled'
    AND ${paidPublicationVisibleSql('trip.publication_id')}`;

@Injectable()
export class OrganizationCompletionEvidence {
  constructor(@Inject(TravelDatabase) private readonly database: TravelDatabase) {}

  async publicCounts(organizationId: string, visibleTrips: (sources: OrganizationCompletionSource[]) => Promise<ReadonlySet<string>>) {
    // Pin the facts before Geo checks visibility. A later confirmation cannot inherit an earlier Geo decision.
    const snapshot = await this.database.transaction(async (client) => {
      const { rows } = await client.query<CompletionSourceSnapshot>(
        `SELECT fact.trip_id, fact.source_publication_id AS publication_id, array_agg(fact.id) AS fact_ids
         ${evidence} GROUP BY fact.trip_id, fact.source_publication_id`,
        [organizationId],
      );
      return rows;
    });
    if (!snapshot.length) {
      return { departures: 0, participants: 0 };
    }
    const visible = await visibleTrips(snapshot.map(({ trip_id, publication_id }) => ({ trip_id, publication_id })));
    const facts = snapshot.flatMap(({ trip_id, fact_ids }) => visible.has(trip_id) ? fact_ids : []);
    if (!facts.length) {
      return { departures: 0, participants: 0 };
    }
    return this.database.transaction(async (client) => {
      const { rows: [counts] } = await client.query<{ departures: number; participants: number }>(
        `SELECT count(DISTINCT fact.trip_id)::int AS departures, count(DISTINCT fact.participant_id)::int AS participants
         ${evidence} AND fact.id = ANY($2::uuid[])`,
        [organizationId, facts],
      );
      return counts!;
    });
  }
}
