import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { IdentityService } from '../identity/identity.service.js';
import { CommerceDatabase } from './commerce-database.js';
import type { OrganizationInput } from './organization-input.js';

export type OrganizationRole = 'owner' | 'departure_editor';

export interface OrganizationActor {
  userId: string;
  confirmSession: () => Promise<void>;
}

interface Membership {
  user_id: string;
  role: OrganizationRole;
  enabled: boolean;
}

interface OrganizationName {
  id: string;
  name: string;
}

interface OrganizationSummary extends OrganizationName {
  role: OrganizationRole;
}

interface CreatedOrganization extends OrganizationInput {
  id: string;
}

function commandLock(client: PoolClient, ...key: string[]) {
  return client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify(key)]);
}

export function lockOrganizationMember(client: PoolClient, organizationId: string, userId: string) {
  return commandLock(client, 'commerce.organization.member', organizationId, userId);
}

async function lockMembership(client: PoolClient, organizationId: string, userId: string): Promise<OrganizationRole> {
  const { rows: [member] } = await client.query<{ role: OrganizationRole }>(
    `SELECT m.role FROM commerce.organization_members m
     JOIN commerce.organizations o ON o.id = m.organization_id
     WHERE m.organization_id = $1 AND m.user_id = $2 AND m.enabled
       AND o.status = 'active'
     FOR SHARE OF m`,
    [organizationId, userId],
  );
  if (!member) {
    throw new BffProblem('NOT_FOUND');
  }
  return member.role;
}

async function lockOwner(client: PoolClient, organizationId: string, userId: string) {
  if (await lockMembership(client, organizationId, userId) !== 'owner') {
    throw new BffProblem('NOT_FOUND');
  }
}

function audit(
  client: PoolClient, organizationId: string, actorId: string, subjectId: string,
  action: 'organization.created' | 'member.enabled' | 'member.revoked',
) {
  return client.query(
    `INSERT INTO commerce.organization_audit_events (organization_id, actor_user_id, subject_user_id, action)
     VALUES ($1, $2, $3, $4)`,
    [organizationId, actorId, subjectId, action],
  );
}

@Injectable()
export class Organizations {
  constructor(
    @Inject(CommerceDatabase) private readonly database: CommerceDatabase,
    @Inject(IdentityService) private readonly identity: IdentityService,
  ) {}

  async list(actorId: string): Promise<{ items: OrganizationSummary[] }> {
    if (!this.database.configured) {
      return { items: [] };
    }
    return this.database.transaction(async (client) => {
      const { rows: items } = await client.query<OrganizationSummary>(
        `SELECT o.id, o.name, m.role FROM commerce.organization_members m
         JOIN commerce.organizations o ON o.id = m.organization_id
         WHERE m.user_id = $1 AND m.enabled AND o.status = 'active'
         ORDER BY lower(o.name), o.id`,
        [actorId],
      );
      return { items };
    });
  }

