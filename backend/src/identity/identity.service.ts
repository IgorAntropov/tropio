import { EventEmitter } from 'node:events';
import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { readImageUpload } from '../http/image-upload.js';
import type { ImageUpload } from '../http/image-upload.js';
import {
  csrfToken,
  hashPassword,
  matchesPassword,
  randomToken,
  tokenHash,
} from './identity-crypto.js';
import { IdentityDatabase } from './identity-database.js';
import { adminUsersInput } from './identity-input.js';
import type {
  AdminUserStatus,
  ProfilePatch,
} from './identity-input.js';
import {
  passwordResetLifetimeSeconds,
  registrationLifetimeSeconds,
  registrationResendCooldownSeconds,
} from './identity-link.js';
import { IDENTITY_SETTINGS } from './identity.config.js';
import type {
  IdentityMail,
  IdentityMailer,
  IdentitySettings,
} from './identity.config.js';

const sessionLifetimeSeconds = 30 * 24 * 3600;
const adminUsersPageSize = 25;

type AuthFlow = 'register' | 'resend-verification' | 'verify-email' | 'login' | 'request-password-reset' | 'reset-password' | 'oauth-start' | 'oauth-callback' | 'oauth-registration';

// Credential-dependent paths for email and privileged roles still require a verified address.
const activeProfile = `u.status = 'active' AND (u.email_verified_at IS NOT NULL
  OR EXISTS (SELECT 1 FROM identity.auth_identities a WHERE a.user_id = u.id))`;
const matchingTravelers = `u.id <> $1 AND ${activeProfile}
  AND ($2::text = '' OR strpos(lower(u.display_name), lower($2)) > 0)
  AND ($3::uuid[] IS NULL OR u.id = ANY($3))`;
const activeSession = `s.revoked_at IS NULL AND s.expires_at > clock_timestamp() AND ${activeProfile}`;
const validSession = `s.refresh_token_hash = $1 AND ${activeSession}`;
const ownerProfile = `u.status = 'active' AND u.password_hash IS NOT NULL AND u.email_verified_at IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM identity.auth_identities a WHERE a.user_id = u.id)
  AND EXISTS (SELECT 1 FROM identity.user_roles r WHERE r.user_id = u.id AND r.role_code = 'super_admin')`;

interface AvatarRow {
  id: string;
  object_key: string;
}

interface ProfileRow {
  id: string;
  display_name: string;
  bio: string | null;
  avatar_id: string | null;
  object_key: string | null;
  custom_avatar_id: string | null;
}

interface SessionRow extends ProfileRow {
  session_id: string;
  expires_at: Date;
}

interface LoginRow {
  id: string;
  password_hash: string;
}

interface RegistrationRow {
  email_normalized: string;
  password_hash: string;
  terms_version: string;
  accepted_at: Date;
}

interface AdminUserRow {
  id: string;
  display_name: string;
  email: string | null;
  created_at: Date;
  status: AdminUserStatus;
}

type AdminUserAccessRow = (AdminUserRow & { allowed: true }) | { allowed: boolean | null; id: null };

function avatar(row: AvatarRow): { id: string; url: string } | null {
  if (!/^avatars\/[a-zA-Z0-9][a-zA-Z0-9._-]*\.(png|webp|avif)$/.test(row.object_key)) {
    return null;
  }
  return { id: row.id, url: `/${row.object_key}` };
}

function profile(row: ProfileRow) {
  const selected = row.avatar_id && row.object_key ? avatar({ id: row.avatar_id, object_key: row.object_key }) : null;
  const custom = row.custom_avatar_id ? { id: row.custom_avatar_id, url: `/api/v1/users/${row.id}/avatars/${row.custom_avatar_id}` } : null;
  return {
    id: row.id,
    display_name: row.display_name,
    bio: row.bio,
    avatar: custom ?? selected,
  };
}

export type PublicOrganizer = Pick<ReturnType<typeof profile>, 'id' | 'display_name' | 'avatar'>;

function privateProfile(row: ProfileRow, token: string) {
  return { ...profile(row), csrf_token: csrfToken(token) };
}

async function avatarWebp(upload: ImageUpload) {
  const { image } = await readImageUpload(upload);
  try {
    return await image.autoOrient().resize(256, 256, { fit: 'cover' }).webp({ quality: 85 }).toBuffer();
  }
  catch {
    throw new BffProblem('INVALID_REQUEST');
  }
}

