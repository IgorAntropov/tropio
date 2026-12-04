import {
  createHash,
  createHmac,
} from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import type {
  SeriesDate,
  SeriesScope,
  SeriesTerms,
} from '../commerce/departure-series.js';
import { DepartureSeriesStore } from '../commerce/departure-series.js';
import { Organizations } from '../commerce/organizations.js';
import { BffProblem } from '../http/bff-problem.js';
import { equalSecret } from '../identity/identity-crypto.js';
import { organizationDepartureMatchesDates } from './organization-departure-schedule.js';
import type { SeriesSelection } from './organization-series-input.js';
import type {
  OrganizationDeparture,
  OrganizationTemplate,
} from './organization-travel.js';
import {
  assertOrganizationDepartureDuration,
  executeOrganizationTravelCommand,
  insertOrganizationDeparture,
} from './organization-travel.js';
import { TravelDatabase } from './travel-database.js';
import { date } from './travel-input.js';
import type { TravelEditor } from './travel.service.js';

type Source = SeriesTerms & Omit<SeriesDate, 'offset_days'> & {
  trip_revision_id: string;
  current_revision_id: string;
  template_day_count: number;
};

function shift(value: string, offset: number): string;
function shift(value: string | null, offset: number): string | null;
function shift(value: string | null, offset: number) {
  if (!value) {
    return null;
  }
  const result = new Date(value + 'T00:00:00Z');
  result.setUTCDate(result.getUTCDate() + offset);
  if (result.getUTCFullYear() > 9999) {
    throw new BffProblem('INVALID_TRIP_DATES');
  }
  return date(result.toISOString().slice(0, 10));
}

function datesFor(source: Source, selection: SeriesSelection): SeriesDate[] {
  assertOrganizationDepartureDuration(source.start_date, source.end_date, source.template_day_count);
  return Array.from({ length: selection.count }, (_, index) => {
    const offset_days = (index + 1) * selection.interval_days;
    return {
      offset_days,
      start_date: shift(source.start_date, offset_days),
      end_date: shift(source.end_date, offset_days),
      sales_start_date: shift(source.sales_start_date, offset_days),
      sales_end_date: shift(source.sales_end_date, offset_days),
    };
  });
}

function previewToken(secret: string, scope: SeriesScope, source: Source, selection: SeriesSelection, occupied: number) {
  const mask = occupied.toString(16).padStart(3, '0');
  const signature = createHmac('sha256', secret)
    .update(JSON.stringify(['tropio:departure-series:v1', scope, source, selection, mask])).digest('hex');
  return mask + '.' + signature;
}

async function seriesSource(client: PoolClient, scope: SeriesScope) {
  const { rows: [template] } = await client.query<{ current_revision_id: string }>(
    'SELECT current_revision_id FROM travel.trip_templates WHERE (organization_id, id) = ($1, $2) FOR SHARE',
    [scope.organizationId, scope.templateId],
  );
  const { rows: [source] } = await client.query<Omit<Source, 'current_revision_id'>>(
    `SELECT trip_revision_id, template_revision_id, jsonb_array_length(r.days) AS template_day_count,
       free_capacity AS capacity, departure_price_minor::float8 AS price_minor,
       departure_currency AS currency, timezone, to_char(start_date, 'YYYY-MM-DD') AS start_date,
       to_char(end_date, 'YYYY-MM-DD') AS end_date, to_char(sales_start_date, 'YYYY-MM-DD') AS sales_start_date,
       to_char(sales_end_date, 'YYYY-MM-DD') AS sales_end_date
     FROM travel.trips t JOIN travel.trip_template_revisions r ON (t.template_id, t.template_revision_id) = (r.template_id, r.id)
     WHERE (t.organization_id, t.template_id, t.id) = ($1, $2, $3)
       AND departure_series_ready AND archived_at IS NULL AND lifecycle <> 'cancelled' FOR SHARE OF t`,
    [scope.organizationId, scope.templateId, scope.sourceId],
  );
  if (!template || !source) {
    throw new BffProblem('NOT_FOUND');
  }
  return { ...source, ...template };
}

async function occupiedDates(client: PoolClient, scope: SeriesScope, items: SeriesDate[]) {
  const { rows } = await client.query<{ occupied: boolean }>(
    `SELECT EXISTS (SELECT FROM travel.trips t
       WHERE (t.organization_id, t.template_id) = ($1, $2)
         AND ${organizationDepartureMatchesDates('d.start_date', 'd.end_date')}) AS occupied
     FROM jsonb_to_recordset($3::jsonb) AS d(offset_days integer, start_date date, end_date date) ORDER BY d.offset_days`,
    [scope.organizationId, scope.templateId, JSON.stringify(items)],
  );
  return rows.reduce((mask, row, index) => row.occupied ? mask | (1 << index) : mask, 0);
}

