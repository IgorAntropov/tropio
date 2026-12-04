import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { CommerceDatabase } from './commerce-database.js';
import type { OrganizationActor } from './organizations.js';
import { Organizations } from './organizations.js';

export interface SeriesScope {
  organizationId: string;
  actorId: string;
  templateId: string;
  sourceId: string;
}

export interface SeriesDate {
  offset_days: number;
  start_date: string;
  end_date: string;
  sales_start_date: string | null;
  sales_end_date: string | null;
}

export interface SeriesTerms {
  template_revision_id: string;
  capacity: number;
  price_minor: number;
  currency: 'RUB' | 'EUR' | 'USD';
  timezone: string | null;
}

interface SeriesPlan extends SeriesTerms {
  items: (SeriesDate & { status: 'pending' | 'skipped' })[];
}

interface Series extends SeriesTerms {
  id: string;
  request_fingerprint: string;
}

interface SeriesEntry<Departure> extends SeriesDate {
  creation_key: string;
  state: 'pending' | 'skipped' | 'recorded' | 'created';
  departure: Departure | null;
}

type CreatedDeparture = { id: string; organization_id: string; template_id: string };

const datesColumns = `offset_days, creation_key, state, departure,
  to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date,
  to_char(sales_start_date, 'YYYY-MM-DD') AS sales_start_date, to_char(sales_end_date, 'YYYY-MM-DD') AS sales_end_date`;

function commandIdentity(scope: SeriesScope, key: string) {
  return [scope.organizationId, scope.actorId, scope.templateId, scope.sourceId, key];
}

async function findSeries(client: PoolClient, identity: string[]) {
  const { rows: [series] } = await client.query<Series>(
    `SELECT id, request_fingerprint, template_revision_id, capacity, price_minor::float8 AS price_minor, currency, timezone
     FROM commerce.departure_series
     WHERE (organization_id, actor_user_id, template_id, source_departure_id, idempotency_key) = ($1, $2, $3, $4, $5)`,
    identity,
  );
  return series;
}

async function findEntries<Departure>(client: PoolClient, seriesId: string) {
  const { rows } = await client.query<SeriesEntry<Departure>>(
    `SELECT ${datesColumns} FROM commerce.departure_series_dates WHERE series_id = $1 ORDER BY offset_days`,
    [seriesId],
  );
  return rows;
}

@Injectable()
export class DepartureSeriesStore {
  constructor(
    @Inject(CommerceDatabase) private readonly database: CommerceDatabase,
    @Inject(Organizations) private readonly organizations: Organizations,
  ) {}

  get configured() {
    return this.database.configured;
  }

  async reserve(scope: SeriesScope, actor: OrganizationActor, key: string, fingerprint: string, plan: () => Promise<SeriesPlan>) {
    const identity = commandIdentity(scope, key);
    return this.organizations.withDepartureAccess(scope.organizationId, scope.actorId, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify(identity)]);
      await actor.confirmSession();
      const previous = await findSeries(client, identity);
      if (previous) {
        if (previous.request_fingerprint !== fingerprint) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        return previous;
      }