export async function loadSession(client: PoolClient, token: string): Promise<SessionRow> {
  const { rows: [session] } = await client.query<SessionRow>(
    `SELECT u.id, u.display_name, u.bio, a.id AS avatar_id, a.object_key, custom.id AS custom_avatar_id,
            s.id AS session_id, s.expires_at
     FROM identity.sessions s
     JOIN identity.users u ON u.id = s.user_id
     LEFT JOIN identity.avatar_assets a ON a.id = u.avatar_asset_id
     LEFT JOIN identity.custom_avatars custom ON custom.user_id = u.id AND custom.id::text = u.custom_avatar_object_key
     WHERE ${validSession}`,
    [tokenHash(token)],
  );
  if (!session) {
    throw new BffProblem('SESSION_REQUIRED');
  }
  return session;
}

export async function lockAccount(client: PoolClient, id: string): Promise<void> {
  await client.query('SELECT id FROM identity.users WHERE id = $1 FOR UPDATE', [id]);
}

async function ownerAccess(client: PoolClient, id: string): Promise<boolean> {
  const { rowCount } = await client.query(
    `SELECT 1 FROM identity.users u WHERE u.id = $1 AND ${ownerProfile}`,
    [id],
  );
  return rowCount === 1;
}

@Injectable()
export class IdentityService {
  public readonly sessionChanged = new EventEmitter<{ changed: [userId: string] }>();

  private readonly logger = new Logger(IdentityService.name);

