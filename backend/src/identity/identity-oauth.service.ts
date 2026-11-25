import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import {
  randomToken,
  tokenHash,
} from './identity-crypto.js';
import { IdentityDatabase } from './identity-database.js';
import {
  isOAuthChoice,
  oauthReturnPath,
} from './identity-oauth-launch.js';
import {
  oauthAuthorizationUrl,
  oauthExchangeIdentity,
} from './identity-oauth-providers.js';
import { IDENTITY_SETTINGS } from './identity.config.js';
import type { IdentitySettings } from './identity.config.js';
import { IdentityService } from './identity.service.js';

export const oauthLifetimeSeconds = 600;
export const oauthFlowCookie = 'tropio_oauth';
export const oauthRegistrationCookie = 'tropio_oauth_registration';

type OAuthIdentity = { issuer: 'yandex' | 'vk'; subject: string };
type Registration = OAuthIdentity & { return_path: string };
type FlowResult = { returnTo: string; token: string; expiresAt: Date } | { registrationProof: string } | { retry: string };

function queryValue(query: unknown, key: string): string | undefined {
  if (query && typeof query === 'object') {
    const data = (query as Record<string, unknown>)[key];
    if (typeof data === 'string' && data.length > 0 && data.length <= 4096 && !/[\s\p{Cc}]/u.test(data)) {
      return data;
    }
  }
}

async function linkedUser(client: PoolClient, { issuer, subject }: OAuthIdentity): Promise<string | undefined> {
  const { rows: [existing] } = await client.query<{ user_id: string }>(
    'SELECT user_id FROM identity.auth_identities WHERE provider = $1 AND provider_subject = $2',
    [issuer, subject],
  );
  return existing?.user_id;
}