  async publicNames(ids: string[]): Promise<Map<string, OrganizationName>> {
    if (!ids.length || !this.database.configured) {
      return new Map();
    }
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<OrganizationName>(
        `SELECT id, name FROM commerce.organizations WHERE id = ANY($1::uuid[]) AND status = 'active'`,
        [ids],
      );
      return new Map(rows.map(organization => [organization.id, organization]));
    });
  }

  ownerProfile(organizationId: string, userId: string): Promise<OrganizationName> {
    return this.database.transaction(async (client) => {
      const { rows: [organization] } = await client.query<OrganizationName>(
        `SELECT o.id, o.name FROM commerce.organization_members m
         JOIN commerce.organizations o ON o.id = m.organization_id
         WHERE o.id = $1 AND o.status = 'active' AND m.user_id = $2 AND m.enabled AND m.role = 'owner'`,
        [organizationId, userId],
      );
      if (!organization) {
        throw new BffProblem('NOT_FOUND');
      }
      return organization;
    });
  }

  async create(
    actor: OrganizationActor, key: string, input: OrganizationInput, organizationId?: string,
  ): Promise<CreatedOrganization> {
    return this.database.transaction(async (client) => {
      await commandLock(client, 'commerce.organization.create', actor.userId, key);
      await actor.confirmSession();
      const { rows: [prior] } = await client.query<CreatedOrganization>(
        `SELECT c.organization_id AS id, o.name, c.owner_user_id
         FROM commerce.organization_commands c JOIN commerce.organizations o ON o.id = c.organization_id
         WHERE c.actor_user_id = $1 AND c.idempotency_key = $2`,
        [actor.userId, key],
      );
      if (prior) {
        if (prior.name !== input.name || prior.owner_user_id !== input.owner_user_id
          || (organizationId !== undefined && organizationId !== prior.id)) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        return prior;
      }
      if (!await this.identity.isActiveVerifiedAccount(input.owner_user_id)) {
        throw new BffProblem('NOT_FOUND');
      }
      const { rows: [organization] } = await client.query<{ id: string; name: string }>(
        'INSERT INTO commerce.organizations (id, name) VALUES (COALESCE($1::uuid, gen_random_uuid()), $2) RETURNING id, name',
        [organizationId ?? null, input.name],
      );
      const { id, name } = organization!;
      await client.query(
        `INSERT INTO commerce.organization_members (organization_id, user_id, role)
         VALUES ($1, $2, 'owner')`, [id, input.owner_user_id],
      );
      await client.query(
        `INSERT INTO commerce.organization_commands (actor_user_id, idempotency_key, organization_id, owner_user_id)
         VALUES ($1, $2, $3, $4)`,
        [actor.userId, key, id, input.owner_user_id],
      );
      await audit(client, id, actor.userId, input.owner_user_id, 'organization.created');
      await actor.confirmSession();
      return { id, name, owner_user_id: input.owner_user_id };
    });
  }

  async listMembers(actor: OrganizationActor, organizationId: string): Promise<{ items: Membership[] }> {
    return this.database.transaction(async (client) => {
      await lockOwner(client, organizationId, actor.userId);
      const { rows: items } = await client.query<Membership>(
        `SELECT user_id, role, enabled FROM commerce.organization_members
         WHERE organization_id = $1 ORDER BY role = 'owner' DESC, enabled DESC, user_id`,
        [organizationId],
      );
      await actor.confirmSession();
      return { items };
    });
  }

  async setMember(actor: OrganizationActor, organizationId: string, userId: string, enabled: boolean): Promise<Membership> {
    return this.database.transaction(async (client) => {
      await lockOwner(client, organizationId, actor.userId);
      if (actor.userId === userId) {
        throw new BffProblem('ORGANIZATION_OWNER_IMMUTABLE');
      }
      await lockOrganizationMember(client, organizationId, userId);
      const { rows: [member] } = await client.query<Membership>(
        `SELECT user_id, role, enabled FROM commerce.organization_members
         WHERE organization_id = $1 AND user_id = $2 FOR UPDATE`,
        [organizationId, userId],
      );
      if (!member && !enabled) {
        throw new BffProblem('NOT_FOUND');
      }
      if (member?.enabled !== enabled) {
        if (enabled && !await this.identity.isActiveVerifiedAccount(userId)) {
          throw new BffProblem('NOT_FOUND');
        }
        await client.query(
          `INSERT INTO commerce.organization_members (organization_id, user_id, role, enabled)
           VALUES ($1, $2, 'departure_editor', $3)
           ON CONFLICT (organization_id, user_id) DO UPDATE SET enabled = EXCLUDED.enabled`,
          [organizationId, userId, enabled],
        );
        await audit(client, organizationId, actor.userId, userId, enabled ? 'member.enabled' : 'member.revoked');
      }
      await actor.confirmSession();
      return { user_id: userId, role: 'departure_editor', enabled };
    });
  }

  async withDepartureAccess<T>(organizationId: string, actorId: string, operation: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.database.transaction(async (client) => {
      await client.query('SET LOCAL idle_in_transaction_session_timeout = 0');
      await lockMembership(client, organizationId, actorId);
      return operation(client);
    });
  }

  withStableDepartureAccess<T>(organizationId: string, actorId: string, operation: (assertRoleHeld: () => Promise<void>) => Promise<T>) {
    return this.withDepartureAccess(organizationId, actorId, client => operation(async () => {
      await lockMembership(client, organizationId, actorId);
    }));
  }

  async departureRepresentative(client: PoolClient, organizationId: string): Promise<string> {
    const { rows: [member] } = await client.query<{ user_id: string }>(
      `SELECT user_id FROM commerce.organization_members WHERE organization_id = $1 AND role = 'owner' AND enabled FOR SHARE`,
      [organizationId],
    );
    if (!member) {
      throw new BffProblem('NOT_FOUND');
    }
    return member.user_id;
  }
}