  constructor(
    @Inject(IdentityDatabase) private readonly database: IdentityDatabase,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  async limit(flow: AuthFlow, source: string, email?: string): Promise<void> {
    const entries = [
      { key: tokenHash(`${flow}:source:${source}`), limit: this.settings.rateLimit.source },
    ];
    if (email) {
      entries.push({ key: tokenHash(`${flow}:email:${email}`), limit: this.settings.rateLimit.email });
    }
    await this.checkRateLimits(entries);
  }

  async limitAccountDeletion(userId: string, operation: 'preview' | 'confirm'): Promise<void> {
    await this.checkRateLimits([{ key: tokenHash(`account-deletion:${operation}:${userId}`), limit: this.settings.rateLimit.email }]);
  }

  private async checkRateLimits(entries: { key: string; limit: number }[]): Promise<void> {
    const retryAfter = await this.database.transaction(async (client) => {
      await client.query('DELETE FROM identity.auth_rate_windows WHERE expires_at <= now()');
      let retryAfter = 0;
      for (const { key, limit } of entries) {
        const { rows: [result] } = await client.query<{ attempts: number; retry_after: number }>(
          `INSERT INTO identity.auth_rate_windows (key, attempts, expires_at)
           VALUES ($1, 1, now() + interval '10 minutes')
           ON CONFLICT (key) DO UPDATE
             SET attempts = CASE WHEN auth_rate_windows.expires_at <= now() THEN 1
                                 ELSE LEAST(auth_rate_windows.attempts + 1, 1000000) END,
                 expires_at = CASE WHEN auth_rate_windows.expires_at <= now() THEN EXCLUDED.expires_at
                                   ELSE auth_rate_windows.expires_at END
           RETURNING attempts, ceil(extract(epoch FROM expires_at - now()))::int AS retry_after`,
          [key],
        );
        if (result && result.attempts > limit) {
          retryAfter = Math.max(retryAfter, result.retry_after);
        }
      }
      return retryAfter;
    });

    if (retryAfter > 0) {
      throw new BffProblem('RATE_LIMITED', { retryAfter });
    }
  }

  private get mailer() {
    if (!this.settings.mailer) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    return this.settings.mailer;
  }

  private async sendMail(mailer: IdentityMailer, message: IdentityMail): Promise<void> {
    try {
      await mailer.send(message);
    }
    catch {
      this.logger.error('Identity could not enqueue a transactional email');
    }
  }

  private async lockPendingRegistration(client: PoolClient, email: string, proofHash: string): Promise<boolean> {
    const { rows: [registration] } = await client.query<{ retry_after: number }>(
      `WITH pending AS MATERIALIZED (
         SELECT expires_at FROM identity.pending_registrations
         WHERE proof_hash = $1 AND email_normalized = $2
           AND NOT EXISTS (SELECT 1 FROM identity.users WHERE email_normalized = $2)
         FOR UPDATE
       )
       SELECT ceil(extract(epoch FROM expires_at - clock_timestamp()))::int - $3::integer AS retry_after
       FROM pending WHERE expires_at > clock_timestamp()`,
      [proofHash, email, registrationLifetimeSeconds - registrationResendCooldownSeconds],
    );
    if (registration && registration.retry_after > 0) {
      throw new BffProblem('RATE_LIMITED', { retryAfter: registration.retry_after });
    }
    return !!registration;
  }

  async register(email: string, password: string, previousProof?: string): Promise<string> {
    const mailer = this.mailer;
    const { termsVersion } = this.settings;
    if (!termsVersion?.trim()) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    const proof = randomToken();
    const token = randomToken();
    const passwordHash = await hashPassword(password);
    const previousProofHash = previousProof ? tokenHash(previousProof) : null;

    const sentProof = await this.database.transaction(async (client) => {
      if (previousProof && previousProofHash && await this.lockPendingRegistration(client, email, previousProofHash)) {
        await client.query(
          `UPDATE identity.pending_registrations
           SET password_hash = $2, terms_version = $3, token_hash = $4, accepted_at = now(),
               expires_at = clock_timestamp() + $5::integer * interval '1 second'
           WHERE proof_hash = $1`,
          [previousProofHash, passwordHash, termsVersion, tokenHash(token), registrationLifetimeSeconds],
        );
        return previousProof;
      }
      await client.query(
        'DELETE FROM identity.pending_registrations WHERE expires_at <= now() OR proof_hash = $1',
        [previousProofHash],
      );
      const { rowCount } = await client.query(
        `INSERT INTO identity.pending_registrations
          (email_normalized, password_hash, terms_version, proof_hash, token_hash, expires_at)
         SELECT $1, $2, $3, $4, $5, clock_timestamp() + $6::integer * interval '1 second'
         WHERE NOT EXISTS (SELECT FROM identity.users WHERE email_normalized = $1)`,
        [email, passwordHash, termsVersion, tokenHash(proof), tokenHash(token), registrationLifetimeSeconds],
      );
      return rowCount === 1 ? proof : undefined;
    });

    if (sentProof) {
      await this.sendMail(mailer, { kind: 'verify-email', email, token });
    }
    return sentProof ?? proof;
  }

  async resendVerification(email: string, proof: string | undefined): Promise<void> {
    const mailer = this.mailer;
    if (!proof) {
      return;
    }
    const token = randomToken();
    const proofHash = tokenHash(proof);

    const renewed = await this.database.transaction(async (client) => {
      if (!await this.lockPendingRegistration(client, email, proofHash)) {
        return false;
      }
      await client.query(
        `UPDATE identity.pending_registrations
         SET token_hash = $1, expires_at = clock_timestamp() + $3::integer * interval '1 second'
         WHERE proof_hash = $2`,
        [tokenHash(token), proofHash, registrationLifetimeSeconds],
      );
      return true;
    });

    if (renewed) {
      await this.sendMail(mailer, { kind: 'verify-email', email, token });
    }
  }

  async verifyEmail(token: string, proof: string | undefined) {
    if (!proof) {
      throw new BffProblem('INVALID_AUTH_TOKEN');
    }

    const session = await this.database.transaction(async (client) => {
      const { rows: [registration] } = await client.query<RegistrationRow>(
        `DELETE FROM identity.pending_registrations
         WHERE token_hash = $1 AND proof_hash = $2 AND expires_at > clock_timestamp()
         RETURNING email_normalized, password_hash, terms_version, accepted_at`,
        [tokenHash(token), tokenHash(proof)],
      );
      if (!registration) {
        throw new BffProblem('INVALID_AUTH_TOKEN');
      }

      const { rows: [assigned] } = await client.query<{ id: string }>(
        `SELECT a.id FROM identity.avatar_assets a
         JOIN identity.avatar_collections c ON c.id = a.collection_id
         WHERE a.active AND c.status = 'active'
         ORDER BY random() LIMIT 1 FOR SHARE OF a, c`,
      );
      if (!assigned) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }

      const { rows: [account] } = await client.query<{ id: string }>(
        `INSERT INTO identity.users
           (email_normalized, password_hash, email_verified_at, display_name, avatar_asset_id)
         VALUES ($1, $2, now(), 'Путешественник', $3)
         ON CONFLICT (email_normalized) DO NOTHING
         RETURNING id`,
        [registration.email_normalized, registration.password_hash, assigned.id],
      );
      if (!account) {
        return;
      }
      await client.query(
        `INSERT INTO identity.user_consents (user_id, document_code, document_version, accepted_at)
         VALUES ($1, 'terms', $2, $3)`,
        [account.id, registration.terms_version, registration.accepted_at],
      );
      return this.issueApplicationSession(client, account.id);
    });
    if (!session) {
      throw new BffProblem('INVALID_AUTH_TOKEN');
    }
    return session;
  }