@Injectable()
export class IdentityOAuthService {
  constructor(
    @Inject(IdentityDatabase) private readonly database: IdentityDatabase,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  private get launch() {
    if (!this.settings.oauth) {
      throw new BffProblem('NOT_FOUND');
    }
    return this.settings.oauth;
  }

  async start(choice: string, query: unknown, source: string) {
    const { choices, providers } = this.launch;
    if (!isOAuthChoice(choice) || !choices.includes(choice)) {
      throw new BffProblem('NOT_FOUND');
    }
    await this.identity.limit('oauth-start', source);
    const proof = randomToken();
    const state = randomToken();
    const verifier = randomToken();
    const returnTo = oauthReturnPath(queryValue(query, 'returnTo'));
    const fromRegister = queryValue(query, 'mode') === 'register';
    const url = oauthAuthorizationUrl(choice, providers, this.settings.browserOrigin, { state, verifier });
    await this.database.transaction(async (client) => {
      await client.query('DELETE FROM identity.oauth_flows WHERE expires_at <= clock_timestamp()');
      await client.query('DELETE FROM identity.oauth_registrations WHERE expires_at <= clock_timestamp()');
      await client.query(
        `INSERT INTO identity.oauth_flows (proof_hash, state_hash, choice, verifier, return_path, from_register, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, now() + $7::integer * interval '1 second')`,
        [tokenHash(proof), tokenHash(state), choice, verifier, returnTo, fromRegister, oauthLifetimeSeconds],
      );
    });
    return { url, proof };
  }

  async callback(choice: string, query: unknown, browserProof: string | undefined, source: string): Promise<FlowResult> {
    const { choices, providers, termsVersion } = this.launch;
    if (!isOAuthChoice(choice) || !choices.includes(choice)) {
      throw new BffProblem('NOT_FOUND');
    }
    const state = queryValue(query, 'state');
    const code = queryValue(query, 'code');
    if (!browserProof || !state || !/^[\w-]{43}$/.test(state)) {
      throw new BffProblem('INVALID_AUTH_TOKEN');
    }
    await this.identity.limit('oauth-callback', source);
    const flow = await this.database.transaction(async (client) => {
      const { rows: [flow] } = await client.query<{ verifier: string; return_path: string; from_register: boolean }>(
        `DELETE FROM identity.oauth_flows
         WHERE proof_hash = $1 AND state_hash = $2 AND choice = $3 AND expires_at > clock_timestamp()
         RETURNING verifier, return_path, from_register`,
        [tokenHash(browserProof), tokenHash(state), choice],
      );
      return flow;
    });
    if (!flow) {
      throw new BffProblem('INVALID_AUTH_TOKEN');
    }

    const retry = `${flow.from_register ? '/register' : '/login'}?${new URLSearchParams({ oauth: 'failed', returnTo: flow.return_path })}`;
    if (!code || queryValue(query, 'error')) {
      return { retry };
    }

    const account = await oauthExchangeIdentity(choice, providers, this.settings.browserOrigin, {
      code,
      state,
      verifier: flow.verifier,
      deviceId: queryValue(query, 'device_id'),
    }, this.settings.oauthFetch).catch(() => undefined);
    if (!account) {
      return { retry };
    }
    return this.database.transaction(async (client) => {
      const existing = await linkedUser(client, account);
      if (existing) {
        return { returnTo: flow.return_path, ...await this.identity.issueOAuthSession(client, existing) };
      }
      const registrationProof = randomToken();
      await client.query(
        `INSERT INTO identity.oauth_registrations (proof_hash, issuer, subject, return_path, terms_version, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + $6::integer * interval '1 second')`,
        [tokenHash(registrationProof), account.issuer, account.subject, flow.return_path, termsVersion, oauthLifetimeSeconds],
      );
      return { registrationProof };
    });
  }

  async registration(proof: string | undefined) {
    const documents = this.registrationDocuments();
    if (!proof) {
      throw new BffProblem('INVALID_AUTH_TOKEN');
    }
    const exists = await this.database.transaction(async (client) => {
      const { rowCount } = await client.query(
        `SELECT 1 FROM identity.oauth_registrations WHERE proof_hash = $1 AND terms_version = $2
         AND expires_at > clock_timestamp()`,
        [tokenHash(proof), documents.terms_version],
      );
      return rowCount === 1;
    });
    if (!exists) {
      throw new BffProblem('INVALID_AUTH_TOKEN');
    }
    return documents;
  }

  registrationDocuments() {
    const { termsVersion, termsUrl, privacyUrl } = this.launch;
    return { terms_version: termsVersion, terms_url: termsUrl, privacy_url: privacyUrl };
  }

  async complete(proof: string | undefined, body: unknown, source: string) {
    const { termsVersion } = this.launch;
    if (!body || typeof body !== 'object' || !('accepted_terms' in body) || body.accepted_terms !== true
      || !('terms_version' in body) || body.terms_version !== termsVersion) {
      throw new BffProblem('INVALID_REQUEST');
    }
    if (!proof) {
      throw new BffProblem('INVALID_AUTH_TOKEN');
    }
    await this.identity.limit('oauth-registration', source);
    return this.database.transaction(async (client) => {
      const { rows: [registration] } = await client.query<Registration>(
        `DELETE FROM identity.oauth_registrations
         WHERE proof_hash = $1 AND terms_version = $2 AND expires_at > clock_timestamp()
         RETURNING issuer, subject, return_path`,
        [tokenHash(proof), termsVersion],
      );
      if (!registration) {
        throw new BffProblem('INVALID_AUTH_TOKEN');
      }
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`oauth:${registration.issuer}:${registration.subject}`]);
      let accountId = await linkedUser(client, registration);
      if (!accountId) {
        const { rows: [account] } = await client.query<{ id: string }>(
          `INSERT INTO identity.users (display_name) VALUES ('Путешественник') RETURNING id`,
        );
        if (!account) {
          throw new BffProblem('DEPENDENCY_UNAVAILABLE');
        }
        accountId = account.id;
        await client.query(
          `INSERT INTO identity.auth_identities (user_id, provider, provider_subject) VALUES ($1, $2, $3)`,
          [accountId, registration.issuer, registration.subject],
        );
        await client.query(
          `INSERT INTO identity.user_consents (user_id, document_code, document_version) VALUES ($1, 'terms', $2)`,
          [accountId, termsVersion],
        );
      }
      const session = await this.identity.issueOAuthSession(client, accountId);
      return { ...session, returnTo: registration.return_path };
    });
  }
}
