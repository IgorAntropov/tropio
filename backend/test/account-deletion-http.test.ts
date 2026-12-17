import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { AccountDeletionFlow } from '../src/account-deletion/account-deletion-flow.js';
import { PoiAuthorWithdrawals } from '../src/geo/pois/poi-author-withdrawals.js';
import { IdentityAccountDeletion } from '../src/identity/identity-account-deletion.js';
import {
  csrfToken,
  randomToken,
  tokenHash,
} from '../src/identity/identity-crypto.js';
import {
  actor,
  approve,
  categoryId,
  createPoi,
  geoPool,
  identityPool,
  json,
  moderator,
  problem,
  send,
  server,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
} from './geo-http-fixture.js';

const previewPath = '/me/deletion-preview';
const deletionPath = '/me/deletion';
const statusPath = '/account-deletion/status';
const currentPassword = 'geo-pilot-verification-password';
const composeSqlPath = '../migrations/compose-sql.mjs';

type Preview = {
  operation_id: string;
  published_place_count: number;
  expires_at: string;
  status_token: string;
};

type Receipt = {
  operation_id: string;
  state: 'awaiting_confirmation' | 'processing' | 'confirmation_required' | 'completed';
};

function preview(as: Actor) {
  return send('POST', previewPath, as, {}, { key: false }).then(response => json<Preview>(response, 200));
}

function confirm(as: Actor, operationId: string, key: string, password = currentPassword) {
  return send('POST', deletionPath, as, { operation_id: operationId, password }, { key });
}

function receipt(item: Pick<Preview, 'operation_id' | 'status_token'>, as?: Actor) {
  return send('POST', statusPath, as, { operation_id: item.operation_id, status_token: item.status_token }, { key: false });
}

async function loginAgain(as: Actor): Promise<Actor> {
  const { rows: [user] } = await identityPool.query<{ email_normalized: string }>(
    'SELECT email_normalized FROM identity.users WHERE id = $1', [as.id],
  );
  const response = await send('POST', '/auth/login', undefined, { email: user!.email_normalized, password: currentPassword });
  const profile = await json<{ id: string; csrf_token: string }>(response, 200);
  const cookie = response.headers.getSetCookie().find(value => value.startsWith('tropio_session='))?.split(';')[0];
  if (!cookie) {
    throw new Error('Second session did not set a cookie');
  }
  return { id: profile.id, cookie, csrf: profile.csrf_token };
}

it('AT-54 binds confirmation to its owner and session and exposes only the state to the receipt holder', async () => {
  const account = await actor();
  const secondSession = await loginAgain(account);
  await problem(await send('POST', previewPath, undefined, {}), 'POST', previewPath, 401, 'SESSION_REQUIRED');
  await problem(await send('POST', previewPath, account, {}, { csrf: 'foreign' }), 'POST', previewPath, 403, 'CSRF_REJECTED');

  const item = await preview(account);
  expect(item).toEqual({
    operation_id: expect.stringMatching(/^[\da-f-]{36}$/u),
    published_place_count: 0,
    expires_at: expect.any(String),
    status_token: expect.stringMatching(/^[\w-]{43}$/u),
  });
  const { rows: [timing] } = await identityPool.query<{ created_at: Date; expires_at: Date }>(
    'SELECT created_at, expires_at FROM identity.account_deletion_operations WHERE id = $1', [item.operation_id],
  );
  expect(timing?.expires_at.toISOString()).toBe(item.expires_at);
  expect(timing!.expires_at.getTime() - timing!.created_at.getTime()).toBe(15 * 60_000);

  const key = randomUUID();
  await problem(await confirm(visitor, item.operation_id, key), 'POST', deletionPath, 404, 'NOT_FOUND');
  await problem(await confirm(secondSession, item.operation_id, key), 'POST', deletionPath, 404, 'NOT_FOUND');
  await problem(await confirm(account, item.operation_id, key, 'incorrect-password'), 'POST', deletionPath, 401, 'INVALID_CREDENTIALS');

  const { operation_id, status_token } = item;
  await problem(await send('POST', statusPath, undefined, { operation_id, status_token }, { origin: 'https://other.example.test' }),
    'POST', statusPath, 403, 'CSRF_REJECTED');
  await problem(await receipt({ operation_id, status_token: randomToken() }), 'POST', statusPath, 404, 'NOT_FOUND');
  await problem(await receipt({ operation_id: randomUUID(), status_token }), 'POST', statusPath, 404, 'NOT_FOUND');
  const status = await receipt(item);
  expect(status.url).toBe(`${server.origin}/api/v1${statusPath}`);
  expect(status.headers.getSetCookie()).toEqual([]);
  expect(await json<Receipt>(status, 200)).toEqual({ operation_id, state: 'awaiting_confirmation' });
  expect((await send('GET', '/me', account)).status).toBe(200);
}, 25_000);