  async login(email: string, password: string) {
    const account = await this.database.transaction(async (client) => {
      const { rows: [row] } = await client.query<LoginRow>(
        `SELECT id, password_hash FROM identity.users
         WHERE email_normalized = $1 AND status = 'active' AND email_verified_at IS NOT NULL
           AND password_hash IS NOT NULL`,
        [email],
      );
      return row;
    });
    if (!await matchesPassword(password, account?.password_hash) || !account) {
      throw new BffProblem('INVALID_CREDENTIALS');
    }

    const token = randomToken();
    return this.database.transaction(async (client) => {
      await lockAccount(client, account.id);
      const { rowCount } = await client.query(
        `INSERT INTO identity.sessions (user_id, refresh_token_hash, expires_at)
         SELECT id, $3, now() + $4::integer * interval '1 second'
         FROM identity.users
         WHERE id = $1 AND password_hash = $2 AND status = 'active' AND email_verified_at IS NOT NULL`,
        [account.id, account.password_hash, tokenHash(token), sessionLifetimeSeconds],
      );
      if (!rowCount) {
        throw new BffProblem('INVALID_CREDENTIALS');
      }
      const session = await loadSession(client, token);
      return {
        token,
        expiresAt: session.expires_at,
        profile: privateProfile(session, token),
        owner: await ownerAccess(client, session.id),
      };
    });
  }

  async canModeratePois(userId: string): Promise<boolean> {
    return this.database.transaction(async (client) => {
      const { rowCount } = await client.query(
        `SELECT 1 FROM identity.user_roles r
         JOIN identity.users u ON u.id = r.user_id
         WHERE r.user_id = $1 AND r.role_code IN ('admin', 'poi_moderator')
           AND u.status = 'active' AND u.email_verified_at IS NOT NULL LIMIT 1`,
        [userId],
      );
      return rowCount === 1;
    });
  }

  async issueApplicationSession(client: PoolClient, id: string) {
    await lockAccount(client, id);
    const token = randomToken();
    const { rows: [session] } = await client.query<{ expires_at: Date }>(
      `INSERT INTO identity.sessions (user_id, refresh_token_hash, expires_at)
       SELECT u.id, $2, now() + $3::integer * interval '1 second'
       FROM identity.users u
       WHERE u.id = $1 AND ${activeProfile}
         AND NOT EXISTS (SELECT 1 FROM identity.user_roles r WHERE r.user_id = u.id AND r.role_code IN ('admin', 'super_admin'))
       RETURNING expires_at`,
      [id, tokenHash(token), sessionLifetimeSeconds],
    );
    if (!session) {
      throw new BffProblem('INVALID_CREDENTIALS');
    }
    return { token, expiresAt: session.expires_at };
  }

  async authenticate(token: string): Promise<string> {
    return this.database.transaction(async client => (await loadSession(client, token)).id);
  }

  async isActiveVerifiedAccount(userId: string): Promise<boolean> {
    return this.database.transaction(async (client) => {
      const { rowCount } = await client.query(
        `SELECT 1 FROM identity.users
         WHERE id = $1 AND status = 'active' AND email_verified_at IS NOT NULL`, [userId],
      );
      return rowCount === 1;
    });
  }

  async applicationEmailAddress(userId: string): Promise<string | null> {
    return this.database.transaction(async (client) => {
      const { rows: [user] } = await client.query<{ email_normalized: string | null }>(
        `SELECT email_normalized FROM identity.users
         WHERE id = $1 AND status = 'active' AND email_verified_at IS NOT NULL`, [userId],
      );
      return user?.email_normalized ?? null;
    });
  }

  async authenticatePushSession(token: string): Promise<{ userId: string; sessionId: string }> {
    return this.database.transaction(async (client) => {
      const session = await loadSession(client, token);
      return { userId: session.id, sessionId: session.session_id };
    });
  }

  async isPushSessionActive(userId: string, sessionId: string): Promise<boolean> {
    return this.database.transaction(async (client) => {
      const { rowCount } = await client.query(
        `SELECT 1 FROM identity.sessions s JOIN identity.users u ON u.id = s.user_id
         WHERE s.id = $1 AND s.user_id = $2 AND ${activeSession}`,
        [sessionId, userId],
      );
      return rowCount === 1;
    });
  }

  requireOwner(token: string): Promise<string> {
    return this.database.transaction(async (client) => {
      const { rows: [session] } = await client.query<{ id: string; allowed: boolean }>(
        `SELECT u.id, (${ownerProfile}) AS allowed
         FROM identity.sessions s JOIN identity.users u ON u.id = s.user_id WHERE ${validSession}`,
        [tokenHash(token)],
      );
      if (!session) {
        throw new BffProblem('SESSION_REQUIRED');
      }
      if (!session.allowed) {
        throw new BffProblem('NOT_FOUND');
      }
      return session.id;
    });
  }