@Injectable()
export class DepartureSeries {
  constructor(
    @Inject(TravelDatabase) private readonly database: TravelDatabase,
    @Inject(Organizations) private readonly organizations: Organizations,
    @Inject(DepartureSeriesStore) private readonly store: DepartureSeriesStore,
  ) {}

  async preview(editor: TravelEditor, scope: SeriesScope, selection: SeriesSelection, secret: string) {
    return this.organizations.withDepartureAccess(scope.organizationId, scope.actorId, () =>
      this.database.transaction(async (client) => {
        await editor.confirmSession();
        const source = await seriesSource(client, scope);
        const dates = datesFor(source, selection);
        const occupied = await occupiedDates(client, scope, dates);
        return {
          preview_token: previewToken(secret, scope, source, selection, occupied),
          items: dates.map((item, index) => ({ ...item, status: occupied & (1 << index) ? 'skipped' : 'available' })),
        };
      }));
  }

  async confirm(
    editor: TravelEditor, scope: SeriesScope, key: string, selection: SeriesSelection, token: string, secret: string,
  ) {
    const fingerprint = createHash('sha256').update(JSON.stringify([selection, token])).digest('hex');
    const series = await this.store.reserve(scope, editor, key, fingerprint, () => this.database.transaction(async (client) => {
      const source = await seriesSource(client, scope);
      const previouslyOccupied = Number.parseInt(token.slice(0, 3), 16);
      if (!equalSecret(token, previewToken(secret, scope, source, selection, previouslyOccupied))) {
        throw new BffProblem('TRIP_REVISION_CONFLICT');
      }
      const items = datesFor(source, selection)
        .map((item, index) => ({ ...item, status: previouslyOccupied & (1 << index) ? 'skipped' as const : 'pending' as const }))
        .filter(item => !selection.excluded_offsets.includes(item.offset_days));
      if (!items.some(item => item.status === 'pending')) {
        throw new BffProblem('INVALID_REQUEST');
      }
      return { ...source, items };
    }));

    await this.store.complete(scope, editor, series,
      (creationKey, dates, terms) => this.createDate(editor, scope, creationKey, dates, terms),
      departure => this.release(departure));
    return this.read(editor, scope, key);
  }

  read(editor: TravelEditor, scope: SeriesScope, key: string) {
    return this.store.read<OrganizationDeparture>(scope, editor, key);
  }

  async createDate(editor: TravelEditor, scope: SeriesScope, key: string, dates: SeriesDate, terms: SeriesTerms) {
    const { start_date, end_date, sales_start_date, sales_end_date } = dates;
    const { template_revision_id, capacity, price_minor, currency, timezone } = terms;
    const input = {
      start_date,
      end_date,
      sales_start_date,
      sales_end_date,
      template_revision_id,
      capacity,
      price_minor,
      currency,
    };
    const { departure } = await this.database.transaction(client =>
      executeOrganizationTravelCommand(client, editor, scope.organizationId, 'departure.series', scope.templateId, key,
        { ...input, timezone }, async (transaction) => {
          const { rows: [template] } = await transaction.query<OrganizationTemplate>(
            `SELECT t.id, t.organization_id, r.id AS template_revision_id, r.title, r.description, r.days
             FROM travel.trip_templates t JOIN travel.trip_template_revisions r ON r.template_id = t.id
             WHERE (t.organization_id, t.id, r.id) = ($1, $2, $3)`,
            [scope.organizationId, scope.templateId, template_revision_id],
          );
          if (!template) {
            throw new BffProblem('NOT_FOUND');
          }
          return { departure: await insertOrganizationDeparture(transaction, editor, template, input, { creationKey: key, timezone }) };
        }));
    return departure;
  }

  get recoveryConfigured() {
    return this.store.configured;
  }

  async recover() {
    const { rows } = await this.database.transaction(client => client.query<{ creation_key: string; departure: OrganizationDeparture }>(
      `SELECT t.departure_series_creation_key AS creation_key, command.response->'departure' AS departure
       FROM travel.trips t JOIN travel.organization_travel_commands command ON
          (command.organization_id, command.actor_user_id, command.action, command.target_id, command.idempotency_key) =
          (t.organization_id, t.created_by_user_id, 'departure.series', t.template_id, t.departure_series_creation_key)
       WHERE NOT t.departure_series_ready AND command.response->'departure'->>'id' = t.id::text
       ORDER BY t.id LIMIT 12`,
    ));
    await this.store.recoverRecorded(rows, departure => this.release(departure));
  }

  private async release(departure: OrganizationDeparture) {
    await this.database.transaction(async (client) => {
      const { rowCount } = await client.query(
        'UPDATE travel.trips SET departure_series_ready = true WHERE (organization_id, template_id, id) = ($1, $2, $3)',
        [departure.organization_id, departure.template_id, departure.id],
      );
      if (!rowCount) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
    });
  }
}