it('requires a new confirmation after the public revision changes with the same count', async () => {
  const account = await actor();
  const place = await createPoi(account, 'global');
  const approved = await approve(place);
  const item = await preview(account);
  expect(item.published_place_count).toBe(1);

  const path = `/pois/${place.poi_id}`;
  const updated = await json<{ poi_revision_id: string }>(await send('PATCH', path, account, {
    poi_revision_id: approved.poi_revision_id,
    description: 'Уточнённая информация о месте',
  }), 200);
  expect(updated.poi_revision_id).not.toBe(approved.poi_revision_id);

  const key = randomUUID();
  const response = await confirm(account, item.operation_id, key);
  if (response.status === 202) {
    expect(await json<Receipt>(response, 202)).toEqual({ operation_id: item.operation_id, state: 'processing' });
    await vi.waitFor(async () => {
      expect(await json<Receipt>(await receipt(item), 200)).toEqual({
        operation_id: item.operation_id,
        state: 'confirmation_required',
      });
    }, { timeout: 10_000 });
    await problem(await confirm(account, item.operation_id, key), 'POST', deletionPath, 409, 'ACCOUNT_DELETION_PREVIEW_STALE');
  }
  else {
    await problem(response, 'POST', deletionPath, 409, 'ACCOUNT_DELETION_PREVIEW_STALE');
    expect(await json<Receipt>(await receipt(item), 200)).toEqual({
      operation_id: item.operation_id,
      state: 'confirmation_required',
    });
  }

  expect((await send('GET', `${path}?scope=global`)).status).toBe(200);
  expect((await send('GET', '/me', account)).status).toBe(200);
  expect((await preview(account)).published_place_count).toBe(1);
}, 25_000);

it('expires an unused preview and its receipt after the server deadline', async () => {
  const account = await actor();
  const item = await preview(account);
  const { rows: [database] } = await identityPool.query<{ name: string }>('SELECT current_database() AS name');
  if (!database || !/^tropio_account_deletion_test_[\da-f]{16}$/u.test(database.name)
    || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u.test(item.operation_id)) {
    throw new Error('Expiry fixture requires the temporary deletion test database and a valid operation UUID');
  }
  const { composeSql } = await import(composeSqlPath) as {
    composeSql(sql: string, options: { database: string; transaction: boolean }): string;
  };
  composeSql(
    `UPDATE identity.account_deletion_operations
     SET created_at = created_at - interval '16 minutes', expires_at = expires_at - interval '16 minutes'
     WHERE id = '${item.operation_id}'`,
    { database: database.name, transaction: true },
  );
  await problem(await receipt(item), 'POST', statusPath, 404, 'NOT_FOUND');
  await problem(await confirm(account, item.operation_id, randomUUID()), 'POST', deletionPath, 409, 'ACCOUNT_DELETION_PREVIEW_STALE');
  const next = await preview(account);
  expect(next.operation_id).not.toBe(item.operation_id);
  expect((await send('GET', '/me', account)).status).toBe(200);
}, 25_000);

