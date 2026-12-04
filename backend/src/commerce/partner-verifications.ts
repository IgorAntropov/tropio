import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { IdentityService } from '../identity/identity.service.js';
import { CommerceDatabase } from './commerce-database.js';
import type { PartnerVerificationInput } from './organization-input.js';
import { lockOrganizationMember } from './organizations.js';
import type { OrganizationActor } from './organizations.js';

interface DecisionRow {
  id: string;
  status: PartnerVerificationInput['status'];
  decided_at: Date;
  valid_until: Date | null;
}

const decisionColumns = 'id, status, decided_at, valid_until';

function lock(client: PoolClient, namespace: string, id: string) {
  return client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`commerce.${namespace}:${id}`]);
}

@Injectable()
export class PartnerVerifications {
  constructor(
    @Inject(CommerceDatabase) private readonly database: CommerceDatabase,
    @Inject(IdentityService) private readonly identity: IdentityService,
  ) {}

  async setVerifier(userId: string, commandId: string, enabled: boolean, actor: OrganizationActor) {
    await this.database.transaction(async (client) => {
      await lock(client, 'partner_verifier', userId);
      await actor.confirmSession();
      const { rows: [prior] } = await client.query<{ enabled: boolean }>(
        `SELECT enabled FROM commerce.partner_verifier_permissions WHERE user_id = $1 AND changed_by_user_id = $2 AND command_id = $3`,
        [userId, actor.userId, commandId],
      );
      if (prior) {
        if (prior.enabled !== enabled) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        return;
      }
      if (enabled && !await this.identity.isActiveVerifiedAccount(userId)) {
        throw new BffProblem('NOT_FOUND');
      }
      await client.query(
        `INSERT INTO commerce.partner_verifier_permissions (user_id, decision_version, changed_by_user_id, command_id, enabled)
         SELECT $1, COALESCE(max(decision_version), 0) + 1, $2, $3, $4
         FROM commerce.partner_verifier_permissions WHERE user_id = $1`, [userId, actor.userId, commandId, enabled],
      );
      await actor.confirmSession();
    });
  }

  async isVerified(organizationId: string): Promise<boolean> {
    return this.database.transaction(async (client) => {
      const { rows: [decision] } = await client.query<{ active: boolean }>(
        `SELECT (v.status = 'approved' AND v.valid_until > clock_timestamp()) AS active
         FROM commerce.partner_verifications v JOIN commerce.organizations o ON o.id = v.organization_id
         WHERE v.organization_id = $1 AND o.status = 'active'
         ORDER BY v.decision_version DESC LIMIT 1`, [organizationId],
      );
      return decision?.active === true;
    });
  }

  record(organizationId: string, commandId: string, input: PartnerVerificationInput, actor: OrganizationActor) {
    return this.database.transaction(async (client) => {
      await lock(client, 'partner_verifier', actor.userId);
      await lock(client, 'organization', organizationId);
      await lockOrganizationMember(client, organizationId, actor.userId);
      await actor.confirmSession();
      const { rowCount } = await client.query(
        `SELECT 1 FROM commerce.organizations o WHERE o.id = $1 AND o.status = 'active'
           AND (SELECT enabled FROM commerce.partner_verifier_permissions WHERE user_id = $2 ORDER BY decision_version DESC LIMIT 1)
           AND NOT EXISTS (
             SELECT 1 FROM commerce.organization_members m WHERE m.organization_id = o.id AND m.user_id = $2 AND m.enabled
           )`, [organizationId, actor.userId],
      );
      if (!rowCount || !await this.identity.isActiveVerifiedAccount(actor.userId)) {
        throw new BffProblem('NOT_FOUND');
      }
      const { rows: [prior] } = await client.query<DecisionRow>(
        `SELECT ${decisionColumns} FROM commerce.partner_verifications
         WHERE organization_id = $1 AND verified_by_user_id = $2 AND command_id = $3`,
        [organizationId, actor.userId, commandId],
      );
      if (prior) {
        if (prior.status !== input.status || (prior.valid_until?.toISOString() ?? null) !== input.valid_until) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        await actor.confirmSession();
        return prior;
      }
      const decision = await this.insert(client, organizationId, commandId, input, actor.userId);
      await actor.confirmSession();
      return decision;
    });
  }

  async seedInitial(organizationId: string, commandId: string, validUntil: string, verifierId: string) {
    await this.database.transaction(async (client) => {
      await lock(client, 'organization', organizationId);
      const { rowCount } = await client.query(
        'SELECT 1 FROM commerce.partner_verifications WHERE organization_id = $1 LIMIT 1', [organizationId],
      );
      if (!rowCount) {
        await this.insert(client, organizationId, commandId, { status: 'approved', valid_until: validUntil }, verifierId);
      }
    });
  }

  private async insert(client: PoolClient, organizationId: string, commandId: string, input: PartnerVerificationInput, verifierId: string) {
    const { rows: [decision] } = await client.query<DecisionRow>(
      `WITH decision_time AS MATERIALIZED (SELECT clock_timestamp() AS decided_at)
       INSERT INTO commerce.partner_verifications (organization_id, decision_version, status, verified_by_user_id, command_id, decided_at, valid_until)
       SELECT $1, COALESCE((SELECT max(decision_version) FROM commerce.partner_verifications WHERE organization_id = $1), 0) + 1,
         $2, $3, $4, decided_at, $5 FROM decision_time
       WHERE $5::timestamptz IS NULL OR $5 > decided_at
       RETURNING ${decisionColumns}`,
      [organizationId, input.status, verifierId, commandId, input.valid_until],
    );
    if (!decision) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return decision;
  }
}
