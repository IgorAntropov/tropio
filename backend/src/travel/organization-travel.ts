import {
  createHash,
  randomUUID,
} from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { Organizations } from '../commerce/organizations.js';
import { BffProblem } from '../http/bff-problem.js';
import { departureCancellationAvailableSql } from './departure-changes.js';
import { unpublishedDepartureChangesSql } from './departure-reschedule-store.js';
import {
  lockOrganizationDepartureDates,
  organizationDepartureDatesOccupied,
} from './organization-departure-schedule.js';
import type {
  OrganizationDepartureInput,
  OrganizationTemplateInput,
} from './organization-template-input.js';
import { paidPublicationVisibleSql } from './paid-departure-publication.js';
import { TravelDatabase } from './travel-database.js';
import type { TravelEditor } from './travel.service.js';
import type { TripLifecycle } from './trip-lifecycle.js';

type Action = 'template.create' | 'template.update' | 'departure.create' | 'departure.series' | 'departure.price';

export type OrganizationTemplate = OrganizationTemplateInput & {
  id: string;
  organization_id: string;
  template_revision_id: string;
};

export type OrganizationDeparture = OrganizationDepartureInput & {
  id: string;
  organization_id: string;
  template_id: string;
  trip_revision_id: string;
  status: 'draft' | 'published';
  occupied_slots: number;
  price_editable: boolean;
  active_publication?: Pick<OrganizationDepartureInput, 'start_date' | 'end_date' | 'capacity'> | null;
};

type ListedOrganizationDeparture = OrganizationDeparture & {
  lifecycle: TripLifecycle;
  active_publication_id: string | null;
  pending_applications: number;
  available_actions: ('cancel' | 'reschedule')[];
};

const templateColumns = 't.id, t.organization_id, r.id AS template_revision_id, r.title, r.description, r.days';
const currentTemplate = `travel.trip_templates t
  JOIN travel.trip_template_revisions r ON (t.id, t.current_revision_id) = (r.template_id, r.id)`;
const departureColumns = `t.id, t.organization_id, t.template_id, t.template_revision_id, t.trip_revision_id,
  to_char(t.start_date, 'YYYY-MM-DD') AS start_date, to_char(t.end_date, 'YYYY-MM-DD') AS end_date,
  t.free_capacity AS capacity, t.departure_price_minor::float8 AS price_minor, t.departure_currency AS currency,
  to_char(t.sales_start_date, 'YYYY-MM-DD') AS sales_start_date, to_char(t.sales_end_date, 'YYYY-MM-DD') AS sales_end_date,
  CASE WHEN t.visibility = 'public' AND t.publication_id IS NOT NULL
    AND ${paidPublicationVisibleSql('t.publication_id')} THEN 'published' ELSE 'draft' END AS status,
  (t.visibility = 'private' AND t.lifecycle = 'planned') AS price_editable`;

const occupiedSlots = `(SELECT count(*)::integer FROM travel.trip_participants p
  WHERE p.trip_id = t.id AND p.status = 'confirmed' AND p.user_id IS DISTINCT FROM t.organization_representative_user_id) AS occupied_slots`;

async function getTemplate(
  client: PoolClient, organizationId: string, templateId: string, lock: '' | ' FOR SHARE OF t' | ' FOR UPDATE OF t' = '',
) {
  if (lock) {
    const { rowCount } = await client.query(
      `SELECT 1 FROM travel.trip_templates t WHERE t.organization_id = $1 AND t.id = $2${lock}`,
      [organizationId, templateId],
    );
    if (!rowCount) {
      throw new BffProblem('NOT_FOUND');
    }
  }
  const { rows: [template] } = await client.query<OrganizationTemplate>(
    `SELECT ${templateColumns} FROM ${currentTemplate} WHERE t.organization_id = $1 AND t.id = $2`,
    [organizationId, templateId],
  );
  if (!template) {
    throw new BffProblem('NOT_FOUND');
  }
  return template;
}