it('recovers after losing the Geo response, revokes all sessions and keeps the receipt readable', async () => {
  const account = await actor();
  const otherSession = await loginAgain(account);
  const place = await json<Poi>(await send('POST', '/pois', account, {
    name: 'Панорама соснового бора',
    category_id: categoryId,
    position: { lon: 74.4, lat: 54.2 },
    visibility: 'global',
  }), 201);
  await approve(place);
  const item = await preview(account);
  const card = `/pois/${place.poi_id}?scope=global`;
  const profile = `/users/${account.id}`;
  expect(item.published_place_count).toBe(1);
  expect((await send('GET', card)).status).toBe(200);
  expect((await send('GET', profile)).status).toBe(200);

  const withdrawals = server.app.get(PoiAuthorWithdrawals);
  const withdraw = withdrawals.withdrawAuthorPublications.bind(withdrawals);
  const failure = vi.spyOn(withdrawals, 'withdrawAuthorPublications').mockImplementation(async (...args) => {
    await withdraw(...args);
    throw new Error('Lost Geo withdrawal response');
  });
  const key = randomUUID();
  try {
    const response = await confirm(account, item.operation_id, key);
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(await json<Receipt>(response, 202)).toEqual({ operation_id: item.operation_id, state: 'processing' });
    await vi.waitFor(async () => {
      expect((await send('GET', card)).status).toBe(404);
    }, { timeout: 10_000 });
    expect((await send('GET', '/me', otherSession)).status).toBe(200);
    expect(await json<Receipt>(await receipt(item), 200)).toEqual({ operation_id: item.operation_id, state: 'processing' });
    expect(await json<Receipt>(await confirm(account, item.operation_id, key), 202)).toEqual({
      operation_id: item.operation_id,
      state: 'processing',
    });
  }
  finally {
    failure.mockRestore();
  }

  const identity = server.app.get(IdentityAccountDeletion);
  const flow = server.app.get(AccountDeletionFlow);
  const ack = vi.spyOn(identity, 'ackWithdrawalEvent').mockRejectedValueOnce(new Error('Lost Geo acknowledgment'));
  async function persistedDelivery() {
    const { rows: [head] } = await geoPool.query<{ visibility: string; revision: string }>(
      `SELECT r.visibility, r.id AS revision
       FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id) WHERE p.id = $1`, [place.poi_id],
    );
    const { rows } = await identityPool.query(
      `SELECT event_id, event_type, event_version, aggregate_version, author_user_id, acknowledged_at IS NOT NULL AS delivered
       FROM identity.account_deletion_outbox WHERE operation_id = $1`, [item.operation_id],
    );
    return { head, events: rows };
  }
  try {
    await identityPool.query(
      `UPDATE identity.account_deletion_operations SET lease_until = clock_timestamp()
       WHERE id = $1 AND state = 'processing' AND lease_id IS NOT NULL`, [item.operation_id],
    );
    const initial = await vi.waitFor(async () => {
      expect(ack).toHaveBeenCalledTimes(1);
      const state = await persistedDelivery();
      expect(state.head?.visibility).toBe('private');
      expect(state.events).toEqual([{
        event_id: expect.any(String),
        event_type: 'identity.account.deleted',
        event_version: 1,
        aggregate_version: 1,
        author_user_id: account.id,
        delivered: false,
      }]);
      return state;
    }, { timeout: 15_000 });
    const completed = await receipt(item, visitor);
    expect(completed.headers.getSetCookie()).toEqual([]);
    expect(await json<Receipt>(completed, 200)).toEqual({ operation_id: item.operation_id, state: 'completed' });

    await identityPool.query(
      `UPDATE identity.account_deletion_outbox SET lease_until = clock_timestamp()
       WHERE operation_id = $1 AND acknowledged_at IS NULL AND lease_id IS NOT NULL`, [item.operation_id],
    );
    await flow.runOnce();
    await vi.waitFor(async () => {
      expect(await persistedDelivery()).toEqual({
        head: initial.head,
        events: initial.events.map(event => ({ ...event, delivered: true })),
      });
    }, { timeout: 15_000 });
  }
  finally {
    ack.mockRestore();
  }
  expect((await send('GET', '/me', account)).status).toBe(401);
  expect((await send('GET', '/me', otherSession)).status).toBe(401);
  expect((await send('GET', '/me', visitor)).status).toBe(200);
  expect((await send('GET', card)).status).toBe(404);
  expect((await send('GET', profile)).status).toBe(404);
  await identityPool.query(
    `UPDATE identity.account_deletion_operations SET decided_at = decided_at - interval '24 hours 1 minute'
     WHERE id = $1 AND state = 'completed'`, [item.operation_id],
  );
  await problem(await receipt(item), 'POST', statusPath, 404, 'NOT_FOUND');
}, 45_000);