  async listAdminUsers(token: string, query: unknown) {
    const input = adminUsersInput(query);
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<AdminUserAccessRow>(
        `WITH viewer AS (
           SELECT ${ownerProfile} AS allowed
           FROM identity.sessions s JOIN identity.users u ON u.id = s.user_id
           WHERE ${validSession}
         )
         SELECT access.allowed, page.*
         FROM (SELECT (SELECT allowed FROM viewer) AS allowed) access
         LEFT JOIN LATERAL (
           SELECT id, display_name, email, created_at, status FROM (
             SELECT u.id, u.display_name, u.email_normalized AS email, u.created_at,
                    CASE WHEN u.status = 'blocked' THEN 'blocked'
                         WHEN ${activeProfile} THEN 'active'
                         ELSE 'unverified' END AS status
             FROM identity.users u
             WHERE access.allowed IS TRUE AND $2::boolean AND u.status <> 'deleted' AND ($3::text IS NULL
               OR strpos(lower(u.display_name), lower($3)) > 0
               OR strpos(lower(u.email_normalized), lower($3)) > 0)
           ) matching
           WHERE $4::text IS NULL OR status = $4
           ORDER BY created_at DESC, id DESC
           LIMIT $5 OFFSET $6
         ) page ON TRUE
         ORDER BY page.created_at DESC, page.id DESC`,
        [
          tokenHash(token),
          input !== null,
          input?.search ?? null,
          input?.status ?? null,
          adminUsersPageSize + 1,
          ((input?.page ?? 1) - 1) * adminUsersPageSize,
        ],
      );
      const [first] = rows;
      if (!first || first.allowed === null) {
        throw new BffProblem('SESSION_REQUIRED');
      }
      if (!first.allowed) {
        throw new BffProblem('NOT_FOUND');
      }
      if (!input) {
        throw new BffProblem('INVALID_REQUEST');
      }
      const items = rows.slice(0, adminUsersPageSize).flatMap(row => row.id === null
        ? []
        : [{
            id: row.id,
            display_name: row.display_name,
            email: row.email,
            created_at: row.created_at,
            status: row.status,
          }]);
      return { items, has_more: rows.length > adminUsersPageSize };
    });
  }

  async optionalViewer(token: string | undefined): Promise<string | null> {
    if (!token) {
      return null;
    }
    try {
      return await this.authenticate(token);
    }
    catch (error) {
      if (error instanceof BffProblem && error.code === 'SESSION_REQUIRED') {
        return null;
      }
      throw error;
    }
  }

  async getMe(token: string) {
    return this.database.transaction(async client => privateProfile(await loadSession(client, token), token));
  }

  private async mutateSession<T>(token: string, execute: (client: PoolClient, session: SessionRow) => Promise<T>): Promise<T> {
    return this.database.transaction(async (client) => {
      const previous = await loadSession(client, token);
      await lockAccount(client, previous.id);
      const session = await loadSession(client, token);
      return execute(client, session);
    });
  }

  async refresh(token: string) {
    const next = randomToken();
    return this.mutateSession(token, async (client, session) => {
      await client.query(
        'UPDATE identity.sessions SET refresh_token_hash = $1 WHERE id = $2',
        [tokenHash(next), session.session_id],
      );
      this.database.afterCommit(client, () => this.sessionChanged.emit('changed', session.id));
      return {
        token: next,
        expiresAt: session.expires_at,
        profile: privateProfile(session, next),
        owner: await ownerAccess(client, session.id),
      };
    });
  }

  async logout(token: string): Promise<void> {
    await this.mutateSession(token, async (client, session) => {
      await client.query('UPDATE identity.sessions SET revoked_at = now() WHERE id = $1', [session.session_id]);
      this.database.afterCommit(client, () => this.sessionChanged.emit('changed', session.id));
    });
  }

  async patchProfile(token: string, patch: ProfilePatch) {
    const selection = patch.avatar;
    let image: Buffer | undefined;
    if (selection && 'data_base64' in selection) {
      await this.authenticate(token);
      image = await avatarWebp(selection);
    }
    return this.mutateSession(token, async (client, session) => {
      let customId: string | null = null;
      let systemId: string | null = null;
      let changeAvatar = !!selection;
      if (selection && 'remove_custom_id' in selection) {
        changeAvatar = session.custom_avatar_id === selection.remove_custom_id;
        if (changeAvatar) {
          await client.query('DELETE FROM identity.custom_avatars WHERE user_id = $1 AND id = $2', [session.id, selection.remove_custom_id]);
          const { rows: [fallback] } = await client.query<{ id: string }>(
            `SELECT a.id FROM identity.avatar_assets a JOIN identity.avatar_collections c ON c.id = a.collection_id
             WHERE a.active AND c.status = 'active' ORDER BY a.object_key, a.id LIMIT 1 FOR SHARE OF a, c`,
          );
          systemId = fallback?.id ?? null;
        }
      }
      else if (selection && 'avatar_id' in selection) {
        systemId = selection.avatar_id;
        const { rowCount } = await client.query(
          `SELECT a.id FROM identity.avatar_assets a JOIN identity.avatar_collections c ON c.id = a.collection_id
           WHERE a.id = $1 AND a.active AND c.status = 'active' FOR SHARE OF a, c`, [systemId],
        );
        if (!rowCount) {
          throw new BffProblem('AVATAR_UNAVAILABLE');
        }
        await client.query('DELETE FROM identity.custom_avatars WHERE user_id = $1', [session.id]);
      }
      else if (image) {
        const { rows: [stored] } = await client.query<{ id: string }>(
          `INSERT INTO identity.custom_avatars AS current (user_id, image_webp) VALUES ($1, $2)
           ON CONFLICT (user_id) DO UPDATE SET image_webp = EXCLUDED.image_webp,
               id = CASE WHEN current.image_webp = EXCLUDED.image_webp THEN current.id ELSE EXCLUDED.id END
           RETURNING id`, [session.id, image],
        );
        customId = stored!.id;
      }
      await client.query(
        `UPDATE identity.users SET display_name = COALESCE($2, display_name),
             bio = CASE WHEN $3::boolean THEN $4 ELSE bio END,
             avatar_asset_id = CASE WHEN $5::boolean THEN $6::uuid ELSE avatar_asset_id END,
             custom_avatar_object_key = CASE WHEN $5::boolean THEN $7 ELSE custom_avatar_object_key END,
             updated_at = clock_timestamp()
         WHERE id = $1`,
        [session.id, patch.displayName ?? null, patch.bio !== undefined, patch.bio ?? null, changeAvatar, systemId, customId],
      );
      return privateProfile(await loadSession(client, token), token);
    });
  }

  chooseAvatar(token: string, avatarId: string) {
    return this.patchProfile(token, { avatar: { avatar_id: avatarId } });
  }

  async setInitialPublicBio(userId: string, bio: string, versionStartedAt: Date): Promise<void> {
    await this.database.transaction(client => client.query(
      `WITH seeded AS (
         UPDATE identity.users u SET bio = $2, updated_at = clock_timestamp()
         WHERE u.id = $1 AND u.status = 'active' AND u.bio IS NULL AND u.updated_at <= $3
           AND NOT EXISTS (SELECT FROM identity.user_preferences p WHERE p.user_id = u.id AND p.privacy_settings ? 'bio')
         RETURNING u.id
       )
       INSERT INTO identity.user_preferences AS p (user_id, privacy_settings)
       SELECT id, '{"bio":"public"}'::jsonb FROM seeded
       ON CONFLICT (user_id) DO UPDATE SET privacy_settings = p.privacy_settings || EXCLUDED.privacy_settings
         WHERE NOT (p.privacy_settings ? 'bio')`,
      [userId, bio, versionStartedAt],
    ));
  }

  async avatarImage(userId: string, avatarId: string) {
    return this.database.transaction(async (client) => {
      const { rows: [avatar] } = await client.query<{ image_webp: Buffer }>(
        `SELECT a.image_webp FROM identity.custom_avatars a
         JOIN identity.users u ON u.id = a.user_id AND u.custom_avatar_object_key = a.id::text
         WHERE u.id = $1 AND a.id = $2 AND ${activeProfile}`,
        [userId, avatarId],
      );
      if (!avatar) {
        throw new BffProblem('NOT_FOUND');
      }
      return avatar.image_webp;
    });
  }

  async replaceInitialAvatars(initialAvatarId: string, assignments: { userId: string; avatarId: string }[]): Promise<void> {
    await this.database.transaction(async (client) => {
      const ids = [...new Set(assignments.map(item => item.avatarId))];
      const { rowCount } = await client.query(
        `SELECT a.id FROM identity.avatar_assets a JOIN identity.avatar_collections c ON c.id = a.collection_id
         WHERE a.id = ANY($1::uuid[]) AND a.active AND c.status = 'active' FOR SHARE OF a, c`,
        [ids],
      );
      if (rowCount !== ids.length) {
        throw new BffProblem('AVATAR_UNAVAILABLE');
      }
      await client.query(
        `UPDATE identity.users u SET avatar_asset_id = target.avatar, updated_at = clock_timestamp()
         FROM unnest($2::uuid[], $3::uuid[]) AS target(account, avatar)
         WHERE u.id = target.account AND u.avatar_asset_id = $1 AND u.custom_avatar_object_key IS NULL
           AND u.status = 'active' AND u.updated_at = u.created_at`,
        [initialAvatarId, assignments.map(item => item.userId), assignments.map(item => item.avatarId)],
      );
    });
  }

  async avatarAssets() {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<AvatarRow>(
        `SELECT a.id, a.object_key FROM identity.avatar_assets a
         JOIN identity.avatar_collections c ON c.id = a.collection_id
         WHERE a.active AND c.status = 'active'
         ORDER BY a.object_key, a.id`,
      );
      return { items: rows.map(avatar).filter(asset => asset !== null) };
    });
  }

  private async visibleProfiles(ids: string[], audience: 'public' | 'friends' | 'owner') {
    if (!ids.length) {
      return [];
    }
    return this.database.transaction(async (client) => {
      const allowed = audience === 'friends' ? ['public', 'friends'] : ['public'];
      const { rows } = await client.query<ProfileRow & { trips: boolean; achievements: boolean; achievement_audience: string }>(
        `SELECT u.id, u.display_name,
                CASE WHEN $3::boolean OR p.privacy_settings->>'bio' = ANY($2::text[]) THEN u.bio END AS bio,
                $3 OR COALESCE(p.privacy_settings->>'trips', 'public') = ANY($2) AS trips,
                $3 OR COALESCE(p.privacy_settings->>'achievements', 'public') = ANY($2) AS achievements,
                COALESCE(p.privacy_settings->>'achievements', 'public') AS achievement_audience,
                a.id AS avatar_id, a.object_key, custom.id AS custom_avatar_id
         FROM identity.users u
         LEFT JOIN identity.avatar_assets a ON a.id = u.avatar_asset_id
         LEFT JOIN identity.custom_avatars custom ON custom.user_id = u.id AND custom.id::text = u.custom_avatar_object_key
         LEFT JOIN identity.user_preferences p ON p.user_id = u.id
         WHERE u.id = ANY($1::uuid[]) AND ${activeProfile}`,
        [ids, allowed, audience === 'owner'],
      );
      return rows.map(row => ({
        profile: profile(row),
        trips: row.trips,
        achievements: row.achievements,
        achievementAudience: row.achievement_audience,
      }));
    });
  }

  async getVisitingProfile(id: string, audience: 'public' | 'friends' | 'owner') {
    const [user] = await this.visibleProfiles([id], audience);
    if (!user) {
      throw new BffProblem('NOT_FOUND');
    }
    return { profile: user.profile, trips: user.trips, achievements: user.achievements };
  }

  async getPublicProfile(id: string) {
    return (await this.getVisitingProfile(id, 'public')).profile;
  }

  async publicOrganizers(ids: string[]): Promise<Map<string, PublicOrganizer>> {
    const users = await this.visibleProfiles(ids, 'public');
    return new Map(users.map(({ profile: { id, display_name, avatar } }) => [id, { id, display_name, avatar }]));
  }

  async achievementProfiles(ids: string[]) {
    const users = await this.visibleProfiles(ids, 'public');
    return new Map(users.map(({ profile: { id, display_name, avatar }, achievementAudience }) => {
      const audience = achievementAudience === 'public' ? 'world' : achievementAudience === 'friends' ? 'friends' : 'private';
      return [id, { organizer: { id, display_name, avatar }, audience }] as const;
    }));
  }

  async matchingTravelerIds(viewerId: string, q: string, owners: string[]) {
    if (!owners.length) {
      return [];
    }
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `SELECT u.id FROM identity.users u WHERE ${matchingTravelers}`,
        [viewerId, q, owners],
      );
      return rows.map(({ id }) => id);
    });
  }

  async findTravelers(viewerId: string, q: string, owners: string[] | null, cursor: string | undefined, limit: number, ranks?: ReadonlyMap<string, number>) {
    const positions = ranks?.size
      ? 'WITH positions AS (SELECT * FROM unnest($6::uuid[], $7::integer[]) AS rank(user_id, priority))'
      : '';
    const join = positions ? 'LEFT JOIN positions ON positions.user_id = u.id' : '';
    const columns = positions ? ['COALESCE(positions.priority, 0)', 'u.created_at', 'u.id'] : ['u.created_at', 'u.id'];
    const order = columns.join(', ');
    const parameters: (string | string[] | number | number[] | null)[] = [viewerId, q, owners, cursor ?? null, limit];
    if (ranks?.size) {
      parameters.push([...ranks.keys()], [...ranks.values()].map(rank => ranks.size - rank + 1));
    }
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<ProfileRow>(
        `${positions}
         SELECT u.id, u.display_name, NULL::text AS bio, a.id AS avatar_id, a.object_key, custom.id AS custom_avatar_id
         FROM identity.users u
         LEFT JOIN identity.avatar_assets a ON a.id = u.avatar_asset_id
         LEFT JOIN identity.custom_avatars custom ON custom.user_id = u.id AND custom.id::text = u.custom_avatar_object_key
         ${join}
         WHERE ${matchingTravelers}
           AND ($4::uuid IS NULL OR (${order}) < (SELECT ${order} FROM identity.users u ${join} WHERE u.id = $4))
         ORDER BY ${columns.map(column => column + ' DESC').join(', ')} LIMIT $5`,
        parameters,
      );
      return rows.map((row) => {
        const { id, display_name, avatar } = profile(row);
        return { id, display_name, avatar };
      });
    });
  }

  async markSessionActive(token: string) {
    await this.database.transaction(async (client) => {
      await client.query(
        `UPDATE identity.sessions s SET last_active_at = statement_timestamp()
         FROM identity.users u WHERE u.id = s.user_id AND ${validSession}
           AND (s.last_active_at IS NULL OR s.last_active_at < statement_timestamp() - interval '1 minute')`,
        [tokenHash(token)],
      );
    });
  }

  async activeTravelers(ids: string[]) {
    if (!ids.length) {
      return new Set<string>();
    }
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ user_id: string }>(
        `SELECT DISTINCT user_id FROM identity.sessions
         WHERE user_id = ANY($1::uuid[]) AND revoked_at IS NULL AND expires_at > statement_timestamp()
           AND last_active_at > statement_timestamp() - interval '3 minutes'`,
        [ids],
      );
      return new Set(rows.map(row => row.user_id));
    });
  }

  async requestPasswordReset(email: string): Promise<void> {
    const mailer = this.mailer;
    const token = randomToken();

    const sentTo = await this.database.transaction(async (client) => {
      const { rows: [row] } = await client.query<{ email_normalized: string }>(
        `INSERT INTO identity.auth_challenges (user_id, purpose, token_hash, target_email_normalized, expires_at)
         SELECT id, 'reset_password', $2, email_normalized, now() + $3::integer * interval '1 second'
         FROM identity.users
         WHERE email_normalized = $1 AND status = 'active' AND email_verified_at IS NOT NULL
           AND password_hash IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM identity.user_roles r WHERE r.user_id = users.id AND r.role_code = 'super_admin')
         FOR UPDATE OF users
         RETURNING target_email_normalized AS email_normalized`,
        [email, tokenHash(token), passwordResetLifetimeSeconds],
      );
      return row?.email_normalized;
    });

    if (sentTo) {
      await this.sendMail(mailer, { kind: 'reset-password', email: sentTo, token });
    }
  }

  async resetPassword(token: string, password: string): Promise<void> {
    const hash = tokenHash(token);
    const passwordHash = await hashPassword(password);

    await this.database.transaction(async (client) => {
      const { rows: [initial] } = await client.query<{ user_id: string }>(
        `SELECT user_id FROM identity.auth_challenges
         WHERE token_hash = $1 AND purpose = 'reset_password' AND consumed_at IS NULL
           AND expires_at > clock_timestamp()`,
        [hash],
      );
      if (!initial) {
        throw new BffProblem('INVALID_AUTH_TOKEN');
      }
      await lockAccount(client, initial.user_id);

      const { rowCount } = await client.query(
        `UPDATE identity.users u SET password_hash = $1, updated_at = clock_timestamp()
         FROM identity.auth_challenges c
         WHERE c.user_id = u.id AND c.user_id = $2 AND c.token_hash = $3
           AND c.purpose = 'reset_password' AND c.consumed_at IS NULL
           AND c.expires_at > clock_timestamp() AND c.target_email_normalized = u.email_normalized
           AND u.status = 'active' AND u.email_verified_at IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM identity.user_roles r WHERE r.user_id = u.id AND r.role_code = 'super_admin')`,
        [passwordHash, initial.user_id, hash],
      );
      if (!rowCount) {
        throw new BffProblem('INVALID_AUTH_TOKEN');
      }
      await client.query(
        'DELETE FROM identity.auth_challenges WHERE user_id = $1 AND purpose = $2',
        [initial.user_id, 'reset_password'],
      );
      await client.query(
        'UPDATE identity.sessions SET revoked_at = clock_timestamp() WHERE user_id = $1 AND revoked_at IS NULL',
        [initial.user_id],
      );
      this.database.afterCommit(client, () => this.sessionChanged.emit('changed', initial.user_id));
    });
  }
}