      const { items, ...terms } = await plan();
      await actor.confirmSession();
      const { rows: [saved] } = await client.query<{ id: string }>(
        `INSERT INTO commerce.departure_series
           (organization_id, actor_user_id, template_id, source_departure_id, idempotency_key, request_fingerprint,
            template_revision_id, capacity, price_minor, currency, timezone)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [...identity, fingerprint, terms.template_revision_id, terms.capacity, terms.price_minor, terms.currency, terms.timezone],
      );
      if (!saved) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      const { id } = saved;
      await client.query(
        `INSERT INTO commerce.departure_series_dates
           (series_id, offset_days, start_date, end_date, sales_start_date, sales_end_date, state)
         SELECT $1, offset_days, start_date, end_date, sales_start_date, sales_end_date, status
         FROM jsonb_to_recordset($2::jsonb) AS d(offset_days integer, start_date date, end_date date,
           sales_start_date date, sales_end_date date, status text)`,
        [id, JSON.stringify(items)],
      );
      return { id, request_fingerprint: fingerprint, ...terms };
    });
  }

  async complete<Departure extends CreatedDeparture>(
    scope: SeriesScope,
    actor: OrganizationActor,
    series: Series,
    create: (key: string, date: SeriesDate, terms: SeriesTerms) => Promise<Departure | null>,
    release: (departure: Departure) => Promise<void>,
  ) {
    const entries = await this.organizations.withDepartureAccess(scope.organizationId, scope.actorId, client =>
      findEntries<Departure>(client, series.id));
    for (const entry of entries) {
      if (entry.state === 'created' || entry.state === 'skipped') {
        continue;
      }
      try {
        await this.organizations.withDepartureAccess(scope.organizationId, scope.actorId, async (client) => {
          const current = await this.lockEntry<Departure>(client, series.id, entry.offset_days);
          await actor.confirmSession();
          if (current.state === 'pending') {
            const departure = await create(current.creation_key, current, series);
            await this.record(client, series.id, entry.offset_days, departure ? 'recorded' : 'skipped', departure);
          }
        });
        await this.releaseRecorded(entry.creation_key, release);
      }
      catch (error) {
        if (error instanceof BffProblem && error.code !== 'DEPENDENCY_UNAVAILABLE') {
          throw error;
        }
      }
    }
  }

  async recoverRecorded<Departure extends CreatedDeparture>(
    unreleased: { creation_key: string; departure: Departure }[],
    release: (departure: Departure) => Promise<void>,
  ) {
    await this.database.transaction(async (client) => {
      for (const { creation_key, departure } of unreleased) {
        await client.query(
          `UPDATE commerce.departure_series_dates d SET state = 'recorded', departure = $4::jsonb
           FROM commerce.departure_series s WHERE d.series_id = s.id AND d.creation_key = $1 AND d.state = 'pending'
             AND (s.organization_id, s.template_id) = ($2, $3)`,
          [creation_key, departure.organization_id, departure.template_id, JSON.stringify(departure)],
        );
      }
    });
    const recorded = await this.database.transaction(client => client.query<{ creation_key: string }>(
      `SELECT creation_key FROM commerce.departure_series_dates WHERE state = 'recorded' ORDER BY creation_key LIMIT 12`,
    ));
    for (const { creation_key } of recorded.rows) {
      await this.releaseRecorded(creation_key, release);
    }
  }

  async read<Departure>(scope: SeriesScope, actor: OrganizationActor, key: string) {
    return this.organizations.withDepartureAccess(scope.organizationId, scope.actorId, async (client) => {
      await actor.confirmSession();
      const series = await findSeries(client, commandIdentity(scope, key));
      if (!series) {
        throw new BffProblem('NOT_FOUND');
      }
      const entries = await findEntries<Departure>(client, series.id);
      return {
        items: entries.map(entry => ({
          offset_days: entry.offset_days,
          start_date: entry.start_date,
          end_date: entry.end_date,
          sales_start_date: entry.sales_start_date,
          sales_end_date: entry.sales_end_date,
          status: entry.state === 'recorded' ? 'pending' as const : entry.state,
          ...(entry.state === 'created' && entry.departure ? { departure: entry.departure } : {}),
        })),
      };
    });
  }

  private async lockEntry<Departure>(client: PoolClient, seriesId: string, offset: number) {
    const { rows: [entry] } = await client.query<SeriesEntry<Departure>>(
      `SELECT ${datesColumns} FROM commerce.departure_series_dates WHERE (series_id, offset_days) = ($1, $2) FOR UPDATE`,
      [seriesId, offset],
    );
    if (!entry) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    return entry;
  }

  private async releaseRecorded<Departure extends CreatedDeparture>(creationKey: string, release: (departure: Departure) => Promise<void>) {
    await this.database.transaction(async (client) => {
      const { rows: [current] } = await client.query<{ departure: Departure }>(
        `SELECT departure FROM commerce.departure_series_dates WHERE creation_key = $1 AND state = 'recorded' FOR UPDATE`,
        [creationKey],
      );
      if (current) {
        await release(current.departure);
        await client.query('UPDATE commerce.departure_series_dates SET state = \'created\' WHERE creation_key = $1', [creationKey]);
      }
    });
  }

  private async record<Departure>(
    client: PoolClient, seriesId: string, offset: number, state: SeriesEntry<Departure>['state'], departure: Departure | null,
  ) {
    await client.query(
      'UPDATE commerce.departure_series_dates SET state = $3, departure = $4::jsonb WHERE (series_id, offset_days) = ($1, $2)',
      [seriesId, offset, state, departure === null ? null : JSON.stringify(departure)],
    );
  }
}