it('returns a pending correction to the moderator and shows the withdrawal to the reporter', async () => {
  const account = await actor();
  const place = await createPoi(account, 'global');
  await approve(place);
  const path = `/pois/${place.poi_id}`;
  const publicPlace = await json<{ report_revision_id: string }>(await send('GET', `${path}?scope=global`), 200);
  const target = { kind: 'name' };
  const report = await json<{ status_href: string }>(await send('POST', `${path}/reports`, visitor, {
    report_revision_id: publicPlace.report_revision_id,
    reason: 'inaccurate_details',
    target,
    details: 'Нужно уточнить название места',
  }), 201);
  const { rows: [item] } = await geoPool.query<{ id: string; revision_id: string }>(
    `SELECT id, revision_id FROM geo.poi_report_cases WHERE poi_id = $1 AND state = 'under_review'`, [place.poi_id],
  );
  expect(item).toBeDefined();
  const casePath = `/poi-report-cases/${item!.id}`;
  await json(await send('POST', `${casePath}/decisions`, moderator, {
    case_revision_id: item!.revision_id,
    report_revision_id: publicPlace.report_revision_id,
    basis: 'Проверили название по материалам карты',
    action: 'request_correction',
    author_reason: 'inaccurate_details',
    correction_target: target,
  }), 200);

  const operation = await preview(account);
  expect([200, 202]).toContain((await confirm(account, operation.operation_id, randomUUID())).status);
  await vi.waitFor(async () => {
    expect(await json<Receipt>(await receipt(operation), 200)).toMatchObject({ state: 'completed' });
  });
  const reopened = await vi.waitFor(async () => {
    const detail = await json<{ case_revision_id: string; state: string; report_revision_id: null }>(await send('GET', casePath, moderator), 200);
    expect(detail).toMatchObject({ state: 'under_review', report_revision_id: null });
    return detail;
  }, { timeout: 10_000 });
  await json(await send('POST', `${casePath}/decisions`, moderator, {
    case_revision_id: reopened.case_revision_id,
    report_revision_id: null,
    basis: 'Публикация снята при удалении аккаунта',
    action: 'close_without_action',
  }), 200);
  const status = await json(await send('GET', report.status_href, visitor), 200);
  expect(status).toMatchObject({ state: 'resolved', outcome: 'publication_withdrawn' });
  expect(status).not.toHaveProperty('poi_href');
}, 25_000);

it('directs an OAuth-only account to support', async () => {
  const id = randomUUID();
  const token = randomToken();
  await identityPool.query('INSERT INTO identity.users (id, display_name) VALUES ($1, $2)', [id, 'Путешественник']);
  await identityPool.query(
    'INSERT INTO identity.auth_identities (user_id, provider, provider_subject) VALUES ($1, $2, $3)', [id, 'yandex', randomUUID()],
  );
  await identityPool.query(
    `INSERT INTO identity.sessions (user_id, refresh_token_hash, expires_at) VALUES ($1, $2, now() + interval '10 minutes')`,
    [id, tokenHash(token)],
  );
  const account = { id, cookie: `tropio_session=${token}`, csrf: csrfToken(token) };
  expect((await send('GET', '/me', account)).status).toBe(200);
  await problem(await send('POST', previewPath, account, {}), 'POST', previewPath, 409, 'ACCOUNT_DELETION_SUPPORT_REQUIRED');
});