async function insertRevision(client: PoolClient, editor: TravelEditor, templateId: string, revisionId: string, input: OrganizationTemplateInput) {
  await client.query(
    `INSERT INTO travel.trip_template_revisions (id, template_id, actor_user_id, title, description, days)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [revisionId, templateId, editor.userId, input.title, input.description, JSON.stringify(input.days)],
  );
}

export function assertOrganizationDepartureDuration(start: string, end: string, dayCount: number) {
  const duration = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
  if (duration < dayCount) {
    throw new BffProblem('INVALID_TRIP_DATES');
  }
}

export async function insertOrganizationDeparture(
  client: PoolClient, editor: TravelEditor, template: OrganizationTemplate, input: OrganizationDepartureInput,
  options?: { creationKey: string; timezone: string | null },
) {
  assertOrganizationDepartureDuration(input.start_date, input.end_date, template.days.length);
  await lockOrganizationDepartureDates(client, template.id);
  if (await organizationDepartureDatesOccupied(client, template.organization_id, template.id, input.start_date, input.end_date)) {
    return null;
  }
  const { rows: [departure] } = await client.query<OrganizationDeparture>(
    `INSERT INTO travel.trips AS t (
       created_by_user_id, organization_id, template_id, template_revision_id, title, description,
       start_date, end_date, free_capacity, departure_price_minor, departure_currency, sales_start_date, sales_end_date,
       departure_series_ready, departure_series_creation_key, timezone)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     ON CONFLICT (template_id, start_date, end_date) WHERE template_id IS NOT NULL DO NOTHING
     RETURNING ${departureColumns}, 0 AS occupied_slots`,
    [editor.userId, template.organization_id, template.id, template.template_revision_id, template.title, template.description,
      input.start_date, input.end_date, input.capacity, input.price_minor, input.currency, input.sales_start_date, input.sales_end_date,
      !options, options?.creationKey ?? null, options?.timezone ?? null],
  );
  if (!departure) {
    return null;
  }
  await client.query(
    `INSERT INTO travel.trip_days (trip_id, position, local_date, description)
     SELECT $1, day.position, $2::date + (day.position - 1), day.description
     FROM jsonb_to_recordset($3::jsonb) AS day(position integer, description text)`,
    [departure.id, input.start_date, JSON.stringify(template.days)],
  );
  await client.query(
    `INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
     VALUES ($1, $2, 'departure.create', $3)`,
    [departure.id, editor.userId, template.id],
  );
  return departure;
}

@Injectable()
export class OrganizationTravel {
  constructor(
    @Inject(TravelDatabase) private readonly database: TravelDatabase,
    @Inject(Organizations) private readonly organizations: Organizations,
  ) {}

  async listTemplates(actorId: string, organizationId: string) {
    return this.organizations.withDepartureAccess(organizationId, actorId, () => this.database.transaction(async (client) => {
      const { rows: items } = await client.query<OrganizationTemplate>(
        `SELECT ${templateColumns} FROM ${currentTemplate} WHERE t.organization_id = $1 ORDER BY r.title, t.id`,
        [organizationId],
      );
      return { items };
    }));
  }

  async readTemplate(actorId: string, organizationId: string, templateId: string) {
    return this.organizations.withDepartureAccess(organizationId, actorId, () =>
      this.database.transaction(client => getTemplate(client, organizationId, templateId)));
  }

  async createTemplate(editor: TravelEditor, organizationId: string, key: string, input: OrganizationTemplateInput) {
    return this.command(editor, organizationId, 'template.create', organizationId, key, input, async (client) => {
      const id = randomUUID();
      const revisionId = randomUUID();
      await client.query('INSERT INTO travel.trip_templates (id, organization_id, current_revision_id) VALUES ($1, $2, $3)',
        [id, organizationId, revisionId]);
      await insertRevision(client, editor, id, revisionId, input);
      return getTemplate(client, organizationId, id);
    });
  }

  async updateTemplate(
    editor: TravelEditor,
    organizationId: string,
    templateId: string,
    key: string,
    input: { template_revision_id: string; template: OrganizationTemplateInput },
  ) {
    return this.command(editor, organizationId, 'template.update', templateId, key, input, async (client) => {
      const current = await getTemplate(client, organizationId, templateId, ' FOR UPDATE OF t');
      if (current.template_revision_id !== input.template_revision_id) {
        throw new BffProblem('TRIP_REVISION_CONFLICT');
      }
      const revisionId = randomUUID();
      await insertRevision(client, editor, templateId, revisionId, input.template);
      await client.query('UPDATE travel.trip_templates SET current_revision_id = $2 WHERE id = $1', [templateId, revisionId]);
      return getTemplate(client, organizationId, templateId);
    });
  }

  async listDepartures(actorId: string, organizationId: string, templateId: string) {
    return this.organizations.withDepartureAccess(organizationId, actorId, () => this.database.transaction(async (client) => {
      await getTemplate(client, organizationId, templateId);
      const { rows: items } = await client.query<ListedOrganizationDeparture>(
        `SELECT ${departureColumns}, ${occupiedSlots},
           CASE WHEN v.publication_id IS NOT NULL THEN jsonb_build_object('start_date', v.snapshot->'start_date',
             'end_date', v.snapshot->'end_date', 'capacity', v.snapshot->'free_capacity') END AS active_publication,
           t.lifecycle, v.publication_id AS active_publication_id,
           (SELECT count(*)::int FROM travel.trip_applications a WHERE a.trip_id = t.id AND a.status = 'pending') AS pending_applications,
           CASE WHEN ${departureCancellationAvailableSql} IS NOT TRUE THEN ARRAY[]::text[]
             WHEN ${unpublishedDepartureChangesSql('NULL')} THEN ARRAY['cancel']
             ELSE ARRAY['cancel', 'reschedule'] END AS available_actions
         FROM travel.trips t
         LEFT JOIN travel.trip_versions v ON (v.trip_id, v.publication_id) = (t.id, t.publication_id)
           AND t.visibility = 'public' AND ${paidPublicationVisibleSql('v.publication_id')}
         WHERE (organization_id, template_id) = ($1, $2) AND archived_at IS NULL AND departure_series_ready
         ORDER BY start_date, end_date, id`,
        [organizationId, templateId],
      );
      return { items };
    }));
  }

  async createDeparture(editor: TravelEditor, organizationId: string, templateId: string, key: string, input: OrganizationDepartureInput) {
    return this.command(editor, organizationId, 'departure.create', templateId, key, input, async (client) => {
      const template = await getTemplate(client, organizationId, templateId, ' FOR SHARE OF t');
      if (template.template_revision_id !== input.template_revision_id) {
        throw new BffProblem('TRIP_REVISION_CONFLICT');
      }
      const departure = await insertOrganizationDeparture(client, editor, template, input);
      if (!departure) {
        throw new BffProblem('TRIP_DEPARTURE_DATES_CONFLICT');
      }
      return departure;
    });
  }

  async updatePrice(
    editor: TravelEditor, organizationId: string, templateId: string, departureId: string, key: string,
    input: Pick<OrganizationDeparture, 'price_minor' | 'currency' | 'trip_revision_id'>,
  ) {
    return this.command(editor, organizationId, 'departure.price', departureId, key, { templateId, ...input }, async (client) => {
      const { rows: [current] } = await client.query<OrganizationDeparture>(
        `SELECT ${departureColumns}, ${occupiedSlots} FROM travel.trips t
         WHERE (organization_id, template_id, id) = ($1, $2, $3) AND archived_at IS NULL AND departure_series_ready FOR UPDATE`,
        [organizationId, templateId, departureId],
      );
      if (!current) {
        throw new BffProblem('NOT_FOUND');
      }
      if (current.trip_revision_id !== input.trip_revision_id) {
        throw new BffProblem('TRIP_REVISION_CONFLICT', { currentTripRevisionId: current.trip_revision_id });
      }
      if (!current.price_editable) {
        throw new BffProblem('INVALID_REQUEST');
      }
      if (current.price_minor === input.price_minor && current.currency === input.currency) {
        return current;
      }

      const { rows: [updated] } = await client.query<OrganizationDeparture>(
        `UPDATE travel.trips t SET departure_price_minor = $2, departure_currency = $3,
           trip_revision_id = gen_random_uuid(), version = version + 1, updated_at = greatest(updated_at, clock_timestamp())
         WHERE id = $1 RETURNING ${departureColumns}, ${occupiedSlots}`,
        [departureId, input.price_minor, input.currency],
      );
      await client.query(
        `INSERT INTO travel.trip_audit_events (trip_id, actor_user_id, action, object_id)
         VALUES ($1, $2, 'departure.price', $1)`,
        [departureId, editor.userId],
      );
      if (!updated) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return updated;
    });
  }

  private async command<Result extends object>(
    editor: TravelEditor,
    organizationId: string,
    action: Action,
    targetId: string,
    key: string,
    input: object,
    run: (client: PoolClient) => Promise<Result>,
  ): Promise<Result> {
    return this.organizations.withDepartureAccess(organizationId, editor.userId, () =>
      this.database.transaction(client => executeOrganizationTravelCommand(client, editor, organizationId, action, targetId, key, input, run)));
  }
}

export async function executeOrganizationTravelCommand<Result extends object>(
  client: PoolClient,
  editor: TravelEditor,
  organizationId: string,
  action: Action,
  targetId: string,
  key: string,
  input: object,
  run: (client: PoolClient) => Promise<Result>,
): Promise<Result> {
  const identity = [organizationId, editor.userId, action, targetId, key];
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify(identity)]);
  await editor.confirmSession();
  const { rows: [previous] } = await client.query<{ request_fingerprint: string; response: Result }>(
    `SELECT request_fingerprint, response FROM travel.organization_travel_commands
     WHERE (organization_id, actor_user_id, action, target_id, idempotency_key) = ($1, $2, $3, $4, $5)`,
    identity,
  );
  if (previous) {
    if (previous.request_fingerprint !== fingerprint) {
      throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
    }
    return previous.response;
  }
  const response = await run(client);
  await editor.confirmSession();
  await client.query(
    `INSERT INTO travel.organization_travel_commands
      (organization_id, actor_user_id, action, target_id, idempotency_key, request_fingerprint, response)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [...identity, fingerprint, JSON.stringify(response)],
  );
  return response;
}
