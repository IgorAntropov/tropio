import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import pg from 'pg';
import {
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { parse } from 'yaml';
import { GeoAccess } from '../src/geo/geo-access.js';
import { PoiAuthorWithdrawals } from '../src/geo/pois/poi-author-withdrawals.js';
import { GeoProviders } from '../src/geo/providers/index.js';
import { GeoPublicationService } from '../src/geo/publication/geo-publication.service.js';
import { BffProblem } from '../src/http/bff-problem.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { SocialFriendships } from '../src/social/friendships.js';
import {
  ProfileSocial,
  SocialDatabase,
} from '../src/social/profile-social.js';
import { ProfileTrips } from '../src/travel/profile-trips.js';
import { PublicCatalog } from '../src/travel/public-catalog.js';
import { recordLifecycle } from '../src/travel/trip-lifecycle.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import { TripApplications } from '../src/travel/trip-applications.js';
import { TripFriendInvitations } from '../src/travel/trip-friend-invitations.js';
import type { TravelEditor } from '../src/travel/travel.service.js';
import {
  actor,
  approve,
  browserOrigin,
  createPoi,
  declaredErrors,
  draftBody,
  identityPool,
  json,
  moderator,
  owner,
  positions,
  problem,
  routePath,
  seen,
  send,
  server,
  start,
  trip,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Method,
  Route,
  Trip,
} from './geo-http-fixture.js';

import { tripCover } from './trip-cover-fixture.js';

type Draft = Trip & { cover_id: string | null; publication_id: string | null };
type Operation = { status: 'pending' | 'succeeded' | 'failed'; operation_id: string; code?: string; publication_id?: string };
type Card = {
  trip_id: string; publication_id: string; title: string; trip_type: string;
  days: { lines: { coordinates: number[][] }[] }[];
  pois: { poi_id: string }[];
};
type Page = { items: { trip_id: string; title: string; distance_m?: number; start: { lon: number; lat: number } }[]; next_cursor: string | null };
type FeedPage = { viewer_id: string; items: { id: string; published_at: string; organizer: { id: string }; trip: { trip_id: string; publication_id: string; title: string; completed: boolean } }[]; next_cursor: string | null };
const contractTrip = '/trips/{tripId}';
const publicPath = '/catalog/trips';
const publicCoverPath = publicPath + '/{tripId}/covers/{coverId}';
const routeViewPath = publicPath + '/{tripId}/route-view';
const publicRoutePath = publicPath + '/{tripId}/routes/{routeId}';
const optionsPath = '/catalog/filter-options';
const applicationPath = contractTrip + '/applications';
const participationPath = '/catalog/participation';
const pollPath = contractTrip + '/publication-operations/{operationId}';
const ownerInvitationPath = contractTrip + '/invitation';
const revokeInvitationPath = ownerInvitationPath + '/{invitationId}';
const invitationPath = '/trip-invitations/{invitationId}';
const acceptInvitationPath = invitationPath + '/participation';

type OwnerInvitation = { viewer_id: string; invitation_id: string | null; can_create: boolean };

function routeReadPaths(card: string, route: Route, publicationId: string) {
  const base = `${card}/routes/${route.route_id}`;
  const context = `publication_id=${publicationId}&route_revision_id=${route.route_revision_id}`;
  return {
    scheme: `${base}/scheme?${context}`,
    geometry: `${base}/geometry?${context}&bbox=84.941,56.479,84.944,56.481&zoom=16.5`,
    exact: `${base}/tracks/${route.tracks[0]!.track_id}?${context}`,
  };
}

function manifest(draft: Trip, route: Route, poiIds: string[] = []) {
  const day = draft.days[0]!;
  return {
    trip_revision_id: draft.trip_revision_id,
    poi_ids: poiIds,
    routes: [{ day_id: day.day_id, route_id: day.route_id, route_revision_id: route.route_revision_id }],
  };
}

async function prepareTrip(linkedPoi?: string, near = positions[0] as { lon: number; lat: number }, title?: string, difficulty = 'Легко', mode: 'foot' | 'bicycle' = 'foot', publisher = owner) {
  const created = await trip(publisher);
  if (linkedPoi) {
    expect((await send('PUT', `/trips/${created.trip_id}/pois/${linkedPoi}`, publisher)).status).toBe(204);
  }
  const draft = await json<Draft>(await send('PATCH', `/trips/${created.trip_id}`, publisher, {
    trip_revision_id: created.trip_revision_id,
    visibility: 'public',
    title: title ?? `Томь ${created.trip_id}`,
    start_date: '2026-12-01',
    end_date: '2026-12-05',
    difficulty,
    free_capacity: 4,
  }), 200);
  const body = draftBody([near, positions[2]], [mode]);
  const route = await json<Route>(await send('PUT', routePath(draft), publisher, {
    ...body,
    points: [{ position: near, ...(linkedPoi ? { poi_id: linkedPoi } : {}) }, body.points[1]],
  }), 200);
  return {
    draft,
    route,
    path: `/trips/${draft.trip_id}`,
    card: `${publicPath}/${draft.trip_id}`,
  };
}

async function waitForOperation(path: string, id: string, publisher = owner) {
  let terminal: Operation | undefined;
  await expect.poll(async () => {
    terminal = await json<Operation>(await send('GET', `${path}/publication-operations/${id}`, publisher), 200);
    return terminal.status;
  }, { timeout: 10_000, interval: 40 }).not.toBe('pending');
  return terminal!;
}

async function publish(path: string, body: ReturnType<typeof manifest>, key = randomUUID(), publisher = owner) {
  const response = await send('POST', `${path}/publish`, publisher, body, { key });
  const pending = await json<Operation>(response, 202);
  expect(response.headers.get('location')).toBe(`/api/v1${path}/publication-operations/${pending.operation_id}`);
  const terminal = await waitForOperation(path, pending.operation_id, publisher);
  expect(terminal).toMatchObject({ status: 'succeeded', publication_id: expect.any(String) });
  return terminal;
}

async function prepareInvitationTrip(admissionMode: 'open' | 'request', publisher = owner, capacity = 1) {
  const { draft, path, route } = await prepareTrip(undefined, positions[0], undefined, 'Легко', 'foot', publisher);
  const configured = await json<Draft>(await send('PATCH', path, publisher, {
    trip_revision_id: draft.trip_revision_id,
    admission_mode: admissionMode,
    start_date: '2200-01-01',
    end_date: '2200-01-02',
    free_capacity: capacity,
    description: 'Детали программы путешествия',
  }), 200);
  return {
    draft: configured,
    path,
    route,
    manage: `${path}/invitation`,
  };
}

describe('Personal trip completion through the BFF', () => {
  const specification = contractTrip + '/completion';

  function confirm(path: string, person: Actor) {
    return send('PUT', path + '/completion', person, undefined, { key: false });
  }

  async function completionState(path: string, person: Actor, state: 'unavailable' | 'ready' | 'confirmed') {
    const response = await send('GET', path + '/completion', person);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Cookie');
    expect(await json(response, 200)).toEqual({ viewer_id: person.id, state });
  }

  async function denied(path: string, person: Actor) {
    await completionState(path, person, 'unavailable');
    expect(await json(await confirm(path, person), 404)).toMatchObject({ code: 'NOT_FOUND' });
  }

  async function finish(path: string, publisher: Actor) {
    const current = await json<Draft>(await send('GET', path + '/draft', publisher), 200);
    return json<Draft>(await send('POST', path + '/complete', publisher, {
      trip_revision_id: current.trip_revision_id,
    }), 200);
  }

  describe('Administrative trip completion revocation through the BFF', () => {
    const command = { expected_fact_version: 1, reason_code: 'incorrect_confirmation' };
    const lookup = (tripId: string, participantId: string) => `/admin/trips/${tripId}/participants/${participantId}/completion`;
    const revokePath = (completionId: string) => `/admin/trip-completions/${completionId}/revoke`;
    let operator: Actor;
    let enabled: Awaited<ReturnType<typeof start>>;
    let disabled: Awaited<ReturnType<typeof start>>;

    beforeAll(async () => {
      operator = await actor();
      await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, \'super_admin\')', [operator.id]);
      const startAdministrativeBff = (completionRevocationEnabled: boolean) => start(
        process.env.TROPIO_GEO_TEST_DATABASE_URL!, process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
        process.env.TROPIO_TRAVEL_TEST_DATABASE_URL!, 'mock', {
          publicationWorker: false,
          tripLifecycleWorker: false,
          completionRevocationEnabled,
        },
      );
      [enabled, disabled] = await Promise.all([startAdministrativeBff(true), startAdministrativeBff(false)]);
    });

    const deniedRequest = async (response: Response, status: number, code: string) => {
      expect(await json(response, status)).toMatchObject({ code });
    };

    async function prepareCompletion(visibility: 'public' | 'archived' | 'legacy') {
      const publisher = await actor();
      const traveler = await actor();
      const { draft, path, route } = await prepareInvitationTrip('open', publisher);
      const publication = await publish(path, manifest(draft, route), randomUUID(), publisher);
      await json(await send('POST', path + '/applications', traveler, { admission_mode: 'open' }), 200);
      const completed = await finish(path, publisher);
      if (visibility === 'legacy') {
        await json(await send('POST', path + '/unpublish', publisher, {
          trip_revision_id: completed.trip_revision_id,
          publication_id: publication.publication_id,
        }), 200);
        const { rowCount } = await server.app.get(TravelDatabase).transaction(client => client.query(
          `INSERT INTO travel.trip_completions (trip_id, participant_id, participant_entry_id, organizer_id)
           SELECT trip_id, user_id, id, $3 FROM travel.trip_participants WHERE trip_id = $1 AND user_id = $2`,
          [draft.trip_id, traveler.id, publisher.id],
        ));
        expect(rowCount).toBe(1);
      }
      else {
        expect(await json(await confirm(path, traveler), 200)).toEqual({ viewer_id: traveler.id, state: 'confirmed' });
        if (visibility === 'archived') {
          await json(await send('POST', path + '/archive', publisher, { trip_revision_id: completed.trip_revision_id }), 200);
        }
      }
      const readPath = lookup(draft.trip_id, traveler.id);
      const response = await send('GET', readPath, operator);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('vary')).toBe('Cookie');
      const fact = await json<{ completion_id: string }>(response, 200);
      expect(fact).toEqual({ completion_id: expect.any(String), fact_version: 1, status: 'confirmed' });
      return {
        id: fact.completion_id,
        tripId: draft.trip_id,
        path,
        readPath,
        publisher,
        traveler,
      };
    }

    function records(completionId: string) {
      return server.app.get(TravelDatabase).transaction(async (client) => {
        const { rows: facts } = await client.query(
          `SELECT f.participant_entry_id, f.organizer_id, f.source_scope, f.confirmed_at::text,
                  t.lifecycle, t.publication_id, t.archived_at::text, p.status AS participation
           FROM travel.trip_completions f JOIN travel.trips t ON t.id = f.trip_id
           JOIN travel.trip_participants p ON p.id = f.participant_entry_id WHERE f.id = $1`, [completionId],
        );
        const { rows: revocations } = await client.query(
          `SELECT r.completion_id, r.reason_code, r.actor_user_id, r.revoked_at, r.command_key, audit.id AS audit_id,
                  audit.trip_id, audit.object_id, audit.actor_user_id AS audit_actor, audit.occurred_at AS audit_time,
                  audit.action, audit.command_key AS audit_command_key
           FROM travel.trip_completion_revocations r JOIN travel.trip_audit_events audit ON audit.id = r.audit_event_id
           WHERE r.completion_id = $1`, [completionId],
        );
        const { rows: events } = await client.query(
          `SELECT event_id, aggregate_id, aggregate_version::int, event_type, event_version, correlation_id,
                  occurred_at, convert_from(envelope, 'UTF8')::jsonb AS envelope
           FROM travel.completion_outbox_events WHERE aggregate_id = $1 ORDER BY aggregate_version`, [completionId],
        );
        const { rows: [audit] } = await client.query<{ count: number }>(
          'SELECT count(*)::int AS count FROM travel.trip_audit_events WHERE object_id = $1 AND action <> \'trip.participant.complete\'',
          [completionId],
        );
        return {
          facts,
          revocations,
          events,
          audit: audit!.count,
        };
      });
    }

    async function level(traveler: Actor, completed: number) {
      expect(await json(await send('GET', '/me/overview', traveler), 200)).toMatchObject({ level: { completed } });
    }

    it('requires platform ownership and a protected JSON command for administrative trip completion revocation', async () => {
      const fact = await prepareCompletion('public');
      const administrator = await actor();
      await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, \'admin\')', [administrator.id]);
      const endpoint = revokePath(fact.id);
      const target = { server: enabled };
      await deniedRequest(await send('GET', fact.readPath), 401, 'SESSION_REQUIRED');
      await deniedRequest(await send('POST', endpoint, undefined, command, target), 401, 'SESSION_REQUIRED');
      for (const person of [fact.publisher, fact.traveler, visitor, moderator, administrator]) {
        await deniedRequest(await send('GET', fact.readPath, person, undefined, target), 404, 'NOT_FOUND');
        await deniedRequest(await send('POST', endpoint, person, command, target), 404, 'NOT_FOUND');
      }
      await deniedRequest(await send('GET', lookup(fact.tripId, randomUUID()), operator, undefined, target), 404, 'NOT_FOUND');
      await deniedRequest(await send('GET', lookup(fact.tripId, 'bad-id'), operator, undefined, target), 400, 'INVALID_REQUEST');
      await deniedRequest(await send('POST', revokePath(randomUUID()), operator, command, target), 404, 'NOT_FOUND');
      await deniedRequest(await send('POST', revokePath('bad-id'), operator, command, target), 400, 'INVALID_REQUEST');
      await deniedRequest(await send('POST', endpoint, operator, command, { ...target, origin: 'https://other.example.test' }), 403, 'CSRF_REJECTED');
      await deniedRequest(await send('POST', endpoint, operator, command, { ...target, csrf: 'invalid' }), 403, 'CSRF_REJECTED');
      for (const missing of ['origin', 'x-csrf-token']) {
        const headers = new Headers({
          'cookie': operator.cookie,
          'origin': browserOrigin,
          'x-csrf-token': operator.csrf,
          'content-type': 'application/json',
          'idempotency-key': randomUUID(),
        });
        headers.delete(missing);
        const response = await fetch(enabled.origin + '/api/v1' + endpoint, { method: 'POST', headers, body: JSON.stringify(command) });
        await deniedRequest(response, 403, 'CSRF_REJECTED');
      }
      await deniedRequest(await send('POST', endpoint, operator, command, { ...target, key: false }), 400, 'INVALID_REQUEST');
      await deniedRequest(await send('POST', endpoint, operator, command, { ...target, key: 'bad-id' }), 400, 'INVALID_REQUEST');
      for (const body of [undefined, {}, { expected_fact_version: 1 }, { ...command, expected_fact_version: 0 },
        { ...command, expected_fact_version: 1.5 }, { ...command, expected_fact_version: Number.MAX_SAFE_INTEGER + 1 },
        { ...command, reason_code: 'other' }, { ...command, notes: 'unexpected' }]) {
        await deniedRequest(await send('POST', endpoint, operator, body, target), 400, 'INVALID_REQUEST');
      }
      await deniedRequest(await send('POST', endpoint, operator, command, { server: disabled }), 404, 'NOT_FOUND');
      expect(await records(fact.id)).toMatchObject({ revocations: [], audit: 0, events: [{ aggregate_version: 1 }] });
      await level(fact.traveler, 1);
    }, 30_000);

    it('revokes an archived completion once and replays its original response across instances', async () => {
      const fact = await prepareCompletion('archived');
      const endpoint = revokePath(fact.id);
      const key = randomUUID();
      const target = { server: enabled, key };
      const revoked = { completion_id: fact.id, fact_version: 2, status: 'revoked' };
      const before = await records(fact.id);
      await level(fact.traveler, 1);
      const responses = await Promise.all([
        send('POST', endpoint, operator, command, target),
        send('POST', endpoint, operator, command, target),
      ]);
      for (const response of responses) {
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        expect(response.headers.get('vary')).toBe('Cookie');
        expect(await json(response, 200)).toEqual(revoked);
      }
      expect(await json(await send('GET', fact.readPath, operator, undefined, { server: disabled }), 200)).toEqual(revoked);
      expect(await json(await send('POST', endpoint, operator, command, { server: disabled, key }), 200)).toEqual(revoked);
      await deniedRequest(await send('POST', endpoint, fact.publisher, command, { server: disabled, key }), 404, 'NOT_FOUND');
      const current = await records(fact.id);
      expect(current.facts).toEqual(before.facts);
      expect(current.audit).toBe(1);
      expect(current.revocations).toMatchObject([{
        completion_id: fact.id,
        reason_code: command.reason_code,
        actor_user_id: operator.id,
        audit_actor: operator.id,
        object_id: fact.id,
        trip_id: fact.tripId,
        audit_id: expect.any(String),
        action: 'trip.participant.completion.revoke',
        command_key: key,
        audit_command_key: key,
      }]);
      expect(current.revocations[0]!.audit_time).toEqual(current.revocations[0]!.revoked_at);
      expect(current.events).toHaveLength(2);
      expect(current.events[0]).toEqual(before.events[0]);
      const event = current.events[1]!;
      expect(responses.map(response => response.headers.get('x-request-id'))).toContain(event.correlation_id);
      expect(event).toMatchObject({
        aggregate_id: fact.id,
        aggregate_version: 2,
        event_type: 'trip.completion.revoked',
        event_version: 1,
        occurred_at: current.revocations[0]!.revoked_at,
      });
      expect(event.envelope).toEqual({
        event_id: event.event_id,
        event_type: 'trip.completion.revoked',
        event_version: 1,
        occurred_at: event.occurred_at.toISOString(),
        producer: 'travel',
        aggregate_id: fact.id,
        aggregate_version: 2,
        correlation_id: event.correlation_id,
        payload: { trip_id: fact.tripId, participant_id: fact.traveler.id, organizer_id: fact.publisher.id },
      });
      await deniedRequest(await send('POST', endpoint, operator, { ...command, reason_code: 'invalid_eligibility' }, target), 409, 'IDEMPOTENCY_KEY_REUSED');
      await deniedRequest(await send('POST', endpoint, operator, { ...command, expected_fact_version: 2 }, target), 409, 'IDEMPOTENCY_KEY_REUSED');
      const other = await prepareCompletion('public');
      await deniedRequest(await send('POST', revokePath(other.id), operator, command, target), 409, 'IDEMPOTENCY_KEY_REUSED');
      for (const version of [1, 2]) {
        await deniedRequest(await send('POST', endpoint, operator, { ...command, expected_fact_version: version }, { server: enabled }),
          409, 'TRIP_COMPLETION_VERSION_CONFLICT');
      }
      expect(await records(fact.id)).toEqual(current);
      expect(await records(other.id)).toMatchObject({ revocations: [], audit: 0, events: [{ aggregate_version: 1 }] });
      await denied(fact.path, fact.traveler);
      await level(fact.traveler, 0);
    }, 30_000);

    it('rolls back a legacy completion revocation when its first outbox event fails', async () => {
      const fact = await prepareCompletion('legacy');
      const endpoint = revokePath(fact.id);
      const target = { server: enabled, key: randomUUID() };
      const historicalCommand = { ...command, reason_code: 'invalid_eligibility' };
      const before = await records(fact.id);
      expect(before).toMatchObject({ revocations: [], events: [], audit: 0 });
      await deniedRequest(await send('POST', endpoint, operator, { ...command, expected_fact_version: 2 }, { server: enabled }),
        409, 'TRIP_COMPLETION_VERSION_CONFLICT');
      const database = enabled.app.get(TravelDatabase);
      const transaction = database.transaction.bind(database);
      const failure = vi.spyOn(database, 'transaction').mockImplementation(execute => transaction(async (client) => {
        const query = client.query.bind(client);
        const failingQuery = vi.spyOn(client, 'query').mockImplementation(((statement: string, values?: unknown[]) =>
          statement.includes('INSERT INTO travel.completion_outbox_events')
            ? query('SELECT 1 / 0')
            : query(statement, values)) as typeof client.query);
        try {
          return await execute(client);
        }
        finally {
          failingQuery.mockRestore();
        }
      }));
      try {
        await deniedRequest(await send('POST', endpoint, operator, historicalCommand, target), 503, 'DEPENDENCY_UNAVAILABLE');
      }
      finally {
        failure.mockRestore();
      }
      expect(await records(fact.id)).toEqual(before);
      await completionState(fact.path, fact.traveler, 'confirmed');
      await level(fact.traveler, 1);
      expect(await json(await send('POST', endpoint, operator, historicalCommand, target), 200))
        .toEqual({ completion_id: fact.id, fact_version: 2, status: 'revoked' });
      expect(await records(fact.id)).toMatchObject({
        facts: before.facts,
        revocations: [{ completion_id: fact.id, reason_code: historicalCommand.reason_code }],
        audit: 1,
        events: [{ aggregate_version: 2, event_type: 'trip.completion.revoked' }],
      });
      await denied(fact.path, fact.traveler);
      await level(fact.traveler, 0);
    }, 30_000);

    it('rechecks the administrative role after waiting for the participant advisory lock', async () => {
      const fact = await prepareCompletion('public');
      const endpoint = revokePath(fact.id);
      const target = { server: enabled, key: randomUUID() };
      const before = await records(fact.id);
      const database = server.app.get(TravelDatabase);
      let markEntered!: (pid: number) => void;
      let releaseLock!: () => void;
      const entered = new Promise<number>((resolve) => {
        markEntered = resolve;
      });
      const release = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });
      const locked = database.transaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended(\'travel.trip_completions:\' || $1, 0))', [fact.traveler.id]);
        const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
        markEntered(rows[0]!.pid);
        await release;
      });
      let request: Promise<Response> | undefined;
      let roleRemoved = false;
      try {
        const blocker = await Promise.race([entered, locked.then(() => {
          throw new Error('The participant lock was released before the request');
        })]);
        request = send('POST', endpoint, operator, command, target);
        await expect.poll(() => database.transaction(async (client) => {
          const { rows } = await client.query<{ waiting: boolean }>(
            `SELECT EXISTS (SELECT FROM pg_stat_activity activity
            WHERE activity.datname = current_database() AND $1 = ANY(pg_blocking_pids(activity.pid))) AS waiting`,
            [blocker],
          );
          return rows[0]!.waiting;
        }), { timeout: 3_000, interval: 40 }).toBe(true);
        const removed = await identityPool.query('DELETE FROM identity.user_roles WHERE user_id = $1 AND role_code = \'super_admin\'', [operator.id]);
        roleRemoved = removed.rowCount === 1;
        expect(roleRemoved).toBe(true);
        releaseLock();
        await locked;
        await deniedRequest(await request, 404, 'NOT_FOUND');
        expect(await records(fact.id)).toEqual(before);
        await completionState(fact.path, fact.traveler, 'confirmed');
      }
      finally {
        releaseLock();
        await Promise.allSettled([locked, request]);
        if (roleRemoved) {
          await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, \'super_admin\')', [operator.id]);
        }
      }
      expect(await json(await send('POST', endpoint, operator, command, target), 200))
        .toEqual({ completion_id: fact.id, fact_version: 2, status: 'revoked' });
    }, 30_000);

    it('serializes competing administrative revocations using one key for two facts', async () => {
      const facts = await Promise.all([prepareCompletion('public'), prepareCompletion('public')]);
      const target = { server: enabled, key: randomUUID() };
      const responses = await Promise.all(facts.map(fact => send('POST', revokePath(fact.id), operator, command, target)));
      const winner = responses.findIndex(response => response.status === 200);
      expect(winner).toBeGreaterThanOrEqual(0);
      const loser = 1 - winner;
      expect(await json(responses[winner]!, 200)).toEqual({ completion_id: facts[winner]!.id, fact_version: 2, status: 'revoked' });
      await deniedRequest(responses[loser]!, 409, 'IDEMPOTENCY_KEY_REUSED');
      expect(await records(facts[winner]!.id)).toMatchObject({
        audit: 1,
        revocations: [{ completion_id: facts[winner]!.id }],
        events: [{ aggregate_version: 1 }, { aggregate_version: 2 }],
      });
      expect(await records(facts[loser]!.id)).toMatchObject({ audit: 0, revocations: [], events: [{ aggregate_version: 1 }] });
    }, 30_000);
  });

  it('declares the session, CSRF token and required browser origin in OpenAPI', () => {
    const { paths, components } = parse(readFileSync(new URL('../../docs/contracts/openapi.yaml', import.meta.url), 'utf8')) as {
      paths: Record<string, { put?: unknown }>;
      components: { parameters: Record<string, unknown>; securitySchemes: Record<string, unknown> };
    };
    expect(paths[specification]?.put).toMatchObject({
      security: [{ session: [], csrf: [] }],
      parameters: expect.arrayContaining([{ $ref: '#/components/parameters/IdentityOrigin' }]),
    });
    expect(components.parameters.IdentityOrigin).toMatchObject({ name: 'Origin', in: 'header', required: true });
    expect(components.securitySchemes.csrf).toMatchObject({ name: 'X-CSRF-Token', in: 'header' });
  });

  it('allows only the owner and current confirmed participants to confirm a completed trip', async () => {
    const [publisher, member, removed, applicant, invitee, stranger] = await Promise.all([
      actor(), actor(), actor(), actor(), actor(), actor(),
    ]);
    const { draft, path, route } = await prepareInvitationTrip('request', publisher, 2);
    await denied(path, publisher);
    await publish(path, manifest(draft, route), randomUUID(), publisher);
    for (const person of [member, removed, applicant]) {
      await json(await send('POST', path + '/applications', person, { admission_mode: 'request' }), 200);
    }

    await json(await send('PUT', '/me/friend-requests/with/' + invitee.id, publisher), 200);
    const incoming = await json<{ items: { request_id: string }[] }>(await send('GET', '/me/friends?kind=incoming', invitee), 200);
    expect((await send('POST', '/me/friend-requests/' + incoming.items[0]!.request_id + '/accept', invitee)).status).toBe(204);
    const candidates = await json<{ items: { user: { id: string }; candidate_version: string }[] }>(
      await send('GET', path + '/friend-invitation-candidates', publisher), 200,
    );
    const candidate = candidates.items.find(item => item.user.id === invitee.id);
    expect(candidate).toBeDefined();
    expect(await json(await send('POST', path + '/friend-invitations', publisher, {
      recipient_user_id: invitee.id,
      candidate_version: candidate!.candidate_version,
    }), 200)).toMatchObject({ status: 'sent' });

    const rosterPath = path + '/roster';
    const roster = () => send('GET', rosterPath, publisher).then(
      response => json<{ items: { id: string; user_id: string; status: string }[] }>(response, 200),
    );
    const applications = (await roster()).items;
    for (const person of [member, removed]) {
      const application = applications.find(entry => entry.user_id === person.id)!;
      expect((await send('PUT', rosterPath + '/' + application.id, publisher, { action: 'accept' })).status).toBe(204);
    }
    const participant = (await roster()).items.find(entry => entry.user_id === removed.id && entry.status === 'joined')!;
    expect((await send('PUT', rosterPath + '/' + participant.id, publisher, { action: 'remove' })).status).toBe(204);
    await denied(path, member);
    await finish(path, publisher);

    for (const person of [applicant, removed, invitee, stranger]) {
      await denied(path, person);
    }
    await denied('/trips/' + randomUUID(), stranger);
    for (const person of [publisher, member]) {
      await completionState(path, person, 'ready');
      expect(await json(await confirm(path, person), 200)).toEqual({ viewer_id: person.id, state: 'confirmed' });
    }
  }, 30_000);

  it('preserves one completion and audit entry across concurrent requests and archive', async () => {
    const publisher = await actor();
    const member = await actor();
    const otherMember = await actor();
    const { draft, path, route } = await prepareInvitationTrip('open', publisher, 2);
    const publication = await publish(path, manifest(draft, route), randomUUID(), publisher);
    for (const person of [member, otherMember]) {
      await json(await send('POST', path + '/applications', person, { admission_mode: 'open' }), 200);
    }
    const completed = await finish(path, publisher);
    const endpoint = path + '/completion';
    const headers = { 'cookie': member.cookie, 'origin': browserOrigin, 'x-csrf-token': member.csrf };
    for (const missing of ['origin', 'x-csrf-token']) {
      const commandHeaders = new Headers(headers);
      commandHeaders.delete(missing);
      const response = await fetch(server.origin + '/api/v1' + endpoint, { method: 'PUT', headers: commandHeaders });
      expect(await json(response, 403)).toMatchObject({ code: 'CSRF_REJECTED' });
    }
    await completionState(path, member, 'ready');

    const database = server.app.get(TravelDatabase);
    const readFacts = () => database.transaction(async (client) => {
      const { rows: facts } = await client.query(
        `SELECT id, participant_id, confirmed_at::text, source_scope, source_publication_id
         FROM travel.trip_completions WHERE trip_id = $1`,
        [draft.trip_id],
      );
      const { rows: audit } = await client.query(
        'SELECT id, actor_user_id, object_id FROM travel.trip_audit_events WHERE trip_id = $1 AND action = \'trip.participant.complete\'',
        [draft.trip_id],
      );
      const { rows: events } = await client.query(
        `SELECT e.event_id, e.aggregate_id, e.aggregate_version::int, e.event_type, e.event_version,
                e.correlation_id, e.occurred_at, convert_from(e.envelope, 'UTF8')::jsonb AS envelope
         FROM travel.completion_outbox_events e
         JOIN travel.trip_completions f ON f.id = e.aggregate_id
         WHERE f.trip_id = $1`,
        [draft.trip_id],
      );
      return { facts, audit, events };
    });
    expect(await readFacts()).toEqual({ facts: [], audit: [], events: [] });
    const confirmed = { viewer_id: member.id, state: 'confirmed' };
    const firstConfirmations = await Promise.all([confirm(path, member), confirm(path, member)]);
    for (const response of firstConfirmations) {
      expect(await json(response, 200)).toEqual(confirmed);
    }
    const original = await readFacts();
    expect(original.facts).toEqual([{
      id: expect.any(String),
      participant_id: member.id,
      confirmed_at: expect.any(String),
      source_scope: 'published',
      source_publication_id: publication.publication_id,
    }]);
    const fact = original.facts[0]!;
    expect(original.audit).toEqual([{ id: expect.any(String), actor_user_id: member.id, object_id: fact.id }]);
    expect(original.events).toHaveLength(1);
    const event = original.events[0]!;
    expect(firstConfirmations.map(response => response.headers.get('x-request-id'))).toContain(event.correlation_id);
    expect(event).toMatchObject({
      aggregate_id: fact.id,
      aggregate_version: 1,
      event_type: 'trip.completion.confirmed',
      event_version: 1,
    });
    expect(event.envelope).toEqual({
      event_id: event.event_id,
      aggregate_id: fact.id,
      aggregate_version: 1,
      correlation_id: event.correlation_id,
      event_type: 'trip.completion.confirmed',
      event_version: 1,
      occurred_at: event.occurred_at.toISOString(),
      producer: 'travel',
      payload: { trip_id: draft.trip_id, participant_id: member.id, organizer_id: publisher.id },
    });
    const confirmations = await Promise.all([confirm(path, member), confirm(path, member), confirm(path, member)]);
    for (const response of confirmations) {
      expect(await json(response, 200)).toEqual(confirmed);
    }
    expect(await readFacts()).toEqual(original);

    await completionState(path, publisher, 'ready');
    await completionState(path, otherMember, 'ready');
    await json(await send('POST', path + '/archive', publisher, { trip_revision_id: completed.trip_revision_id }), 200);
    await denied(path, publisher);
    await denied(path, otherMember);
    await completionState(path, member, 'confirmed');
    expect(await json(await confirm(path, member), 200)).toEqual(confirmed);
    expect(await readFacts()).toEqual(original);
  }, 30_000);

  it('records a closed source after unpublish and rolls back confirmation when outbox insertion fails', async () => {
    const publisher = await actor();
    const { draft, path, route } = await prepareInvitationTrip('open', publisher);
    const publication = await publish(path, manifest(draft, route), randomUUID(), publisher);
    const completed = await finish(path, publisher);
    await json(await send('POST', path + '/unpublish', publisher, {
      trip_revision_id: completed.trip_revision_id,
      publication_id: publication.publication_id,
    }), 200);

    const database = server.app.get(TravelDatabase);
    const transaction = database.transaction.bind(database);
    const failOutbox = vi.spyOn(database, 'transaction').mockImplementation(execute => transaction(async (client) => {
      const query = client.query.bind(client);
      const failingQuery = vi.spyOn(client, 'query').mockImplementation(((statement: string, values?: unknown[]) =>
        statement.includes('INSERT INTO travel.completion_outbox_events')
          ? query('SELECT 1 / 0')
          : query(statement, values)) as typeof client.query);
      try {
        return await execute(client);
      }
      finally {
        failingQuery.mockRestore();
      }
    }));
    try {
      expect(await json(await confirm(path, publisher), 503)).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    }
    finally {
      failOutbox.mockRestore();
    }
    await completionState(path, publisher, 'ready');
    const { rows: [counts] } = await database.transaction(client => client.query(
      `SELECT (SELECT count(*)::int FROM travel.trip_completions WHERE trip_id = $1) AS facts,
              (SELECT count(*)::int FROM travel.trip_participants WHERE trip_id = $1) AS participants,
              (SELECT count(*)::int FROM travel.trip_audit_events WHERE trip_id = $1 AND action = 'trip.participant.complete') AS audit`,
      [draft.trip_id],
    ));
    expect(counts).toEqual({ facts: 0, participants: 0, audit: 0 });

    expect(await json(await confirm(path, publisher), 200)).toEqual({ viewer_id: publisher.id, state: 'confirmed' });
    const { rows } = await database.transaction(client => client.query(
      `SELECT f.source_scope, f.source_publication_id, e.event_type
       FROM travel.trip_completions f JOIN travel.completion_outbox_events e ON e.aggregate_id = f.id
       WHERE f.trip_id = $1`,
      [draft.trip_id],
    ));
    expect(rows).toEqual([{ source_scope: 'closed', source_publication_id: null, event_type: 'trip.completion.confirmed' }]);
  }, 30_000);
});

describe('GIS-06 through the BFF', () => {
  it('counts visible personal trips separately from confirmed finishes, retained grades and organizer reviews', async () => {
    const path = '/me/overview';
    type Overview = {
      viewer_id: string;
      trips: { created: number; planned: number; in_progress: number; completed: number; archived: number };
      rating: { average: number | null; count: number };
      level: { code: string; completed: number; next_at: number | null };
      achievements: { group: string; progress: number; earned: { code: string; threshold: number }[] }[];
    };
    const overview = async (viewer: typeof owner) => json<Overview>(await send('GET', path, viewer), 200);
    const publicOverview = async (id: string) => json<Omit<Overview, 'viewer_id'>>(await send('GET', '/users/' + id + '/overview'), 200);
    const blank = await actor();
    const empty = await overview(blank);
    expect(empty).toMatchObject({
      viewer_id: blank.id,
      trips: {
        created: 0,
        planned: 0,
        in_progress: 0,
        completed: 0,
        archived: 0,
      },
      rating: { average: null, count: 0 },
      level: { code: 'novice', completed: 0, next_at: 3 },
    });
    expect(empty.achievements).toHaveLength(4);
    expect(empty.achievements.every(group => group.progress === 0 && !group.earned.length)).toBe(true);
    expect((await send('GET', path)).status).toBe(401);

    const guest = await actor();
    const place = await createPoi(owner, 'global');
    const placeRevision = await approve(place);
    const journey = await prepareTrip(place.poi_id);
    const { draft, route } = journey;
    const id = draft.trip_id;
    const profileTrips = server.app.get(ProfileTrips);
    const travelDb = server.app.get(TravelDatabase);
    const social = server.app.get(ProfileSocial);
    const editor = (userId: string) => ({ userId, confirmSession: async () => {} });
    const starting = await overview(owner);
    expect(starting.achievements.find(group => group.group === 'cartography')).toMatchObject({
      progress: 1,
      earned: [{ code: 'cartographer_1', threshold: 1 }],
    });
    const unpublished = await publicOverview(owner.id);
    expect(unpublished.trips.created).toBe(0);
    expect(unpublished.achievements.find(group => group.group === 'cartography')?.earned).toEqual([]);

    const future = await json<Draft>(await send('PATCH', journey.path, owner, {
      trip_revision_id: draft.trip_revision_id,
      start_date: '2200-02-01',
      end_date: '2200-02-02',
      admission_mode: 'request',
    }), 200);
    await publish(journey.path, manifest(future, route));
    await json(await send('PUT', '/me/favorites/' + id, guest, { saved: true }), 200);
    await json(await send('POST', journey.path + '/applications', guest), 200);
    expect((await overview(guest)).trips.planned).toBe(0);
    const initial = await json<Draft>(await send('GET', journey.path + '/draft', owner), 200);
    const open = await json<Draft>(await send('PATCH', journey.path, owner, { trip_revision_id: initial.trip_revision_id, admission_mode: 'open' }), 200);
    await publish(journey.path, manifest(open, route));
    for (const traveler of [blank, guest]) {
      await json(await send('POST', journey.path + '/applications', traveler, { admission_mode: 'open' }), 200);
      expect((await overview(traveler)).trips).toMatchObject({ created: 0, planned: 1, completed: 0 });
    }
    await expect(profileTrips.confirmCompletion(editor(blank.id), id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const current = await json<Draft>(await send('GET', journey.path + '/draft', owner), 200);
    await recordLifecycle(travelDb, editor(owner.id), id, randomUUID(), current.trip_revision_id, 'completed');
    const finished = await overview(blank);
    expect(finished.trips).toMatchObject({ planned: 0, completed: 1 });
    expect(finished.level.completed).toBe(0);

    const [one, replay] = await Promise.all([profileTrips.confirmCompletion(editor(blank.id), id), profileTrips.confirmCompletion(editor(blank.id), id)]);
    expect(replay).toEqual(one);
    await social.rateOrganizer(one, 4);
    await social.rateOrganizer(replay, 5);
    const two = await profileTrips.confirmCompletion(editor(guest.id), id);
    await social.rateOrganizer(two, 5);
    await expect(social.rateOrganizer({ ...two, participant_id: owner.id }, 1)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const organizer = await overview(owner);
    expect(organizer.rating).toEqual({ average: 4.5, count: 2 });
    expect(organizer.achievements.find(group => group.group === 'organizing')).toMatchObject({ progress: 1, earned: [{ code: 'guide_1', threshold: 1 }] });
    expect(organizer.level.completed).toBe(0);
    const publicOwner = await publicOverview(owner.id);
    expect(publicOwner).not.toHaveProperty('viewer_id');
    expect(publicOwner).toMatchObject({
      trips: { created: 1, completed: 1, archived: 0 },
      rating: { average: 4.5, count: 2 },
      achievements: expect.arrayContaining([
        expect.objectContaining({ group: 'cartography', progress: 1 }),
        expect.objectContaining({ group: 'organizing', progress: 1 }),
      ]),
    });
    expect((await publicOverview(blank.id)).trips.completed).toBe(0);

    const socialDb = server.app.get(SocialDatabase);
    await socialDb.transaction(client => client.query(
      'INSERT INTO social.friendships (first_user_id, second_user_id) VALUES (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))',
      [blank.id, owner.id],
    ));
    async function listedRating(path: string) {
      const { items } = await json<{ items: { user: { id: string }; rating: Overview['rating'] }[] }>(await send('GET', path, blank), 200);
      return items.find(item => item.user.id === owner.id)?.rating;
    }
    expect(await listedRating('/me/friends?kind=friends')).toEqual(publicOwner.rating);
    expect(await listedRating('/feed/people?kind=friends')).toEqual(publicOwner.rating);
    type PeoplePage = { items: { user: { id: string }; rating: Overview['rating'] }[]; next_cursor: string | null };
    const ranked = '/feed/people?sort=rating&limit=1';
    const rankedFirst = await json<PeoplePage>(await send('GET', ranked, blank), 200);
    expect(rankedFirst.items).toMatchObject([{ user: { id: owner.id }, rating: { average: 4.5, count: 2 } }]);
    expect(rankedFirst.items[0]?.rating).toEqual({ average: 4.5, count: 2 });
    expect(rankedFirst.next_cursor).toBeTruthy();
    const next = '&cursor=' + rankedFirst.next_cursor;
    const rankedSecond = await json<PeoplePage>(await send('GET', ranked + next, blank), 200);
    expect(rankedSecond.items).toHaveLength(1);
    expect(rankedSecond.items[0]?.user.id).not.toBe(owner.id);
    expect((await send('GET', ranked + next + '&kind=friends', blank)).status).toBe(400);
    expect((await send('GET', ranked + next + '&q=другое', blank)).status).toBe(400);
    expect((await send('GET', ranked + next, guest)).status).toBe(400);
    expect((await send('GET', '/feed/people?limit=1' + next, blank)).status).toBe(400);
    expect((await send('GET', '/feed/people?sort=unknown', blank)).status).toBe(400);
    expect(await listedRating('/feed/people?sort=rating&kind=friends')).toEqual(publicOwner.rating);
    const unmatched = await json<PeoplePage>(await send('GET', ranked + '&q=' + encodeURIComponent('путешественник %_\''), blank), 200);
    expect(unmatched).toMatchObject({ items: [], next_cursor: null });

    await json(await send('PATCH', '/pois/' + place.poi_id + '/visibility', owner, {
      poi_revision_id: placeRevision.poi_revision_id,
      visibility: 'private',
    }), 200);
    const personal = await overview(blank);
    expect(personal.trips.completed).toBe(0);
    expect(personal.level.completed).toBe(1);
    expect(personal.achievements.find(group => group.group === 'travel')).toMatchObject({ progress: 1, earned: [{ code: 'first_trip', threshold: 1 }] });
    const withdrawn = await publicOverview(owner.id);
    expect(withdrawn).toMatchObject({ trips: { created: 0, completed: 0 }, rating: { average: null, count: 0 } });
    expect(withdrawn.achievements.every(group => !group.earned.length && !group.progress)).toBe(true);
    expect(await listedRating('/me/friends?kind=friends')).toEqual(withdrawn.rating);
    expect(await listedRating('/feed/people?kind=friends')).toEqual(withdrawn.rating);
    expect(await listedRating('/feed/people?sort=rating&kind=friends')).toEqual(withdrawn.rating);
    expect(await json(await send('GET', ranked + next, blank), 409)).toMatchObject({ code: 'FEED_PEOPLE_ORDER_CHANGED' });

    await socialDb.transaction(async (client) => {
      const ids = Array.from({ length: 20 }, () => randomUUID());
      await client.query(`INSERT INTO social.friendships(first_user_id,second_user_id)
        SELECT least($1::uuid, friend), greatest($1::uuid, friend) FROM unnest($2::uuid[]) friend`, [guest.id, ids]);
      await client.query(`UPDATE social.friendships SET ended_at = clock_timestamp() WHERE (first_user_id,second_user_id)
        = (least($1::uuid,$2::uuid), greatest($1::uuid,$2::uuid))`, [guest.id, ids[0]]);
    });
    expect((await overview(guest)).achievements.find(group => group.group === 'friends')).toMatchObject({
      progress: 19,
      earned: [{ code: 'first_friend', threshold: 1 }, { code: 'sociable', threshold: 20 }],
    });
    expect((await publicOverview(guest.id)).achievements.some(group => group.group === 'friends')).toBe(false);
  }, 30_000);

  it('returns only visitor-visible sections and rejects unavailable profile identities', async () => {
    const traveler = await actor();
    const path = '/users/' + traveler.id + '/overview';
    expect((await send('GET', '/users/' + randomUUID() + '/overview')).status).toBe(404);
    expect((await send('GET', '/users/missing/overview')).status).toBe(400);
    await identityPool.query(
      `INSERT INTO identity.user_preferences (user_id, privacy_settings) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET privacy_settings = EXCLUDED.privacy_settings`,
      [traveler.id, JSON.stringify({ trips: 'friends', achievements: 'private' })],
    );
    const hidden = {
      trips: null,
      rating: { average: null, count: 0 },
      level: null,
      achievements: null,
    };
    expect(await json(await send('GET', path), 200)).toEqual(hidden);
    expect(await json(await send('GET', path, traveler), 200)).toEqual(hidden);
    await identityPool.query('UPDATE identity.users SET status = \'blocked\' WHERE id = $1', [traveler.id]);
    expect((await send('GET', path)).status).toBe(404);
    await identityPool.query('UPDATE identity.users SET status = \'active\', email_verified_at = NULL WHERE id = $1', [traveler.id]);
    expect((await send('GET', path)).status).toBe(404);
  });

  it('checks the visiting session, current friendship and section audiences before returning a profile', async () => {
    const traveler = await actor();
    const stranger = await actor();
    await trip(traveler);
    const bio = 'По выходным хожу в горы';
    await json(await send('PATCH', '/me', traveler, { bio }), 200);
    const path = '/me/visiting/' + traveler.id;
    const userPath = '/users/' + traveler.id;
    await identityPool.query(
      'INSERT INTO identity.user_preferences (user_id, privacy_settings) VALUES ($1, $2)',
      [traveler.id, JSON.stringify({ bio: 'friends', trips: 'friends', achievements: 'private' })],
    );
    expect((await send('GET', path)).status).toBe(401);
    expect((await send('GET', '/me/visiting/' + randomUUID(), stranger)).status).toBe(404);
    const view = async (viewer: typeof owner) => json(await send('GET', path, viewer), 200);
    const self = await view(traveler);
    expect(self).toMatchObject({
      viewer_id: traveler.id,
      profile: { bio },
      overview: { trips: { created: 1 }, level: { code: 'novice' }, achievements: expect.any(Array) },
    });
    expect(self).not.toHaveProperty('presence');
    const restricted = {
      viewer_id: stranger.id,
      profile: { bio: null },
      overview: { trips: null, achievements: null, level: null },
    };
    const beforeFriendship = await view(stranger);
    expect(beforeFriendship).toMatchObject({ ...restricted, presence: 'online' });
    await identityPool.query('UPDATE identity.sessions SET last_active_at = now() - interval \'4 minutes\' WHERE user_id = $1', [traveler.id]);
    expect(await view(stranger)).toMatchObject({ ...restricted, presence: 'offline' });
    expect((await send('GET', '/me/overview', traveler)).status).toBe(200);
    const social = server.app.get(SocialDatabase);
    const { rows: [friendship] } = await social.transaction(client => client.query<{ id: string }>(
      `INSERT INTO social.friendships (first_user_id, second_user_id)
       VALUES (least($1::uuid,$2::uuid), greatest($1::uuid,$2::uuid)) RETURNING id`, [traveler.id, stranger.id],
    ));
    const publicProfile = await json(await send('GET', userPath), 200);
    expect(publicProfile).toMatchObject({ bio: null });
    expect(publicProfile).not.toHaveProperty('presence');
    const publicOverview = await json(await send('GET', userPath + '/overview'), 200);
    expect(publicOverview).toMatchObject({ trips: null, achievements: null });
    expect(publicOverview).not.toHaveProperty('presence');
    const response = await send('GET', path, stranger);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('vary')).toBe('Cookie');
    expect(await json(response, 200)).toMatchObject({
      viewer_id: stranger.id,
      presence: 'online',
      profile: { bio },
      overview: { trips: { created: 0 }, level: null, achievements: null },
    });
    await identityPool.query('UPDATE identity.sessions SET last_active_at = now() - interval \'4 minutes\' WHERE user_id = $1', [traveler.id]);
    expect(await view(stranger)).toMatchObject({ presence: 'offline' });
    expect((await send('GET', '/me/overview', traveler)).status).toBe(200);
    expect(await view(stranger)).toMatchObject({ presence: 'online' });
    const identity = server.app.get(IdentityService);
    const activeTravelers = identity.activeTravelers.bind(identity);
    const presence = vi.spyOn(identity, 'activeTravelers').mockImplementation(async (ids) => {
      const online = await activeTravelers(ids);
      if (ids.includes(traveler.id)) {
        await social.transaction(client => client.query('UPDATE social.friendships SET ended_at = now() WHERE id = $1', [friendship!.id]));
      }
      return online;
    });
    try {
      const revoked = await view(stranger);
      expect(revoked).toMatchObject({ ...restricted, presence: 'online' });
    }
    finally {
      presence.mockRestore();
    }
    expect(await view(stranger)).toMatchObject(restricted);
    const blockTarget = vi.spyOn(identity, 'activeTravelers').mockImplementationOnce(async (ids) => {
      expect(ids).toEqual([traveler.id]);
      const online = await activeTravelers(ids);
      await identityPool.query('UPDATE identity.users SET status = \'blocked\' WHERE id = $1', [traveler.id]);
      return online;
    });
    try {
      expect((await send('GET', path, stranger)).status).toBe(404);
    }
    finally {
      blockTarget.mockRestore();
    }
    expect((await send('GET', path, stranger)).status).toBe(404);
    await identityPool.query('UPDATE identity.users SET status = \'blocked\' WHERE id = $1', [stranger.id]);
    expect((await send('GET', path, stranger)).status).toBe(401);
  });

  it('AT-22 counts ten private journeys once across route revisions', async () => {
    const traveler = await actor();
    let lastRoute: Route | undefined;
    for (let i = 0; i < 10; i++) {
      const created = await trip(traveler);
      lastRoute = await json<Route>(await send('PUT', routePath(created), traveler, draftBody([positions[0], positions[1]], ['foot'])), 200);
    }
    await json(await send('PUT', '/routes/' + lastRoute!.route_id, traveler, draftBody([positions[0], positions[2]], ['foot'], lastRoute!.route_revision_id)), 200);
    await trip(traveler);
    const expected = {
      group: 'cartography',
      progress: 10,
      earned: [{ code: 'cartographer_1', threshold: 1 }, { code: 'cartographer_2', threshold: 10 }],
      next: { code: 'cartographer_3', threshold: 50 },
    };
    type Data = { achievements: typeof expected[] };
    const results = await Promise.all([1, 2].map(async () => json<Data>(await send('GET', '/me/overview', traveler), 200)));
    expect(results.map(data => data.achievements.find(group => group.group === 'cartography'))).toEqual([expected, expected]);
  }, 30_000);

  it('AT-24 preserves both independent finishes and one expert grade after simultaneous confirmations', async () => {
    const traveler = await actor();
    const db = server.app.get(TravelDatabase);
    const confirmations = server.app.get(ProfileTrips);
    const editor = { userId: traveler.id, confirmSession: async () => {} };
    const ids = Array.from({ length: 100 }, () => randomUUID());
    await db.transaction(async (client) => {
      await client.query(`INSERT INTO travel.trips (id, owner_user_id, created_by_user_id, title, lifecycle)
        SELECT id, $2, $2, 'Тестовое завершение', 'completed' FROM unnest($1::uuid[]) id`, [ids, traveler.id]);
      await client.query(`INSERT INTO travel.trip_participants(trip_id,user_id) SELECT id,$2 FROM unnest($1::uuid[]) id`, [ids.slice(0, 98), traveler.id]);
      await client.query(`INSERT INTO travel.trip_completions(trip_id,participant_id,participant_entry_id,organizer_id)
        SELECT trip_id,user_id,id,user_id FROM travel.trip_participants WHERE user_id = $1`, [traveler.id]);
    });
    const before = await json<{ level: { completed: number } }>(await send('GET', '/me/overview', traveler), 200);
    expect(before.level).toMatchObject({ code: 'pro', completed: 98, next_at: 100 });
    await Promise.all([ids[98]!, ids[99]!, ids[99]!].map(id => confirmations.confirmCompletion(editor, id)));
    const reads = await Promise.all([1, 2].map(async () => json<{ level: { code: string }; achievements: { group: string; earned: { code: string }[] }[] }>(
      await send('GET', '/me/overview', traveler), 200,
    )));
    for (const data of reads) {
      expect(data.level).toEqual({ code: 'expert', completed: 100, next_at: null });
      expect(data.achievements.find(group => group.group === 'travel')?.earned.filter(grade => grade.code === 'on_the_road_4')).toHaveLength(1);
    }
    const social = server.app.get(SocialDatabase);
    const awards = await social.transaction(client => client.query(
      'SELECT code FROM social.earned_grades WHERE user_id = $1 AND code = \'on_the_road_4\'', [traveler.id],
    ));
    expect(awards.rowCount).toBe(1);
  }, 30_000);

  it('AT-17 serves a single pinned snapshot until explicit republication, even after a retry', async () => {
    const { draft, path, card, route } = await prepareTrip(undefined, positions[0], undefined, 'Легко', 'bicycle');
    const firstDraft = await json<Page>(await send('GET', '/me/trips?query=' + draft.trip_id + '&status=draft', owner), 200);
    expect(firstDraft.items).toMatchObject([{ publication_id: null, trip_type: 'bicycle' }]);
    expect((await send('GET', card)).status).toBe(404);
    const key = randomUUID();
    const body = manifest(draft, route);
    const first = await publish(path, body, key);
    const replay = await json<Operation>(await send('POST', `${path}/publish`, owner, body, { key }), 200);
    expect(replay).toEqual(first);
    const initial = await json<Card>(await send('GET', card), 200);
    const publishedMetrics = { trip_type: 'bicycle', route_count: 1, total_distance_m: route.tracks[0]!.distance_m };
    expect(initial).toMatchObject(publishedMetrics);
    expect(initial).toMatchObject({ start: positions[0], days: [{ legs: [{ transport_mode: 'bicycle', distance_m: expect.any(Number) }] }] });
    expect(initial).toMatchObject({
      publication_id: first.publication_id,
      organizer: { id: owner.id, display_name: expect.any(String) },
      free_capacity: 4,
      trip_type: 'bicycle',
      day_count: 1,
    });
    const current = await json<Draft>(await send('GET', `${path}/draft`, owner), 200);
    expect(current).toMatchObject({ published_manifest: { trip_revision_id: current.trip_revision_id, routes: body.routes, poi_count: 0 } });
    const nextTitle = `Новая поездка ${draft.trip_id}`;
    const changed = await json<Draft>(await send('PATCH', path, owner, {
      trip_revision_id: current.trip_revision_id,
      title: nextTitle,
    }), 200);
    expect(changed).toMatchObject({ published_manifest: { trip_revision_id: current.trip_revision_id } });
    const replacement = draftBody([positions[0], positions[3]], ['foot'], route.route_revision_id);
    const latest = await json<Route>(await send('PUT', routePath(draft), owner, {
      ...replacement,
      points: replacement.points.map((point, index) => ({ ...point, name: index ? 'Вид на реку' : 'Пристань' })),
      tracks: replacement.tracks.map(track => ({ ...track, name: 'Набережная' })),
    }), 200);
    expect(await json<Card>(await send('GET', card), 200)).toEqual(initial);
    const workingMetrics = { trip_type: 'foot', route_count: 1, total_distance_m: latest.tracks[0]!.distance_m };
    expect(workingMetrics.total_distance_m).not.toBe(publishedMetrics.total_distance_m);
    const ownCard = await json<Page>(await send('GET', '/me/trips?query=' + draft.trip_id, owner), 200);
    expect(ownCard.items).toMatchObject([workingMetrics]);
    const guestCards = await json<Page>(await send('GET', '/catalog/trips?q=' + draft.trip_id), 200);
    expect(guestCards.items).toMatchObject([publishedMetrics]);
    const second = await publish(path, manifest(changed, latest));
    const updated = await json<Card>(await send('GET', card), 200);
    expect(updated).toMatchObject({ days: [{ legs: [{ name: 'Набережная', start_name: 'Пристань', end_name: 'Вид на реку' }] }] });
    expect(updated).toMatchObject({ title: nextTitle, publication_id: second.publication_id });
    expect(updated.days[0]!.lines[0]!.coordinates.at(-1)).toEqual([positions[3].lon, positions[3].lat]);
    const filters = new URLSearchParams({
      q: nextTitle.toUpperCase(),
      trip_type: 'car,foot',
      start_date: '2026-12-05',
      end_date: '2026-12-06',
      difficulty: 'Легко',
      bbox: '84,56,85,57',
    });
    const page = await json<Page>(await send('GET', `${publicPath}?${filters}`), 200);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ trip_id: draft.trip_id, publication_id: second.publication_id, start: positions[0] });
    filters.set('near', '84.94,56.48');
    filters.set('radius_km', '0.1');
    expect((await json<Page>(await send('GET', `${publicPath}?${filters}`), 200)).items[0]).toMatchObject({ distance_m: 0, ...workingMetrics });
    filters.set('near', '85.94,57.48');
    expect((await json<Page>(await send('GET', `${publicPath}?${filters}`), 200)).items).toHaveLength(0);
    filters.delete('near');
    filters.delete('radius_km');
    filters.set('trip_type', 'car');
    expect((await json<Page>(await send('GET', `${publicPath}?${filters}`), 200)).items).toHaveLength(0);
  }, 30_000);

  it('copies a day from the owner editor without changing its published snapshot', async () => {
    const { draft, path, card, route } = await prepareTrip();
    const publication = await publish(path, manifest(draft, route));
    const original = await json<Card>(await send('GET', card), 200);
    const source = await json<Draft>(await send('GET', `${path}/draft`, owner), 200);
    const body = { trip_revision_id: source.trip_revision_id, route_revision_id: route.route_revision_id, include_photos: false };
    const endpoint = `${routePath(source)}/copy`;
    expect((await send('POST', endpoint, visitor, body)).status).toBe(404);
    const copy = await json<{ trip_id: string; route_id: string }>(await send('POST', endpoint, owner, body), 201);
    const copied = await json<Draft>(await send('GET', `/trips/${copy.trip_id}/draft`, owner), 200);
    expect(copied.publication_id).toBeNull();
    expect(copied.days).toMatchObject([{ route_id: copy.route_id }]);
    expect((await send('GET', `/catalog/trips/${copy.trip_id}`)).status).toBe(404);
    expect(await json<Card>(await send('GET', card), 200)).toEqual(original);
    expect((await json<Draft>(await send('GET', `${path}/draft`, owner), 200)).publication_id).toBe(publication.publication_id);
  }, 30_000);

  it('keeps the active public route revision when elevation is calculated for its draft', async () => {
    const { draft, path, card, route } = await prepareTrip();
    const first = await publish(path, manifest(draft, route));
    const originalPath = routeReadPaths(card, route, first.publication_id!).exact;
    const original = await json(await send('GET', originalPath), 200);
    const distance = route.tracks[0]!.distance_m;
    const elevation = vi.spyOn(server.app.get(GeoProviders), 'elevation').mockResolvedValue({
      source: 'copernicus-dem-glo-30-public',
      version: 'publication-fixture',
      vertical_datum: 'EGM2008',
      method: 'wgs84-30m-bilinear-median3-v1',
      covered_distance_m: distance,
      ascent_m: 5,
      descent_m: 0,
      min_elevation_m: 100,
      max_elevation_m: 105,
      profile: [{ distance_m: 0, elevation_m: 100 }, { distance_m: distance, elevation_m: 105 }],
    });
    try {
      const recalc = await json<Route>(await send('POST', `${routePath(draft)}/recalculate-elevation`, owner, {
        route_revision_id: route.route_revision_id,
      }), 200);
      expect(recalc.route_revision_id).not.toBe(route.route_revision_id);
      expect(recalc.tracks[0]).toMatchObject({ geometry: route.tracks[0]!.geometry, elevation_profile: { version: 'publication-fixture' } });
      expect(await json(await send('GET', originalPath), 200)).toEqual(original);
      const active = await json<Draft>(await send('GET', `${path}/draft`, owner), 200);
      expect(active.publication_id).toBe(first.publication_id);
      const next = await publish(path, manifest(active, recalc));
      expect(await json(await send('GET', routeReadPaths(card, recalc, next.publication_id!).exact), 200))
        .toMatchObject({ route_revision_id: recalc.route_revision_id, geometry: route.tracks[0]!.geometry });
    }
    finally {
      elevation.mockRestore();
    }
  }, 30_000);

  it('serves a complete small route and extracts exact tracks only from the active publication', async () => {
    const { draft, path, card, route } = await prepareTrip();
    const first = await publish(path, manifest(draft, route));
    const original = routeReadPaths(card, route, first.publication_id!);
    const view = await send('GET', card + '/route-view');
    expect(view.headers.get('cache-control')).toBe('no-store');
    expect(await json(view, 200)).toEqual({ mode: 'complete', trip: await json(await send('GET', card), 200) });

    const active = await json<Draft>(await send('GET', `${path}/draft`, owner), 200);
    const replaced = await json<Route>(await send('PUT', routePath(active), owner, draftBody([positions[0], positions[3]], ['foot'], route.route_revision_id)), 200);
    const exact = await send('GET', original.exact);
    expect(exact.headers.get('cache-control')).toBe('no-store');
    expect(await json(exact, 200)).toEqual({
      publication_id: first.publication_id,
      route_revision_id: route.route_revision_id,
      route_id: route.route_id,
      track_id: route.tracks[0]!.track_id,
      geometry: route.tracks[0]!.geometry,
      distance_m: route.tracks[0]!.distance_m,
      transport_mode: route.tracks[0]!.transport_mode,
    });
    const next = await publish(path, manifest(active, replaced));
    for (const endpoint of Object.values(original)) {
      expect(await json(await send('GET', endpoint), 404)).toMatchObject({ code: 'NOT_FOUND' });
      expect(await json(await send('GET', endpoint.replace(first.publication_id!, next.publication_id!)), 404)).toMatchObject({ code: 'NOT_FOUND' });
    }
    const latest = routeReadPaths(card, replaced, next.publication_id!);
    expect(await json(await send('GET', latest.exact), 200)).toMatchObject({ publication_id: next.publication_id, geometry: replaced.tracks[0]!.geometry });
    expect(await json(await send('GET', latest.exact.replace(replaced.tracks[0]!.track_id, randomUUID())), 404)).toMatchObject({ code: 'NOT_FOUND' });
    const travel = server.app.get(PublicCatalog);
    const confirm = travel.confirm.bind(travel);
    const racing = vi.spyOn(travel, 'confirm').mockImplementation(async (candidates) => {
      const result = await confirm(candidates);
      for (const row of result.values()) {
        row.access_generation = String(BigInt(row.access_generation) + 1n);
      }
      return result;
    });
    try {
      expect(await json(await send('GET', latest.geometry), 503)).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
      expect(racing).toHaveBeenCalledTimes(2);
    }
    finally {
      racing.mockRestore();
    }
    expect((await send('GET', latest.geometry)).status).toBe(200);
  }, 20_000);

  it('rechecks Travel when a concurrent publication change releases the hold before Geo reads', async () => {
    const { draft, path, card, route } = await prepareTrip();
    await publish(path, manifest(draft, route));
    const active = await json<Draft>(await send('GET', path + '/draft', owner), 200);
    const replacement = await json<Route>(await send('PUT', routePath(active), owner, draftBody(
      [positions[0], positions[3]], ['foot'], route.route_revision_id,
    )), 200);
    const geo = server.app.get(GeoPublicationService);
    const view = geo.readRouteView.bind(geo);
    let updated: Operation | undefined;
    const republish = vi.spyOn(geo, 'readRouteView').mockImplementationOnce(async (scope) => {
      updated = await publish(path, manifest(active, replacement));
      await geo.release(scope.operationId, draft.trip_id);
      return view(scope);
    });
    try {
      const response = await json<{ trip: Card }>(await send('GET', card + '/route-view'), 200);
      expect(updated?.publication_id).toBeTruthy();
      expect(response.trip.publication_id).toBe(updated?.publication_id);
      expect(republish).toHaveBeenCalledTimes(2);
    }
    finally {
      republish.mockRestore();
    }

    const published = await json<Draft>(await send('GET', path + '/draft', owner), 200);
    const { geometry } = routeReadPaths(card, replacement, updated!.publication_id!);
    const packet = geo.readRouteGeometry.bind(geo);
    const withdraw = vi.spyOn(geo, 'readRouteGeometry').mockImplementationOnce(async (scope, ...args) => {
      await json(await send('POST', path + '/unpublish', owner, {
        trip_revision_id: published.trip_revision_id,
        publication_id: updated!.publication_id,
      }), 200);
      await geo.release(scope.operationId, draft.trip_id);
      return packet(scope, ...args);
    });
    try {
      expect(await json(await send('GET', geometry), 404)).toMatchObject({ code: 'NOT_FOUND' });
      expect(withdraw).toHaveBeenCalledTimes(1);
    }
    finally {
      withdraw.mockRestore();
    }
  }, 30_000);

  it('publishes the meeting using the first day date when the first point specifies only local time and timezone', async () => {
    const { draft, path, card, route } = await prepareTrip();
    const calendar = await json<Draft>(await send('PATCH', path, owner, {
      trip_revision_id: draft.trip_revision_id,
      start_date: '2080-12-30',
      end_date: '2081-01-02',
    }), 200);
    const withFirstDayDate = await json<Draft>(await send('PATCH', `/days/${calendar.days[0]!.day_id}`, owner, {
      trip_revision_id: calendar.trip_revision_id,
      local_date: '2080-12-31',
    }), 200);
    const withSecondDay = await json<Draft>(await send('POST', `${path}/days`, owner, {
      trip_revision_id: withFirstDayDate.trip_revision_id,
      local_date: '2081-01-01',
    }), 201);
    const configured = await json<Draft>(await send('PUT', `/days/${withSecondDay.days[1]!.day_id}/route`, owner, {
      trip_revision_id: withSecondDay.trip_revision_id,
    }), 200);
    const schedule = { local_date: null, local_time: '23:30', timezone: 'Asia/Tomsk' };
    const target = { kind: 'point', id: route.points[0]!.point_id };
    const routeUrl = routePath(configured);
    const command = {
      route_revision_id: route.route_revision_id,
      target,
      changes: { schedule: { ...schedule, local_time: '23:30:00' } },
    };
    const key = randomUUID();
    const edited = await json<{ route_revision_id: string }>(await send('PATCH', routeUrl, owner, command, { key }), 200);
    expect(edited).toMatchObject({ target, changes: { schedule } });
    expect(edited.route_revision_id).not.toBe(route.route_revision_id);
    expect(await json(await send('PATCH', routeUrl, owner, command, { key }), 200)).toEqual(edited);
    expect(await json(await send('PATCH', routeUrl, owner, { ...command, changes: { schedule: null } }, { key }), 409))
      .toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    const readRoute = () => send('GET', routeUrl, owner).then(response => json<Route>(response, 200));
    expect((await readRoute()).points[0]).toMatchObject({ schedule });

    const firstRoute = await json<Route>(await send('PUT', routeUrl, owner, {
      route_revision_id: edited.route_revision_id,
      points: route.points.map(({ point_id, position }, index) => ({
        point_id,
        position,
        ...(index === 1 ? { schedule: { ...schedule, local_time: '01:00' } } : {}),
      })),
      tracks: route.tracks.map(({ track_id, transport_mode, build_mode }) => ({ track_id, transport_mode, build_mode })),
    }), 200);
    expect(firstRoute.points[0]).toMatchObject({ schedule });
    const secondRouteBody = draftBody([positions[1], positions[3]], ['foot']);
    const secondRoute = await json<Route>(await send('PUT', `/routes/${configured.days[1]!.route_id}`, owner, {
      ...secondRouteBody,
      points: [{ ...secondRouteBody.points[0], schedule: { ...schedule, local_time: '08:00' } }, secondRouteBody.points[1]],
    }), 200);
    const publication = (draft: Draft, firstRevision: string) => publish(path, {
      ...manifest(draft, firstRoute),
      routes: [
        { day_id: draft.days[0]!.day_id, route_id: firstRoute.route_id, route_revision_id: firstRevision },
        { day_id: draft.days[1]!.day_id, route_id: secondRoute.route_id, route_revision_id: secondRoute.route_revision_id },
      ],
    });
    const operation = await publication(configured, firstRoute.route_revision_id);
    const publishedMeeting = {
      start_date: '2080-12-30',
      end_date: '2081-01-02',
      meeting: { at: '2080-12-31T16:30:00.000Z', timezone: 'Asia/Tomsk' },
    };
    const readCard = () => send('GET', card).then(response => json<Card>(response, 200));
    const initial = await readCard();
    expect(initial).toMatchObject({
      publication_id: operation.publication_id,
      ...publishedMeeting,
    });
    const automaticSchedule = await server.app.get(TravelDatabase).transaction(client => client.query(
      'SELECT starts_at, ends_at FROM travel.automatic_trip_schedule WHERE trip_id = $1',
      [draft.trip_id],
    ));
    expect(automaticSchedule.rows).toEqual([{
      starts_at: new Date(publishedMeeting.meeting.at),
      ends_at: new Date('2081-01-02T17:00:00.000Z'),
    }]);
    expect(initial.days[0]).toMatchObject({ position: 1, local_date: '2080-12-31' });
    expect(await json(await send('GET', `${card}/route-view`), 200)).toMatchObject({ trip: publishedMeeting });
    const invite = await json<OwnerInvitation>(await send('POST', `${path}/invitation`, owner, {}), 200);
    expect(invite.invitation_id).toEqual(expect.any(String));
    const invitation = `/trip-invitations/${invite.invitation_id}`;
    expect(await json(await send('GET', invitation, visitor), 200)).toMatchObject({ ...publishedMeeting, viewer_id: visitor.id });
    const summary = await json<Page>(await send('GET', `${publicPath}?q=${draft.trip_id}`), 200);
    expect(summary.items).toEqual([expect.objectContaining({ trip_id: draft.trip_id })]);
    expect(summary.items[0]).not.toHaveProperty('meeting');
    expect(JSON.stringify(initial.days)).not.toContain('"schedule":');

    const cleared = await json<{ route_revision_id: string }>(await send('PATCH', routeUrl, owner, {
      ...command,
      route_revision_id: firstRoute.route_revision_id,
      changes: { schedule: null },
    }), 200);
    expect(cleared).toMatchObject({ target, changes: { schedule: null } });
    expect((await readRoute()).points[0]).not.toHaveProperty('schedule');
    expect(await readCard()).toEqual(initial);
    expect(await json(await send('GET', invitation), 200)).toMatchObject(publishedMeeting);
    const publicationDraft = await json<Draft>(await send('GET', `${path}/draft`, owner), 200);
    const refreshed = await publication(publicationDraft, cleared.route_revision_id);
    const updated = await readCard();
    expect(updated).toMatchObject({ publication_id: refreshed.publication_id });
    expect(updated).not.toHaveProperty('meeting');
    expect(await json(await send('GET', invitation), 200)).not.toHaveProperty('meeting');
    const current = await json<Draft>(await send('GET', `${path}/draft`, owner), 200);
    await json(await send('POST', `${path}/unpublish`, owner, {
      trip_revision_id: current.trip_revision_id,
      publication_id: refreshed.publication_id,
    }), 200);
    expect((await send('GET', card, visitor)).status).toBe(404);
    expect((await send('GET', invitation, visitor)).status).toBe(404);
  }, 30_000);

  it('keeps the meeting private when visibility changes and rejects a schedule for a track', async () => {
    const { draft, path, card, route } = await prepareTrip();
    const planned = await json<Draft>(await send('PATCH', path, owner, {
      trip_revision_id: draft.trip_revision_id,
      start_date: '2080-07-01',
      end_date: '2080-07-03',
    }), 200);
    const schedule = { local_date: '2080-07-02', local_time: '00:15', timezone: 'Asia/Tomsk' };
    const routeUrl = routePath(planned);
    expect(await json(await send('PATCH', routeUrl, owner, {
      route_revision_id: route.route_revision_id,
      target: { kind: 'track', id: route.tracks[0]!.track_id },
      changes: { schedule },
    }), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    for (const invalid of [
      { ...schedule, timezone: 'Europe/Unknown' },
      { ...schedule, local_date: '2080-02-31' },
      { ...schedule, local_time: '24:01' },
    ]) {
      expect(await json(await send('PATCH', routeUrl, owner, {
        route_revision_id: route.route_revision_id,
        target: { kind: 'point', id: route.points[0]!.point_id },
        changes: { schedule: invalid },
      }), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    }
    const saved = await json<{ route_revision_id: string }>(await send('PATCH', routeUrl, owner, {
      route_revision_id: route.route_revision_id,
      target: { kind: 'point', id: route.points[0]!.point_id },
      changes: { schedule },
    }), 200);
    await publish(path, manifest(planned, { ...route, route_revision_id: saved.route_revision_id }));
    const { invitation_id } = await json<OwnerInvitation>(await send('POST', `${path}/invitation`, owner, {}), 200);
    expect(invitation_id).toEqual(expect.any(String));
    const invitation = `/trip-invitations/${invitation_id}`;
    const publishedMeeting = {
      start_date: '2080-07-01',
      end_date: '2080-07-03',
      meeting: { at: '2080-07-01T17:15:00.000Z', timezone: 'Asia/Tomsk' },
    };
    expect(await json(await send('GET', card, visitor), 200)).toMatchObject(publishedMeeting);
    expect(await json(await send('GET', invitation, visitor), 200)).toMatchObject(publishedMeeting);
    const current = await json<Draft>(await send('GET', `${path}/draft`, owner), 200);
    await json(await send('PATCH', path, owner, {
      trip_revision_id: current.trip_revision_id,
      visibility: 'private',
    }), 200);
    for (const url of [card, `${card}/route-view`, invitation, routeUrl]) {
      expect(await json(await send('GET', url, visitor), 404)).toMatchObject({ code: 'NOT_FOUND' });
    }
  }, 30_000);

  it.each([
    { day: '2030-03-10', time: '02:30' },
    { day: '2030-11-03', time: '01:30' },
  ])('keeps calendar dates without inventing a meeting at the time change on $day', async ({ day, time }) => {
    const { draft, path, card, route } = await prepareTrip();
    const planned = await json<Draft>(await send('PATCH', path, owner, {
      trip_revision_id: draft.trip_revision_id,
      start_date: day,
      end_date: null,
    }), 200);
    const saved = await json<{ route_revision_id: string }>(await send('PATCH', routePath(planned), owner, {
      route_revision_id: route.route_revision_id,
      target: { kind: 'point', id: route.points[0]!.point_id },
      changes: { schedule: { local_date: day, local_time: time, timezone: 'America/New_York' } },
    }), 200);
    await publish(path, manifest(planned, { ...route, route_revision_id: saved.route_revision_id }));
    const detail = await json(await send('GET', card), 200);
    expect(detail).toMatchObject({ start_date: day, end_date: null });
    expect(detail).not.toHaveProperty('meeting');
  }, 20_000);

  it('rechecks a restricted second day before serving any geometry from a large publication', async () => {
    const linked = await createPoi(owner, 'global');
    const linkedVersion = await approve(linked);
    const { draft, path, card, route } = await prepareTrip();
    expect((await send('PUT', `${path}/pois/${linked.poi_id}`, owner)).status).toBe(204);
    const withSecondDay = await json<Draft>(await send('POST', `${path}/days`, owner, {
      trip_revision_id: draft.trip_revision_id,
      local_date: '2026-12-02',
      description: 'Обратный путь',
    }), 201);
    const configured = await json<Draft>(await send('PUT', `/days/${withSecondDay.days[1]!.day_id}/route`, owner, { trip_revision_id: withSecondDay.trip_revision_id }), 200);
    const secondBody = draftBody([positions[0], positions[2]], ['foot']);
    const secondRoute = await json<Route>(await send('PUT', `/routes/${configured.days[1]!.route_id}`, owner, {
      ...secondBody,
      points: [{ position: positions[0], poi_id: linked.poi_id }, secondBody.points[1]],
    }), 200);
    const bigPoints = Array.from({ length: 501 }, (_, index) => ({ lat: 56.48, lon: (8494000 + index) / 100000 }));
    const firstRoute = await json<Route>(await send('PUT', routePath(draft), owner, {
      ...draftBody(bigPoints, Array.from({ length: 500 }, () => 'foot'), route.route_revision_id),
      points: bigPoints.map((position, index) => index === 0 ? { position, name: 'Начало первого дня' } : { position }),
    }), 200);
    const published = await publish(path, {
      ...manifest(configured, firstRoute),
      routes: [firstRoute, secondRoute].map((dayRoute, index) => ({
        day_id: configured.days[index]!.day_id,
        route_id: dayRoute.route_id,
        route_revision_id: dayRoute.route_revision_id,
      })),
    });
    const view = card + '/route-view';
    const { scheme, geometry, exact } = routeReadPaths(card, firstRoute, published.publication_id!);
    expect(await json(await send('GET', view), 200)).toMatchObject({
      mode: 'viewport',
      trip: {
        publication_id: published.publication_id,
        days: [firstRoute, secondRoute].map((dayRoute, index) => ({
          route_id: dayRoute.route_id,
          route_revision_id: dayRoute.route_revision_id,
          position: index + 1,
          start: [positions[0].lon, positions[0].lat],
          overview: expect.arrayContaining([expect.objectContaining({ type: 'LineString' })]),
        })),
      },
    });
    const pinned = { publication_id: published.publication_id, route_id: firstRoute.route_id, route_revision_id: firstRoute.route_revision_id };
    expect(await json(await send('GET', scheme), 200)).toMatchObject({
      ...pinned,
      points: expect.arrayContaining([{ point_id: firstRoute.points[0]!.point_id, name: 'Начало первого дня', position: [84.94, 56.48] }]),
      tracks: expect.arrayContaining([expect.objectContaining({ track_id: firstRoute.tracks[0]!.track_id, start_point_id: firstRoute.points[0]!.point_id })]),
    });
    const visible = await send('GET', geometry);
    expect(visible.headers.get('cache-control')).toBe('no-store');
    type ViewportPage = { tracks: unknown[]; coverage: number[]; next_cursor: string | null };
    const page = await json<ViewportPage>(visible, 200);
    const pages = [page];
    const geometryReads = [geometry];
    let cursor = page.next_cursor;
    expect(cursor).not.toBeNull();
    while (cursor) {
      expect(pages.length).toBeLessThan(10);
      const next = geometry + '&cursor=' + cursor;
      geometryReads.push(next);
      const packet = await json<ViewportPage>(await send('GET', next), 200);
      pages.push(packet);
      cursor = packet.next_cursor;
    }
    for (const [index, packet] of pages.entries()) {
      expect(packet).toMatchObject({ ...pinned, coverage: page.coverage });
      expect(Buffer.byteLength(JSON.stringify(packet))).toBeLessThanOrEqual(32 * 1024);
      expect(await json(await send('GET', geometryReads[index]!), 200)).toEqual(packet);
    }
    const visibleTracks = pages.flatMap(packet => packet.tracks);
    expect(visibleTracks.length).toBeGreaterThan(0);
    expect(visibleTracks.length).toBeLessThan(firstRoute.tracks.length);
    const inBounds = (bounds: string) => geometry.replace(/bbox=[^&]+/, `bbox=${bounds}`);
    expect(await json(await send('GET', inBounds('179,56.47,-179,56.49')), 200)).toMatchObject({
      ...pinned,
      points: [],
      tracks: [],
      next_cursor: null,
    });
    const mismatchedCursor = geometryReads[1]!.replace('zoom=16.5', 'zoom=17');
    for (const invalid of [inBounds('180,56.47,-180,56.49'), inBounds('84,56,85,56'), inBounds('84,56,85,Infinity'), geometry + '&zoom=16', geometry + '&cursor=!', mismatchedCursor]) {
      expect(await json(await send('GET', invalid), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    }
    expect((await send('GET', exact)).status).toBe(200);
    await json(await send('PATCH', `/pois/${linked.poi_id}/visibility`, owner, {
      poi_revision_id: linkedVersion.poi_revision_id,
      visibility: 'private',
    }), 200);
    for (const endpoint of [view, scheme, exact, ...geometryReads]) {
      const denied = await send('GET', endpoint, owner);
      expect(denied.headers.get('cache-control')).toBe('no-store');
      expect(await json(denied, 404)).toMatchObject({ code: 'NOT_FOUND' });
    }
  }, 30_000);

  it('publishes the cover and packing list together and keeps their draft changes private', async () => {
    const { path, card, draft, route } = await prepareTrip();
    const cover = await tripCover('webp');
    const equipment = [{ label: 'Фонарь', required: true }];
    const withCover = await json<Draft>(await send('PATCH', path, owner, { trip_revision_id: draft.trip_revision_id, cover, equipment }), 200);
    const imagePath = `${card}/covers/${withCover.cover_id}`;
    await problem(await send('GET', imagePath), 'GET', publicCoverPath, 404, 'NOT_FOUND');
    await publish(path, manifest(withCover, route));
    expect(await json<Card>(await send('GET', card), 200)).toMatchObject({ cover_id: withCover.cover_id, equipment });
    const visible = await send('GET', imagePath);
    expect(visible.status).toBe(200);
    expect(visible.headers.get('cache-control')).toContain('no-store');
    expect(visible.headers.get('x-content-type-options')).toBe('nosniff');
    expect(visible.headers.get('content-type')).toBe('image/webp');
    expect(Buffer.from(await visible.arrayBuffer()).toString('base64')).toBe(cover.data_base64);
    const current = await json<Draft>(await send('GET', path + '/draft', owner), 200);
    const cleared = await json<Draft>(await send('PATCH', path, owner, { trip_revision_id: current.trip_revision_id, cover: null, equipment: [] }), 200);
    expect((await send('GET', imagePath)).status).toBe(200);
    expect(await json<Card>(await send('GET', card), 200)).toMatchObject({ cover_id: withCover.cover_id, equipment });
    await publish(path, manifest(cleared, route));
    expect((await send('GET', imagePath)).status).toBe(404);
    expect(await json<Card>(await send('GET', card), 200)).toMatchObject({ cover_id: null, equipment: [] });
  }, 30_000);

  it('loads system dictionaries and filters published starts within regional borders and legacy difficulty labels', async () => {
    type Option = { value: string; label: string };
    const options = await json<{ regions: Option[]; difficulties: Option[] }>(await send('GET', optionsPath), 200);
    expect(options.regions).toContainEqual({ value: 'RU-TOM', label: 'Томская область' });
    expect(options.difficulties.map(level => level.value)).toEqual(['easy', 'moderate', 'hard', 'other']);
    const query = randomUUID();
    const kolpashevo = await prepareTrip(undefined, { lon: 82.9, lat: 58.31 }, query + ' Колпашево', 'ЛЁГКАЯ');
    const novosibirsk = await prepareTrip(undefined, { lon: 82.92, lat: 55.03 }, query + ' Новосибирск', 'Для опытных туристов');
    await publish(kolpashevo.path, manifest(kolpashevo.draft, kolpashevo.route));
    await publish(novosibirsk.path, manifest(novosibirsk.draft, novosibirsk.route));
    const items = async (filters: Record<string, string>) => {
      const page = await json<Page>(await send('GET', publicPath + '?' + new URLSearchParams({ q: query, ...filters })), 200);
      return page.items.map(item => item.trip_id);
    };
    expect(await items({ region: 'RU-TOM', difficulty: 'easy' })).toEqual([kolpashevo.draft.trip_id]);
    expect(await items({ region: 'RU-NVS', difficulty: 'other' })).toEqual([novosibirsk.draft.trip_id]);
    expect(await items({ difficulty: 'Для опытных туристов' })).toEqual([novosibirsk.draft.trip_id]);
    expect(await items({ region: 'ZZ-ZZZ' })).toEqual([]);
    await problem(await send('GET', publicPath + '?region=Tomsk'), 'GET', publicPath, 400, 'INVALID_REQUEST');
  }, 30_000);

  it('paginates by distance from the first day and binds cursors to the original location', async () => {
    const search = randomUUID();
    const first = await prepareTrip(undefined, positions[0], search + ' А');
    const last = await prepareTrip(undefined, positions[3], search + ' Б');
    await publish(first.path, manifest(first.draft, first.route));
    await publish(last.path, manifest(last.draft, last.route));
    const filter = new URLSearchParams({
      q: search,
      near: '84.94,56.48',
      radius_km: '10',
      limit: '1',
    });
    const one = await json<Page>(await send('GET', publicPath + '?' + filter), 200);
    expect(one.items).toHaveLength(1);
    expect(one.items[0]).toMatchObject({ distance_m: 0, trip_id: first.draft.trip_id });
    expect(one.next_cursor).toBeTruthy();
    filter.set('cursor', one.next_cursor!);
    const two = await json<Page>(await send('GET', publicPath + '?' + filter), 200);
    expect(two.items.map(x => x.trip_id)).toEqual([last.draft.trip_id]);
    expect(two.items[0]!.distance_m).toBeGreaterThan(0);
    expect(two.next_cursor).toBeNull();
    filter.set('near', '85.94,57.48');
    await problem(await send('GET', publicPath + '?' + filter), 'GET', publicPath, 400, 'INVALID_REQUEST');
  }, 15_000);

  it('AT-18 filters optional POIs live and hides the entire snapshot when a route reveals a revoked position', async () => {
    const linked = await createPoi(owner, 'global');
    const optional = await createPoi(visitor, 'global');
    const linkedVersion = await approve(linked);
    const optionalVersion = await approve(optional);
    const { draft, route, path, card } = await prepareTrip(linked.poi_id);
    expect((await send('PUT', `${path}/pois/${optional.poi_id}`, owner)).status).toBe(204);
    const future = await json<Draft>(await send('PATCH', path, owner, {
      trip_revision_id: draft.trip_revision_id,
      start_date: '2200-01-01',
      end_date: '2200-01-01',
      cover: await tripCover('jpeg'),
    }), 200);
    await publish(path, manifest(future, route, [optional.poi_id]));
    const coverPath = card + '/covers/' + future.cover_id;
    const favorite = '/me/favorites/' + draft.trip_id;
    const collection = (name: string) => send('GET', '/me/trips?collection=' + name + '&query=' + draft.trip_id, visitor);
    await json(await send('PUT', favorite, visitor, { saved: true }), 200);
    expect((await json<Page>(await collection('favorites'), 200)).items).toMatchObject([{ trip_id: draft.trip_id, saved: true }]);
    expect((await send('GET', coverPath)).status).toBe(200);
    expect(await json(await send('POST', path + '/applications', visitor), 200)).toEqual({ status: 'pending' });
    expect((await json<Card>(await send('GET', card), 200)).pois.map(poi => poi.poi_id)).toEqual([optional.poi_id]);
    expect((await json<Page>(await collection('participation'), 200)).items).toMatchObject([{ trip_id: draft.trip_id, participation_status: 'pending' }]);
    await json(await send('PATCH', `/pois/${optional.poi_id}/visibility`, visitor, {
      poi_revision_id: optionalVersion.poi_revision_id,
      visibility: 'private',
    }), 200);
    expect((await json<Card>(await send('GET', card), 200)).pois).toEqual([]);
    const ownDraft = await json<Draft>(await send('GET', path + '/draft', owner), 200);
    expect(ownDraft).toMatchObject({ published_manifest: { poi_count: 1 } });
    expect(JSON.stringify(ownDraft)).not.toContain(optional.poi_id);
    await json(await send('PATCH', `/pois/${linked.poi_id}/visibility`, owner, {
      poi_revision_id: linkedVersion.poi_revision_id,
      visibility: 'private',
    }), 200);
    await problem(await send('GET', coverPath), 'GET', publicCoverPath, 404, 'NOT_FOUND');
    await problem(await send('GET', card, visitor), 'GET', publicPath + '/{tripId}', 404, 'NOT_FOUND');
    await problem(await send('POST', path + '/applications', visitor), 'POST', applicationPath, 404, 'NOT_FOUND');
    expect(await json(await send('GET', participationPath + '?trip_ids=' + draft.trip_id, visitor), 200)).toEqual({
      viewer_id: visitor.id,
      trip_ids: [],
      joined_trip_ids: [],
      saved_trip_ids: [],
      owned_trip_ids: [],
    });
    expect((await json<Page>(await send('GET', `${publicPath}?q=${draft.trip_id}`), 200)).items).toHaveLength(0);
    for (const name of ['participation', 'favorites']) {
      expect((await json<Page>(await collection(name), 200)).items).toEqual([]);
    }
    expect(await json(await send('GET', favorite, visitor), 200)).toMatchObject({ saved: false });
    expect((await send('PUT', favorite, visitor, { saved: true })).status).toBe(404);
  }, 30_000);

  it('applies OD-06 to the published trip when moderation withdraws an optional marker or a route anchor', async () => {
    const anchor = await createPoi(owner, 'global');
    const marker = await createPoi(visitor, 'global');
    await approve(anchor);
    await approve(marker);
    const { card, draft, path, route } = await prepareTrip(anchor.poi_id);
    expect((await send('PUT', `${path}/pois/${marker.poi_id}`, owner)).status).toBe(204);
    await publish(path, manifest(draft, route, [marker.poi_id]));
    expect(await json<Card>(await send('GET', card), 200)).toMatchObject({ pois: [{ poi_id: marker.poi_id }] });

    async function withdraw(poiId: string, reporter: Actor) {
      const { report_revision_id } = await json<{ report_revision_id: string }>(await send('GET', `/pois/${poiId}?scope=global`), 200);
      await json(await send('POST', `/pois/${poiId}/reports`, reporter, {
        reason: 'privacy_disclosure',
        target: { kind: 'position' },
        details: 'Нужно убрать опубликованные координаты',
        report_revision_id,
      }), 201);
      const { items } = await json<{ items: { case_id: string }[] }>(await send('GET', '/poi-report-cases?state=under_review&priority=true', moderator), 200);
      expect(items).toHaveLength(1);
      const casePath = `/poi-report-cases/${items[0]!.case_id}`;
      const { case_revision_id } = await json<{ case_revision_id: string }>(await send('GET', casePath, moderator), 200);
      await json(await send('POST', `${casePath}/decisions`, moderator, {
        action: 'withdraw_publication',
        author_reason: 'privacy_disclosure',
        basis: 'Опубликованные координаты раскрывают приватное положение',
        case_revision_id,
        report_revision_id,
      }), 200);
    }

    await withdraw(marker.poi_id, owner);
    expect(await json<Card>(await send('GET', card), 200)).toMatchObject({ pois: [] });
    await withdraw(anchor.poi_id, visitor);
    await problem(await send('GET', card), 'GET', publicPath + '/{tripId}', 404, 'NOT_FOUND');
    await problem(await send('GET', card + '/route-view'), 'GET', routeViewPath, 404, 'NOT_FOUND');
  }, 30_000);

  it('AT-18/35 separates an optional marker from an exact route dependency after Geo withdraws an author', async () => {
    const author = await actor();
    const place = await createPoi(author, 'global');
    await approve(place);
    const anchored = await prepareTrip(place.poi_id);
    const optional = await prepareTrip();
    expect((await send('PUT', `${optional.path}/pois/${place.poi_id}`, owner)).status).toBe(204);
    const anchoredPublication = await publish(anchored.path, manifest(anchored.draft, anchored.route));
    await publish(optional.path, manifest(optional.draft, optional.route, [place.poi_id]));
    const exact = routeReadPaths(anchored.card, anchored.route, anchoredPublication.publication_id!).exact;
    const catalog = (item: Trip) => `${publicPath}?q=${item.trip_id}`;

    expect((await send('GET', exact)).status).toBe(200);
    expect(await json<Card>(await send('GET', optional.card), 200)).toMatchObject({ pois: [{ poi_id: place.poi_id }] });
    expect((await json<Page>(await send('GET', catalog(anchored.draft)), 200)).items.map(item => item.trip_id)).toEqual([anchored.draft.trip_id]);

    const exportApi = '/routes/{routeId}/file-export';
    const draftExport = `${routePath(anchored.draft)}/file-export?format=geojson&route_revision_id=${anchored.route.route_revision_id}`;
    expect(await json(await send('GET', draftExport, owner), 200)).toMatchObject({ contents: expect.any(String) });
    const access = server.app.get(GeoAccess);
    const routeTrip = access.routeTrip.bind(access);
    const withdrawals = server.app.get(PoiAuthorWithdrawals);
    const preview = await withdrawals.preview(author.id);
    let checks = 0;
    const permission = vi.spyOn(access, 'routeTrip').mockImplementation(async (actorId, routeId) => {
      const tripId = await routeTrip(actorId, routeId);
      if (routeId === anchored.route.route_id && ++checks === 2) {
        expect(await withdrawals.withdrawAuthorPublications(randomUUID(), author.id, preview)).toBe('committed');
      }
      return tripId;
    });
    try {
      await problem(await send('GET', draftExport, owner), 'GET', exportApi, 422, 'ROUTE_GEOMETRY_RESTRICTED');
      expect(checks).toBeGreaterThanOrEqual(2);
    }
    finally {
      permission.mockRestore();
    }

    expect(await json<Card>(await send('GET', optional.card), 200)).toMatchObject({ pois: [] });
    expect((await json<Page>(await send('GET', catalog(optional.draft)), 200)).items.map(item => item.trip_id)).toEqual([optional.draft.trip_id]);
    expect((await json<Page>(await send('GET', catalog(anchored.draft)), 200)).items).toEqual([]);
    await problem(await send('GET', anchored.card, visitor), 'GET', publicPath + '/{tripId}', 404, 'NOT_FOUND');
    await problem(await send('GET', anchored.card + '/route-view'), 'GET', routeViewPath, 404, 'NOT_FOUND');
    expect((await send('GET', exact)).status).toBe(404);
    const editor = await json<Route>(await send('GET', routePath(anchored.draft), owner), 200);
    expect(editor).toMatchObject({ availability: 'geometry_restricted' });
    expect(JSON.stringify(editor)).not.toContain(place.poi_id);
  }, 30_000);

  it('withdraws the active snapshot on closing, republishing requires a new explicit command', async () => {
    const { path, card, draft, route } = await prepareTrip();
    await publish(path, manifest(draft, route));
    const active = await json<Draft>(await send('GET', `${path}/draft`, owner), 200);
    const closed = await json<Draft>(await send('PATCH', path, owner, {
      visibility: 'private',
      trip_revision_id: active.trip_revision_id,
    }), 200);
    expect(closed.publication_id).toBeNull();
    expect((await send('GET', card)).status).toBe(404);
    await json(await send('PATCH', path, owner, { visibility: 'public', trip_revision_id: closed.trip_revision_id }), 200);
    expect((await send('GET', card)).status).toBe(404);
  }, 15_000);

  it('returns guest participation for absent and expired sessions without personalizing public resources', async () => {
    const { draft, route, path, card } = await prepareTrip();
    await publish(path, manifest(draft, route));
    const participation = participationPath + '?trip_ids=' + draft.trip_id;
    const expired = await actor();
    await identityPool.query(
      `UPDATE identity.sessions SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day' WHERE user_id = $1`, [expired.id],
    );
    for (const [session, viewer] of [[undefined, null], [expired, null], [visitor, visitor.id]] as const) {
      const response = await send('GET', participation, session);
      expect(response.headers.get('vary')).toBe('Cookie');
      expect(await json(response, 200)).toEqual({
        viewer_id: viewer,
        trip_ids: [],
        joined_trip_ids: [],
        saved_trip_ids: [],
        owned_trip_ids: [],
      });
    }
    const invalid = await send('GET', participationPath + '?trip_ids=bad');
    expect(invalid.headers.get('vary')).toBe('Cookie');
    await problem(invalid, 'GET', participationPath, 400, 'INVALID_REQUEST');
    for (const resource of [publicPath + '?q=' + draft.trip_id, card, optionsPath]) {
      const guest = await json(await send('GET', resource), 200);
      expect(await json(await send('GET', resource, visitor), 200)).toEqual(guest);
      expect(JSON.stringify(guest)).not.toContain('viewer_id');
    }
  }, 15_000);

  it('accepts concurrent applications once, keeps capacity and validates the current session, published route and enrollment', async () => {
    const { draft, route, path, card } = await prepareTrip();
    const id = draft.trip_id;
    const target = path + '/applications';
    const mine = participationPath + '?trip_ids=' + id;
    const edit = async (patch: Record<string, unknown>) => {
      const current = await json<Draft>(await send('GET', path + '/draft', owner), 200);
      return json<Draft>(await send('PATCH', path, owner, { trip_revision_id: current.trip_revision_id, ...patch }), 200);
    };
    const open = await edit({
      start_date: '2200-01-01',
      end_date: '2200-01-01',
      free_capacity: 1,
      timezone: 'Asia/Tomsk',
    });
    await publish(path, manifest(open, route));
    expect(await json(await send('GET', card), 200)).toMatchObject({ applications_open: true, free_capacity: 1 });
    await problem(await send('POST', target), 'POST', applicationPath, 401, 'SESSION_REQUIRED');
    await problem(await send('POST', target, visitor, {}, { csrf: 'invalid' }), 'POST', applicationPath, 403, 'CSRF_REJECTED');
    await problem(await send('POST', target, visitor, { applicant_user_id: owner.id }), 'POST', applicationPath, 400, 'INVALID_REQUEST');
    await problem(await send('POST', target, owner), 'POST', applicationPath, 409, 'TRIP_APPLICATION_UNAVAILABLE');
    await problem(await send('GET', mine + ',' + id, visitor), 'GET', participationPath, 400, 'INVALID_REQUEST');
    expect(await json(await send('GET', mine, visitor), 200)).toEqual({
      viewer_id: visitor.id,
      trip_ids: [],
      joined_trip_ids: [],
      saved_trip_ids: [],
      owned_trip_ids: [],
    });
    const replies = await Promise.all([send('POST', target, visitor, undefined, { key: false }), send('POST', target, visitor, {})]);
    for (const reply of replies) {
      expect(await json(reply, 200)).toEqual({ status: 'pending' });
    }
    expect(await json(await send('GET', mine, visitor), 200)).toEqual({
      viewer_id: visitor.id,
      trip_ids: [id],
      joined_trip_ids: [],
      saved_trip_ids: [],
      owned_trip_ids: [],
    });
    expect(await json(await send('GET', mine, moderator), 200)).toEqual({
      viewer_id: moderator.id,
      trip_ids: [],
      joined_trip_ids: [],
      saved_trip_ids: [],
      owned_trip_ids: [],
    });
    expect(await json(await send('GET', card), 200)).toMatchObject({ applications_open: true, free_capacity: 1 });
    const pool = new pg.Pool({ connectionString: process.env.TROPIO_TRAVEL_TEST_DATABASE_URL! });
    try {
      const rows = await pool.query(
        `SELECT a.id, e.id AS event_id FROM travel.trip_applications a
         LEFT JOIN travel.trip_audit_events e ON e.object_id = a.id AND e.action = 'trip.application.submit'
         WHERE a.trip_id = $1 AND a.applicant_user_id = $2`, [id, visitor.id],
      );
      expect(rows.rows).toEqual([{ id: expect.any(String), event_id: expect.any(String) }]);
    }
    finally {
      await pool.end();
    }
    const closed = await edit({ start_date: '2000-01-01', end_date: '2000-01-01' });
    await publish(path, manifest(closed, route));
    expect(await json(await send('GET', card), 200)).toMatchObject({ applications_open: false });
    expect(await json(await send('POST', target, visitor), 200)).toEqual({ status: 'pending' });
    await problem(await send('POST', target, moderator), 'POST', applicationPath, 409, 'TRIP_APPLICATION_UNAVAILABLE');
    const unlimited = await edit({ start_date: null, end_date: null, free_capacity: null });
    await publish(path, manifest(unlimited, route));
    expect(await json(await send('GET', card), 200)).toMatchObject({ applications_open: true, free_capacity: null });
    const applications = server.app.get(TripApplications);
    const original = applications.submit.bind(applications);
    const archive = vi.spyOn(applications, 'submit').mockImplementationOnce(async (...args) => {
      const current = await json<Draft>(await send('GET', path + '/draft', owner), 200);
      await json(await send('POST', path + '/archive', owner, { trip_revision_id: current.trip_revision_id }), 200);
      return original(...args);
    });
    try {
      await problem(await send('POST', target, moderator), 'POST', applicationPath, 404, 'NOT_FOUND');
      expect(await json(await send('GET', mine, visitor), 200)).toEqual({
        viewer_id: visitor.id,
        trip_ids: [],
        joined_trip_ids: [],
        saved_trip_ids: [],
        owned_trip_ids: [],
      });
    }
    finally {
      archive.mockRestore();
    }
  }, 30_000);

  it('lets only the owner manage applications, serializes the last seat and keeps decision retries tied to the original entry', async () => {
    const { draft, route, path } = await prepareTrip();
    const rosterPath = path + '/roster';
    const spec = contractTrip + '/roster';
    const decision = spec + '/{entryId}';
    const configured = await json<Draft>(await send('PATCH', path, owner, {
      trip_revision_id: draft.trip_revision_id,
      free_capacity: 1,
      start_date: '2200-01-01',
      end_date: null,
    }), 200);
    await publish(path, manifest(configured, route));
    for (const person of [visitor, moderator]) {
      expect((await send('POST', path + '/applications', person)).status).toBe(200);
    }
    type Roster = { items: { id: string; user_id: string; status: string }[]; occupied_slots: number; can_accept: boolean };
    const read = () => send('GET', rosterPath, owner).then(response => json<Roster>(response, 200));
    const pending = await read();
    expect(pending).toMatchObject({
      viewer_id: owner.id,
      occupied_slots: 0,
      can_accept: true,
      can_manage: true,
      capacity: 1,
    });
    expect(pending.items).toHaveLength(2);
    expect(pending.items).toEqual(expect.arrayContaining([expect.objectContaining({
      status: 'pending',
      user_id: visitor.id,
      profile: expect.objectContaining({ id: visitor.id, display_name: expect.any(String) }),
    })]));
    const responses = await Promise.all(pending.items.map(item => send('PUT', rosterPath + '/' + item.id, owner, { action: 'accept' })));
    const winningIndex = responses.findIndex(reply => reply.status === 204);
    expect(winningIndex).toBeGreaterThanOrEqual(0);
    await problem(responses[1 - winningIndex]!, 'PUT', decision, 409, 'TRIP_APPLICATION_UNAVAILABLE');
    const won = pending.items[winningIndex]!;
    const denied = pending.items[1 - winningIndex]!;
    const put = (entry: string, action: string) => send('PUT', rosterPath + '/' + entry, owner, { action });
    expect((await put(won.id, 'accept')).status).toBe(204);
    const full = await read();
    expect(full).toMatchObject({ occupied_slots: 1, can_accept: false });
    const member = full.items.find(entry => entry.status === 'joined')!;
    expect(member.user_id).toBe(won.user_id);
    await problem(await send('GET', rosterPath, moderator), 'GET', spec, 404, 'NOT_FOUND');
    await problem(await send('PUT', rosterPath + '/' + member.id, moderator, { action: 'remove' }), 'PUT', decision, 404, 'NOT_FOUND');
    await problem(await send('PUT', rosterPath + '/' + member.id, owner, { action: 'remove' }, { csrf: 'invalid' }), 'PUT', decision, 403, 'CSRF_REJECTED');
    for (let i = 0; i < 2; i++) {
      expect((await put(denied.id, 'decline')).status).toBe(204);
      expect((await put(member.id, 'remove')).status).toBe(204);
    }
    expect(await read()).toMatchObject({ occupied_slots: 0, can_accept: true, items: [] });
    const previous = won.user_id === visitor.id ? visitor : moderator;
    await json(await send('POST', path + '/applications', previous), 200);
    expect((await put(won.id, 'accept')).status).toBe(204);
    expect(await read()).toMatchObject({ occupied_slots: 0, items: [{ status: 'pending', user_id: previous.id }] });
  }, 20_000);

  it('pins admission to the published version, serializes the last seat and upgrades a pending applicant only with explicit consent', async () => {
    const { draft, route, path, card } = await prepareTrip();
    const id = draft.trip_id;
    const join = path + '/applications';
    const myParticipation = participationPath + '?trip_ids=' + id;
    const edit = async (patch: Record<string, unknown>) => {
      const current = await json<Draft>(await send('GET', path + '/draft', owner), 200);
      return json<Draft>(await send('PATCH', path, owner, { trip_revision_id: current.trip_revision_id, ...patch }), 200);
    };
    const request = await edit({ free_capacity: 1, start_date: '2200-01-01', end_date: null });
    expect(request).toMatchObject({ admission_mode: 'request' });
    await publish(path, manifest(request, route));
    expect(await json(await send('POST', join, visitor, { admission_mode: 'request' }), 200)).toEqual({ status: 'pending' });
    const open = await edit({ admission_mode: 'open' });
    expect(open).toMatchObject({ admission_mode: 'open' });
    expect(await json(await send('GET', card), 200)).toMatchObject({ admission_mode: 'request', confirmed_participants: 0 });
    await problem(await send('POST', join, moderator, { admission_mode: 'open' }), 'POST', applicationPath, 409, 'TRIP_APPLICATION_UNAVAILABLE');
    await publish(path, manifest(open, route));
    expect(await json(await send('GET', card), 200)).toMatchObject({ admission_mode: 'open', applications_open: true });
    await problem(await send('POST', join, moderator, {}), 'POST', applicationPath, 409, 'TRIP_APPLICATION_UNAVAILABLE');
    await problem(await send('POST', join, moderator, { admission_mode: 'unknown' }), 'POST', applicationPath, 400, 'INVALID_REQUEST');
    expect(await json(await send('POST', join, visitor), 200)).toEqual({ status: 'pending' });
    const applicants = [visitor, moderator];
    const replies = await Promise.all(applicants.map(user => send('POST', join, user, { admission_mode: 'open' })));
    expect(replies.map(reply => reply.status).sort()).toEqual([200, 409]);
    const winner = applicants[replies.findIndex(reply => reply.status === 200)]!;
    for (const reply of replies) {
      if (reply.status === 200) {
        expect(await json(reply, 200)).toEqual({ status: 'joined' });
      }
      else {
        await problem(reply, 'POST', applicationPath, 409, 'TRIP_APPLICATION_UNAVAILABLE');
      }
    }
    expect(await json(await send('POST', join, winner, { admission_mode: 'open' }), 200)).toEqual({ status: 'joined' });
    expect(await json(await send('GET', myParticipation, winner), 200)).toEqual({
      viewer_id: winner.id,
      trip_ids: [],
      joined_trip_ids: [id],
      saved_trip_ids: [],
      owned_trip_ids: [],
    });
    const joined = await json<Page>(await send('GET', '/me/trips?collection=participation', winner), 200);
    expect(joined.items).toContainEqual(expect.objectContaining({ trip_id: id, participation_status: 'joined' }));
    expect(await json(await send('GET', card), 200)).toMatchObject({ applications_open: false, confirmed_participants: 1, free_capacity: 1 });
    const limitless = await edit({ free_capacity: null });
    await publish(path, manifest(limitless, route));
    for (const user of applicants) {
      expect(await json(await send('POST', join, user, { admission_mode: 'open' }), 200)).toEqual({ status: 'joined' });
      expect(await json(await send('GET', myParticipation, user), 200)).toEqual({
        viewer_id: user.id,
        trip_ids: [],
        joined_trip_ids: [id],
        saved_trip_ids: [],
        owned_trip_ids: [],
      });
    }
    const undersized = await edit({ free_capacity: 1 });
    const attempt = await json<Operation>(await send('POST', path + '/publish', owner, manifest(undersized, route)), 202);
    expect(await waitForOperation(path, attempt.operation_id)).toMatchObject({ status: 'failed', code: 'PUBLICATION_PRECONDITION_FAILED' });
    expect(await json(await send('GET', card), 200)).toMatchObject({ free_capacity: null, confirmed_participants: 2, applications_open: true });
    const closed = await edit({ visibility: 'private' });
    expect(closed.publication_id).toBeNull();
    expect(await json(await send('GET', myParticipation, winner), 200)).toEqual({
      viewer_id: winner.id,
      trip_ids: [],
      joined_trip_ids: [],
      saved_trip_ids: [],
      owned_trip_ids: [],
    });
    await problem(await send('POST', join, winner, { admission_mode: 'open' }), 'POST', applicationPath, 404, 'NOT_FOUND');
  }, 30_000);

  it('cancels a pending operation while Geo verifies it and rejects a late commit', async () => {
    const { draft, route, path, card } = await prepareTrip();
    const geo = server.app.get(GeoPublicationService);
    const original = geo.verify.bind(geo);
    let onEnter!: () => void;
    let resume!: () => void;
    const entered = new Promise<void>((resolve) => {
      onEnter = resolve;
    });
    const release = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const check = vi.spyOn(geo, 'verify').mockImplementationOnce(async (manifest) => {
      const result = await original(manifest);
      onEnter();
      await release;
      return result;
    });
    const pool = new pg.Pool({ connectionString: process.env.TROPIO_TRAVEL_TEST_DATABASE_URL! });
    try {
      const pending = await json<Operation>(await send('POST', path + '/publish', owner, manifest(draft, route)), 202);
      await entered;
      await json(await send('POST', path + '/unpublish', owner, {
        trip_revision_id: draft.trip_revision_id,
        publication_id: null,
      }), 200);
      resume();
      expect(await waitForOperation(path, pending.operation_id)).toMatchObject({ status: 'failed', code: 'PUBLICATION_CANCELLED' });
      await expect.poll(async () => (await pool.query(
        'SELECT release_acknowledged_at FROM travel.route_operations WHERE id = $1', [pending.operation_id],
      )).rows[0].release_acknowledged_at, { timeout: 5000 }).toBeTruthy();
      expect((await send('GET', card)).status).toBe(404);
      expect((await pool.query('SELECT 1 FROM travel.outbox_events WHERE aggregate_id = $1', [draft.trip_id])).rowCount).toBe(0);
    }
    finally {
      resume();
      check.mockRestore();
      await pool.end();
    }
  }, 15_000);

  it('commits just one of two publications from the same Travel revision', async () => {
    const { draft, route, path } = await prepareTrip();
    const body = manifest(draft, route);
    const results = await Promise.all([send('POST', path + '/publish', owner, body), send('POST', path + '/publish', owner, body)]);
    const terminal = await Promise.all(results.map(async (response) => {
      if (response.status === 409) {
        return ((await response.json()) as { code: string }).code;
      }
      const pending = await json<Operation>(response, 202);
      const operation = await waitForOperation(path, pending.operation_id);
      return operation.code ?? operation.status;
    }));
    expect(terminal.sort()).toEqual(['TRIP_REVISION_CONFLICT', 'succeeded']);
    const pool = new pg.Pool({ connectionString: process.env.TROPIO_TRAVEL_TEST_DATABASE_URL! });
    try {
      expect((await pool.query('SELECT 1 FROM travel.outbox_events WHERE aggregate_id = $1', [draft.trip_id])).rowCount).toBe(1);
    }
    finally {
      await pool.end();
    }
  }, 15_000);

  it('searches every owned page, isolates the owner and separates archived trips', async () => {
    const marker = randomUUID();
    const list = (query: string) => send('GET', '/me/trips?' + query, owner);
    const title = 'Сосновая долина';
    const selected = await json<Draft>(await send('POST', '/trips', owner, { title, description: marker, cover: await tripCover('png') }), 201);
    const another = await json<Draft>(await send('POST', '/trips', owner, { title: marker }), 201);
    await json(await send('POST', '/trips', visitor, { title: marker }), 201);
    const first = await json<Page>(await list('status=draft&query=' + marker + '&limit=1'), 200);
    const second = await json<Page>(await list('status=draft&query=' + marker + '&limit=1&cursor=' + first.next_cursor), 200);
    expect([first.items[0]!.trip_id, second.items[0]!.trip_id]).toEqual([selected.trip_id, another.trip_id].sort());
    expect(first.next_cursor).toBe(first.items[0]!.trip_id);
    expect(second.next_cursor).toBeNull();
    const upper = await json<Page>(await list('query=' + encodeURIComponent(title.toUpperCase())), 200);
    expect(upper.items.some(item => item.trip_id === selected.trip_id)).toBe(true);
    expect((await json<Page>(await list('status=published&query=' + marker), 200)).items).toEqual([]);
    await json(await send('POST', '/trips/' + selected.trip_id + '/archive', owner, { trip_revision_id: selected.trip_revision_id }), 200);
    const archived = await json<Page>(await list('status=archived&query=' + marker), 200);
    expect(archived).toMatchObject({ viewer_id: owner.id, items: [{
      trip_id: selected.trip_id,
      archived: true,
      cover_id: selected.cover_id,
      day_count: 1,
    }] });
    expect((await json<Page>(await list('query=' + marker), 200)).items.map(item => item.trip_id)).toEqual([another.trip_id]);
    const cover = '/trips/' + selected.trip_id + '/covers/' + selected.cover_id;
    expect((await send('GET', cover, owner)).status).toBe(200);
    expect((await send('GET', cover, visitor)).status).toBe(404);
    expect((await send('GET', '/me/trips?collection=favorites&status=draft', owner)).status).toBe(400);
  });

  it('keeps favorites private, returns only the pinned public card and supports removal after withdrawal', async () => {
    const marker = randomUUID();
    const { draft, route, path } = await prepareTrip(undefined, positions[0], 'В сосновый бор ' + marker);
    const favorite = '/me/favorites/' + draft.trip_id;
    const list = (collection: string, status = 'all') => send('GET', '/me/trips?' + new URLSearchParams({ collection, status, query: marker }), visitor);
    const ownedList = (status: string) => send('GET', '/me/trips?' + new URLSearchParams({ collection: 'created', status, query: marker }), owner)
      .then(response => json<Page>(response, 200));
    expect((await send('PUT', favorite, visitor, { saved: true })).status).toBe(404);
    const future = await json<Draft>(await send('PATCH', path, owner, {
      trip_revision_id: draft.trip_revision_id,
      start_date: '2200-01-01',
      end_date: '2200-01-01',
      free_capacity: null,
    }), 200);
    const operation = await publish(path, manifest(future, route));
    await problem(await send('PUT', favorite, owner, { saved: true }), 'PUT', '/me/favorites/{tripId}', 409, 'TRIP_FAVORITE_OWN');
    const viewerContext = participationPath + '?trip_ids=' + draft.trip_id;
    expect(await json(await send('GET', viewerContext, owner), 200)).toMatchObject({ owned_trip_ids: [draft.trip_id], saved_trip_ids: [] });
    for (let repeat = 0; repeat < 2; repeat++) {
      expect(await json(await send('PUT', favorite, visitor, { saved: true }), 200)).toEqual({ viewer_id: visitor.id, saved: true });
    }
    const own = await json<Draft>(await send('POST', '/trips', visitor, { title: marker }), 201);
    const first = await json<Page>(await send('GET', '/me/trips?query=' + marker + '&limit=1', visitor), 200);
    const next = await json<Page>(await send('GET', '/me/trips?query=' + marker + '&limit=1&cursor=' + first.next_cursor, visitor), 200);
    expect(first.next_cursor).toBe(first.items[0]?.trip_id);
    expect(next.next_cursor).toBeNull();
    expect([...first.items, ...next.items].map(item => item.trip_id)).toEqual([own.trip_id, draft.trip_id].sort());
    const active = await json<Draft>(await send('GET', path + '/draft', owner), 200);
    const updated = await json<Draft>(await send('PATCH', path, owner, { title: 'Новое приватное название ' + marker, free_capacity: 2, trip_revision_id: active.trip_revision_id }), 200);
    expect((await ownedList('published')).items).toMatchObject([{ trip_id: draft.trip_id, free_capacity: null }]);
    expect(await json(await send('GET', path + '/roster', owner), 200)).toMatchObject({ capacity: null });
    expect((await json<Page>(await list('favorites'), 200)).items).toMatchObject([{
      trip_id: draft.trip_id,
      title: 'В сосновый бор ' + marker,
      publication_id: operation.publication_id,
      saved: true,
      archived: false,
      participation_status: null,
    }]);
    expect(await json(await send('GET', favorite, owner), 200)).toMatchObject({ viewer_id: owner.id, saved: false });
    expect((await json<Page>(await list('participation'), 200)).items).toEqual([]);
    await json(await send('POST', path + '/applications', visitor), 200);
    expect(await json(await send('GET', viewerContext, visitor), 200)).toMatchObject({ saved_trip_ids: [draft.trip_id], trip_ids: [draft.trip_id] });
    expect((await json<Page>(await list('all'), 200)).items.filter(item => item.trip_id === draft.trip_id)).toMatchObject([{
      trip_id: draft.trip_id,
      is_owner: false,
      saved: true,
      participation_status: 'pending',
    }]);
    expect((await json<Page>(await list('pending'), 200)).items).toMatchObject([{ trip_id: draft.trip_id }]);
    expect((await json<Page>(await list('joined'), 200)).items).toEqual([]);
    await server.app.get(TravelDatabase).transaction(client => client.query(
      'UPDATE travel.trips SET lifecycle = \'completed\' WHERE id = $1', [draft.trip_id],
    ));
    for (const collection of ['created', 'favorites', 'participation']) {
      const viewer = collection === 'created' ? owner : visitor;
      const completed = await json<Page>(await send('GET', '/me/trips?status=completed&collection=' + collection, viewer), 200);
      expect(completed.items).toContainEqual(expect.objectContaining({ trip_id: draft.trip_id, lifecycle: 'completed', publication_id: operation.publication_id }));
    }
    expect((await json<Page>(await list('favorites', 'in_progress'), 200)).items).toEqual([]);
    await json(await send('POST', path + '/unpublish', owner, { trip_revision_id: updated.trip_revision_id, publication_id: operation.publication_id }), 200);
    expect((await ownedList('completed')).items).toEqual([]);
    expect((await ownedList('draft')).items).toMatchObject([{ trip_id: draft.trip_id, publication_id: null, free_capacity: 2 }]);
    expect(await json(await send('GET', favorite, visitor), 200)).toMatchObject({ saved: false });
    expect((await json<Page>(await list('favorites'), 200)).items).toEqual([]);
    expect(await json(await send('PUT', favorite, visitor, { saved: false }), 200)).toMatchObject({ saved: false });
  }, 20_000);

  it('checks the HTTP status and problem code declared for each publication operation', async () => {
    const { draft, route, path, card } = await prepareTrip();
    const down = await start(process.env.TROPIO_GEO_TEST_DATABASE_URL!, process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
      'postgresql://127.0.0.1:1/unavailable');
    const request = manifest(draft, route);
    const favorite = '/me/favorites/' + draft.trip_id;
    const favoriteSpec = '/me/favorites/{tripId}';
    await problem(await send('GET', '/me/trips'), 'GET', '/me/trips', 401, 'SESSION_REQUIRED');
    await problem(await send('GET', '/me/trips?status=unknown', owner), 'GET', '/me/trips', 400, 'INVALID_REQUEST');
    await problem(await send('GET', '/me/trips', owner, undefined, { server: down }), 'GET', '/me/trips', 503, 'DEPENDENCY_UNAVAILABLE');
    for (const method of ['GET', 'PUT'] as const) {
      const body = method === 'PUT' ? { saved: true } : undefined;
      await problem(await send(method, favorite, undefined, body), method, favoriteSpec, 401, 'SESSION_REQUIRED');
      await problem(await send(method, '/me/favorites/invalid', visitor, body), method, favoriteSpec, 400, 'INVALID_REQUEST');
      await problem(await send(method, favorite, visitor, body, { server: down }), method, favoriteSpec, 503, 'DEPENDENCY_UNAVAILABLE');
    }
    await problem(await send('PUT', favorite, visitor, { saved: true }), 'PUT', favoriteSpec, 404, 'NOT_FOUND');
    await problem(await send('PUT', favorite, visitor, { saved: true }, { csrf: 'invalid' }), 'PUT', favoriteSpec, 403, 'CSRF_REJECTED');
    expect((await send('PUT', favorite, visitor, { saved: 'true' })).status).toBe(400);
    await problem(await send('POST', path + '/applications', visitor, undefined, { server: down }),
      'POST', applicationPath, 503, 'DEPENDENCY_UNAVAILABLE');
    await problem(await send('GET', participationPath + '?trip_ids=' + draft.trip_id, visitor, undefined, { server: down }),
      'GET', participationPath, 503, 'DEPENDENCY_UNAVAILABLE');
    const terminal = await publish(path, request);
    const active = await json<Draft>(await send('GET', `${path}/draft`, owner), 200);
    const remove = { trip_revision_id: active.trip_revision_id, publication_id: active.publication_id };
    const { scheme, geometry, exact } = routeReadPaths(card, route, terminal.publication_id!);
    const routeReads = [
      { target: card + '/route-view', spec: routeViewPath, bad: card + '/route-view?route_id=1' },
      { target: scheme, spec: publicRoutePath + '/scheme', bad: scheme.replace(route.route_revision_id, 'bad') },
      { target: geometry, spec: publicRoutePath + '/geometry', bad: geometry.replace('zoom=16.5', 'zoom=25') },
      { target: exact, spec: publicRoutePath + '/tracks/{trackId}', bad: exact.replace(route.tracks[0]!.track_id, 'bad') },
    ];
    const ops: { method: Method; target: string; spec: string; body?: object; bad: string; guest?: boolean }[] = [
      {
        method: 'GET',
        target: path + '/roster',
        spec: contractTrip + '/roster',
        bad: '/trips/bad/roster',
      },
      {
        method: 'PUT',
        target: path + '/roster/' + randomUUID(),
        spec: contractTrip + '/roster/{entryId}',
        bad: path + '/roster/bad',
        body: { action: 'decline' },
      },
      {
        method: 'GET',
        target: optionsPath,
        spec: optionsPath,
        bad: optionsPath + '?q=1',
        guest: true,
      },
      {
        method: 'GET',
        target: publicPath,
        spec: publicPath,
        bad: publicPath + '?limit=0',
        guest: true,
      },
      {
        method: 'GET',
        target: card + '/covers/' + randomUUID(),
        spec: publicCoverPath,
        bad: card + '/covers/bad',
        guest: true,
      },
      {
        method: 'GET',
        target: card,
        spec: publicPath + '/{tripId}',
        bad: publicPath + '/bad',
        guest: true,
      },
      ...routeReads.map(probe => ({ ...probe, method: 'GET' as const, guest: true })),
      {
        method: 'GET',
        target: `${path}/publication-operations/${terminal.operation_id}`,
        spec: pollPath,
        bad: `${path}/publication-operations/bad`,
      },
      ...['publish', 'unpublish', 'archive'].map(action => ({
        method: 'POST' as const,
        target: `${path}/${action}`,
        spec: `${contractTrip}/${action}`,
        body: action === 'publish' ? request : action === 'unpublish' ? remove : { trip_revision_id: active.trip_revision_id },
        bad: `/trips/bad/${action}`,
      })),
    ];
    for (const { method, target, spec, body, bad, guest } of ops) {
      const actor = guest ? undefined : owner;
      await problem(await send(method, bad, actor, body), method, spec, 400, 'INVALID_REQUEST');
      await problem(await send(method, target, actor, body, { server: down }), method, spec, 503, 'DEPENDENCY_UNAVAILABLE');
      if (!guest) {
        await problem(await send(method, target, undefined, body), method, spec, 401, 'SESSION_REQUIRED');
        await problem(await send(method, target, visitor, body), method, spec, 404, 'NOT_FOUND');
      }
      if (method === 'POST') {
        await problem(await send(method, target, owner, body, { csrf: 'foreign' }), method, spec, 403, 'CSRF_REJECTED');
        await problem(await send(method, target, owner, { ...body, trip_revision_id: randomUUID() }), method, spec, 409, 'TRIP_REVISION_CONFLICT');
      }
    }
    const fresh = manifest(active, route);
    const key = randomUUID();
    const mismatch = { ...fresh, routes: [{ ...fresh.routes[0], day_id: randomUUID() }] };
    await problem(await send('POST', path + '/publish', owner, mismatch), 'POST', contractTrip + '/publish', 422, 'INVALID_PUBLICATION_MANIFEST');
    await publish(path, fresh, key);
    await problem(await send('POST', path + '/publish', owner, mismatch, { key }), 'POST', contractTrip + '/publish', 409, 'IDEMPOTENCY_KEY_REUSED');
    let current = await json<Draft>(await send('GET', path + '/draft', owner), 200);
    for (const action of ['unpublish', 'archive']) {
      const command = action === 'unpublish'
        ? { publication_id: current.publication_id, trip_revision_id: current.trip_revision_id }
        : { trip_revision_id: current.trip_revision_id };
      const idem = randomUUID();
      const response = await json<Draft>(await send('POST', path + '/' + action, owner, command, { key: idem }), 200);
      expect(response.publication_id).toBeNull();
      expect((await send('GET', card)).status).toBe(404);
      await problem(await send('POST', path + '/' + action, owner, { ...command, trip_revision_id: randomUUID() }, { key: idem }),
        'POST', contractTrip + '/' + action, 409, 'IDEMPOTENCY_KEY_REUSED');
      current = response;
    }
    for (const { target, spec } of routeReads) {
      await problem(await send('GET', target), 'GET', spec, 404, 'NOT_FOUND');
    }
    const separatelyChecked = new Set([...declaredErrors('Travel invitations'), ...declaredErrors('Geo')]);
    expect([...seen].filter(error => !separatelyChecked.has(error)).sort()).toEqual([
      ...declaredErrors('Travel publications'), ...declaredErrors('Travel participation'), ...declaredErrors('Account trips'),
    ].sort());
  }, 30_000);
});

describe('SOC-01 link invitations through the BFF', () => {
  it('keeps one owner-managed link, preserves queued requests after revoke and does not replay a revoked link', async () => {
    const { draft, path, route, manage } = await prepareInvitationTrip('request');
    expect(await json(await send('GET', manage, owner), 200)).toEqual({
      viewer_id: owner.id,
      invitation_id: null,
      can_create: false,
    });
    await problem(await send('POST', manage, owner, {}), 'POST', ownerInvitationPath, 409, 'TRIP_APPLICATION_UNAVAILABLE');
    await publish(path, manifest(draft, route));

    await problem(await send('GET', manage, visitor), 'GET', ownerInvitationPath, 404, 'NOT_FOUND');
    await problem(await send('POST', manage, visitor, {}), 'POST', ownerInvitationPath, 404, 'NOT_FOUND');
    await problem(await send('POST', manage, owner, {}, { csrf: 'foreign' }), 'POST', ownerInvitationPath, 403, 'CSRF_REJECTED');
    const key = randomUUID();
    const replies = await Promise.all([send('POST', manage, owner, {}, { key }), send('POST', manage, owner, {})]);
    const first = await json<OwnerInvitation>(replies[0]!, 200);
    expect(first).toEqual({ viewer_id: owner.id, invitation_id: expect.stringMatching(/^[a-f0-9-]{36}$/), can_create: true });
    expect(await json(replies[1]!, 200)).toEqual(first);
    expect(await json(await send('POST', manage, owner, {}, { key }), 200)).toEqual(first);
    expect(await json(await send('GET', manage, owner), 200)).toEqual(first);
    const another = await trip(owner);
    await problem(await send('POST', `/trips/${another.trip_id}/invitation`, owner, {}, { key }),
      'POST', ownerInvitationPath, 409, 'IDEMPOTENCY_KEY_REUSED');

    const target = `/trip-invitations/${first.invitation_id}`;
    const join = `${target}/participation`;
    const revoke = `${manage}/${first.invitation_id}`;
    const guest = await send('GET', target);
    expect(guest.headers.get('cache-control')).toContain('private, no-store');
    expect(guest.headers.get('vary')?.toLowerCase().split(/,\s*/)).toContain('cookie');
    expect(await json(guest, 200)).toEqual({
      trip_id: draft.trip_id,
      title: expect.any(String),
      start_date: '2200-01-01',
      end_date: '2200-01-02',
      cover_id: null,
      trip_type: 'foot',
      organizer: { id: owner.id, display_name: expect.any(String), avatar: expect.objectContaining({ url: expect.any(String) }) },
      available_seats: 1,
      admission_mode: 'request',
      viewer_id: null,
      participation_status: null,
    });
    expect(await json(await send('GET', target, owner), 200)).toMatchObject({ viewer_id: owner.id, participation_status: 'owner' });
    await problem(await send('POST', join), 'POST', acceptInvitationPath, 401, 'SESSION_REQUIRED');
    await problem(await send('POST', join, owner, { admission_mode: 'request' }), 'POST', acceptInvitationPath, 409, 'TRIP_APPLICATION_UNAVAILABLE');
    await problem(await send('POST', join, visitor, { admission_mode: 'open' }), 'POST', acceptInvitationPath, 409, 'TRIP_APPLICATION_UNAVAILABLE');
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await json(await send('POST', join, visitor, { admission_mode: 'request' }), 200)).toEqual({ status: 'pending' });
    }
    expect(await json(await send('GET', target, visitor), 200)).toMatchObject({ viewer_id: visitor.id, participation_status: 'pending', available_seats: 1 });
    expect(await json(await send('GET', target, moderator), 200)).toMatchObject({ viewer_id: moderator.id, participation_status: null, available_seats: 1 });

    await problem(await send('DELETE', revoke, visitor), 'DELETE', revokeInvitationPath, 404, 'NOT_FOUND');
    expect((await send('DELETE', revoke, owner, undefined, { key: false })).status).toBe(204);
    await problem(await send('GET', target), 'GET', invitationPath, 404, 'NOT_FOUND');
    await problem(await send('POST', join, moderator, { admission_mode: 'request' }), 'POST', acceptInvitationPath, 404, 'NOT_FOUND');
    expect(await json(await send('POST', manage, owner, {}, { key }), 200)).toMatchObject({ invitation_id: null });
    const next = await json<OwnerInvitation>(await send('POST', manage, owner, {}), 200);
    expect(next.invitation_id).not.toBe(first.invitation_id);
    expect((await send('DELETE', revoke, owner, undefined, { key: false })).status).toBe(204);
    expect(await json(await send('GET', manage, owner), 200)).toEqual(next);
    const replacement = `/trip-invitations/${next.invitation_id}`;
    expect(await json(await send('GET', replacement, visitor), 200)).toMatchObject({ participation_status: 'pending' });
    const applications = server.app.get(TripApplications);
    const submit = applications.submit.bind(applications);
    const concurrentRevoke = vi.spyOn(applications, 'submit').mockImplementationOnce(async (...args) => {
      expect((await send('DELETE', `${manage}/${next.invitation_id}`, owner)).status).toBe(204);
      return submit(...args);
    });
    try {
      await problem(await send('POST', `${replacement}/participation`, moderator, { admission_mode: 'request' }),
        'POST', acceptInvitationPath, 404, 'NOT_FOUND');
    }
    finally {
      concurrentRevoke.mockRestore();
    }
    expect(await json(await send('GET', `${path}/roster`, owner), 200)).toMatchObject({
      occupied_slots: 0,
      items: [expect.objectContaining({ user_id: visitor.id, status: 'pending' })],
    });
  }, 30_000);

  it('serializes the last open seat, keeps confirmed participation and invalidates a link after withdrawal', async () => {
    const { draft, path, route, manage } = await prepareInvitationTrip('open');
    await publish(path, manifest(draft, route));
    const link = await json<OwnerInvitation>(await send('POST', manage, owner, {}), 200);
    const target = `/trip-invitations/${link.invitation_id}`;
    const join = `${target}/participation`;
    const applicants = [visitor, moderator];
    const replies = await Promise.all(applicants.map(user => send('POST', join, user, { admission_mode: 'open' })));
    expect(replies.map(reply => reply.status).sort()).toEqual([200, 409]);
    const winnerIndex = replies.findIndex(reply => reply.status === 200);
    const loserIndex = 1 - winnerIndex;
    const winner = applicants[winnerIndex]!;
    const loser = applicants[loserIndex]!;
    expect(await json(replies[winnerIndex]!, 200)).toEqual({ status: 'joined' });
    await problem(replies[loserIndex]!, 'POST', acceptInvitationPath, 409, 'TRIP_APPLICATION_UNAVAILABLE');
    expect(await json(await send('POST', join, winner, { admission_mode: 'open' }), 200)).toEqual({ status: 'joined' });
    expect(await json(await send('GET', target), 200)).toMatchObject({ available_seats: 0, viewer_id: null, participation_status: null });
    expect(await json(await send('GET', target, loser), 200)).toMatchObject({ available_seats: 0, viewer_id: loser.id, participation_status: null });
    expect(await json(await send('GET', target, winner), 200)).toMatchObject({ available_seats: 0, viewer_id: winner.id, participation_status: 'joined' });
    expect(await json(await send('GET', `${path}/roster`, owner), 200)).toMatchObject({
      occupied_slots: 1,
      items: [expect.objectContaining({ user_id: winner.id, status: 'joined' })],
    });

    const current = await json<Draft>(await send('GET', `${path}/draft`, owner), 200);
    const updated = await json<Draft>(await send('PATCH', path, owner, { trip_revision_id: current.trip_revision_id, title: 'Обновлённая поездка' }), 200);
    await publish(path, manifest(updated, route));
    expect(await json(await send('GET', target), 200)).toMatchObject({ title: 'Обновлённая поездка', available_seats: 0 });

    const active = await json<Draft>(await send('GET', `${path}/draft`, owner), 200);
    await json(await send('POST', `${path}/unpublish`, owner, {
      trip_revision_id: active.trip_revision_id,
      publication_id: active.publication_id,
    }), 200);
    await problem(await send('GET', target), 'GET', invitationPath, 404, 'NOT_FOUND');
    await problem(await send('POST', join, winner, { admission_mode: 'open' }), 'POST', acceptInvitationPath, 404, 'NOT_FOUND');
    const closed = await json<Draft>(await send('GET', `${path}/draft`, owner), 200);
    await publish(path, manifest(closed, route));
    await problem(await send('GET', target), 'GET', invitationPath, 404, 'NOT_FOUND');
    expect(await json(await send('GET', manage, owner), 200)).toMatchObject({ invitation_id: null });
    expect(await json(await send('GET', `${path}/roster`, owner), 200)).toMatchObject({ occupied_slots: 1 });
  }, 30_000);

  it('returns the remaining invitation problem pairs declared in OpenAPI', async () => {
    const { manage } = await prepareInvitationTrip('open');
    const id = randomUUID();
    const target = `/trip-invitations/${id}`;
    const revoke = `${manage}/${id}`;
    const accept = `${target}/participation`;
    const acceptBody = { admission_mode: 'open' };
    const down = await start(process.env.TROPIO_GEO_TEST_DATABASE_URL!, process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
      'postgresql://127.0.0.1:1/unavailable');
    const operations: { method: Method; path: string; spec: string; malformed: string; body?: object; guest?: boolean }[] = [
      {
        method: 'GET',
        path: manage,
        spec: ownerInvitationPath,
        malformed: '/trips/invalid/invitation',
      },
      {
        method: 'POST',
        path: manage,
        spec: ownerInvitationPath,
        malformed: '/trips/invalid/invitation',
        body: {},
      },
      {
        method: 'DELETE',
        path: revoke,
        spec: revokeInvitationPath,
        malformed: `${manage}/invalid`,
      },
      {
        method: 'GET',
        path: target,
        spec: invitationPath,
        malformed: '/trip-invitations/invalid',
        guest: true,
      },
      {
        method: 'POST',
        path: accept,
        spec: acceptInvitationPath,
        malformed: '/trip-invitations/invalid/participation',
        body: acceptBody,
      },
    ];
    for (const { method, path, spec, malformed, body, guest } of operations) {
      const session = guest ? undefined : owner;
      await problem(await send(method, malformed, session, body), method, spec, 400, 'INVALID_REQUEST');
      await problem(await send(method, path, session, body, { server: down }), method, spec, 503, 'DEPENDENCY_UNAVAILABLE');
      if (!guest) {
        await problem(await send(method, path, undefined, body), method, spec, 401, 'SESSION_REQUIRED');
      }
      if (method !== 'GET') {
        await problem(await send(method, path, session, body, { origin: 'https://foreign.example' }), method, spec, 403, 'CSRF_REJECTED');
      }
    }
    await problem(await send('POST', manage, owner, {}, { key: false }), 'POST', ownerInvitationPath, 400, 'INVALID_REQUEST');
    await problem(await send('POST', accept, visitor, {}), 'POST', acceptInvitationPath, 400, 'INVALID_REQUEST');
    await problem(await send('DELETE', revoke, owner), 'DELETE', revokeInvitationPath, 404, 'NOT_FOUND');
    const linkPaths = [ownerInvitationPath, revokeInvitationPath, invitationPath, acceptInvitationPath];
    const declared = declaredErrors('Travel invitations').filter(error => linkPaths.includes(error.split(' ')[1]!));
    expect([...seen].filter(item => declared.includes(item)).sort()).toEqual(declared.sort());
  }, 30_000);
});

describe('SOC-01 Travel friend invitation send', () => {
  const invitations = () => server.app.get(TripFriendInvitations);
  const friendships = () => server.app.get(SocialFriendships);
  const candidateChanged = { code: 'TRIP_INVITATION_CANDIDATE_CHANGED' };
  const dependencyUnavailable = new BffProblem('DEPENDENCY_UNAVAILABLE');

  function editor(person = owner): TravelEditor {
    const identity = server.app.get(IdentityService);
    const token = person.cookie.slice(person.cookie.indexOf('=') + 1);
    return {
      userId: person.id,
      confirmSession: async () => {
        if (await identity.authenticate(token) !== person.id) {
          throw new BffProblem('SESSION_REQUIRED');
        }
      },
    };
  }

  function checks(tripId: string, person = owner): Parameters<TripFriendInvitations['send']>[3] {
    const catalog = server.app.get(PublicCatalog);
    const geo = server.app.get(GeoPublicationService);
    const identity = server.app.get(IdentityService);
    return {
      confirmPublicRoute: async (publicationId) => {
        const current = await catalog.candidate(tripId);
        if (current?.publication_id !== publicationId) {
          return false;
        }
        return Boolean((await geo.readSummaries([current]))[0]);
      },
      confirmRecipient: async (recipientId) => {
        if (!(await identity.publicOrganizers([recipientId])).has(recipientId)) {
          throw new BffProblem('TRIP_INVITATION_RECIPIENT_UNAVAILABLE');
        }
      },
      activeFriendshipId: id => friendships().activeFriendshipId(person.id, id),
    };
  }

  async function befriend(friend: Actor) {
    await json(await send('PUT', '/me/friend-requests/with/' + friend.id, owner), 200);
    const incoming = await json<{ items: { request_id: string }[] }>(await send('GET', '/me/friends?kind=incoming', friend), 200);
    expect(incoming.items).toHaveLength(1);
    expect((await send('POST', '/me/friend-requests/' + incoming.items[0]!.request_id + '/accept', friend)).status).toBe(204);
    const friendshipId = await friendships().activeFriendshipId(owner.id, friend.id);
    expect(friendshipId).not.toBeNull();
    return friendshipId!;
  }

  async function candidate(tripId: string, friend: Actor, friendshipId: string, person = owner) {
    const rows = await invitations().candidateStates(tripId, person.id, [{
      recipient_user_id: friend.id,
      friendship_id: friendshipId,
    }]);
    expect(rows).toHaveLength(1);
    return rows[0]!;
  }

  async function published(admissionMode: 'open' | 'request' = 'open', publisher = owner) {
    const prepared = await prepareInvitationTrip(admissionMode, publisher);
    await publish(prepared.path, manifest(prepared.draft, prepared.route), randomUUID(), publisher);
    return prepared;
  }

  function command(row: Awaited<ReturnType<typeof candidate>>, key = randomUUID()) {
    return { recipient_user_id: row.recipient_user_id, candidate_version: row.candidate_version, key };
  }

  async function resolveInvitation(id: string, status: 'declined' | 'revoked') {
    const database = server.app.get(TravelDatabase);
    await database.transaction(async (client) => {
      const { rowCount } = await client.query(
        `UPDATE travel.trip_friend_invitations
           SET status = $2, resolved_action = $3, resolved_at = greatest(created_at, clock_timestamp())
           WHERE id = $1 AND status = 'sent'`,
        [id, status, status === 'declined' ? 'decline' : null],
      );
      expect(rowCount).toBe(1);
    });
  }

  async function factsFor(tripId: string) {
    return (await invitations().pendingFacts()).filter(fact => fact.trip_id === tripId);
  }

  describe('SOC-01 addressed friend invitation HTTP contract', () => {
    const candidatesSpec = contractTrip + '/friend-invitation-candidates';
    const sendSpec = contractTrip + '/friend-invitations';
    const revokeSpec = sendSpec + '/{invitationId}';
    const cardSpec = '/trip-friend-invitations/{invitationId}';
    const respondSpec = cardSpec + '/response';
    type CandidatePage = {
      viewer_id: string;
      items: {
        user: { id: string; display_name: string };
        candidate_version: string;
        status: string;
        invitation_id: string | null;
      }[];
      next_cursor: string | null;
    };
    type Sent = { invitation_id: string; status: string };

    function privateHeaders(response: Response) {
      const cache = response.headers.get('cache-control')?.toLowerCase().split(/,\s*/);
      expect(cache).toEqual(expect.arrayContaining(['private', 'no-store']));
      expect(response.headers.get('vary')?.toLowerCase().split(/,\s*/)).toContain('cookie');
    }

    async function privateJson<T>(response: Response) {
      const result = await json<T>(response, 200);
      privateHeaders(response);
      return result;
    }

    async function privateProblem(response: Response, method: Method, path: string, status: number, code: string) {
      const result = await problem(response, method, path, status, code);
      privateHeaders(response);
      return result;
    }

    function candidatePage(path: string, viewer: Actor, query: Record<string, string> = {}) {
      return send('GET', path + '/friend-invitation-candidates?' + new URLSearchParams(query), viewer)
        .then(response => privateJson<CandidatePage>(response));
    }

    function recipientPath(invitationId: string) {
      return '/trip-friend-invitations/' + invitationId;
    }

    function payload(row: Awaited<ReturnType<typeof candidate>>) {
      return { recipient_user_id: row.recipient_user_id, candidate_version: row.candidate_version };
    }

    it('declares all five addressed invitation operations and their success responses in OpenAPI', () => {
      type OperationSpec = { operationId: string; responses: Record<string, unknown> };
      const { paths } = parse(readFileSync(new URL('../../docs/contracts/openapi.yaml', import.meta.url), 'utf8')) as {
        paths: Record<string, Record<string, OperationSpec>>;
      };
      for (const [path, method, operationId, status] of [
        [candidatesSpec, 'get', 'listTripFriendInvitationCandidates', '200'],
        [sendSpec, 'post', 'sendTripFriendInvitation', '200'],
        [revokeSpec, 'delete', 'revokeTripFriendInvitation', '204'],
        [cardSpec, 'get', 'getTripFriendInvitation', '200'],
        [respondSpec, 'post', 'respondToTripFriendInvitation', '200'],
      ]) {
        expect(paths[path!]?.[method!]).toMatchObject({
          operationId,
          responses: { [status!]: expect.any(Object) },
        });
      }
    });

    it('serves an available friend candidate to the owner', async () => {
      const { path } = await published();
      const friend = await actor();
      const displayName = 'Кандидат ' + randomUUID();
      await json(await send('PATCH', '/me', friend, { display_name: displayName }), 200);
      await befriend(friend);

      const result = await candidatePage(path, owner, { q: displayName });
      expect(result).toEqual({
        viewer_id: owner.id,
        items: [{
          user: expect.objectContaining({ id: friend.id, display_name: displayName, avatar: expect.any(Object) }),
          candidate_version: expect.stringMatching(/^[0-9a-f]{64}$/u),
          status: 'available',
          invitation_id: null,
        }],
        next_cursor: null,
      });
      expect(Object.keys(result.items[0]!.user).filter(key => key !== 'presence').sort()).toEqual(['avatar', 'display_name', 'id']);
      expect(JSON.stringify(result)).not.toContain('friendship_id');
      const alias = path + '/%66riend-invitation-candidates?' + new URLSearchParams({ q: displayName });
      expect(await privateJson(await send('GET', alias, owner))).toEqual(result);
    }, 30_000);

    it('sends and answers the private card, then invites to a full trip and revokes that invitation', async () => {
      const { draft, path } = await published();
      const first = await actor();
      const second = await actor();
      const firstFriendship = await befriend(first);
      const secondFriendship = await befriend(second);
      const sendPath = path + '/friend-invitations';
      const joined = await privateJson<Sent>(await send('POST', sendPath, owner,
        payload(await candidate(draft.trip_id, first, firstFriendship))));
      expect(joined).toEqual({ invitation_id: expect.any(String), status: 'sent' });
      const firstCard = recipientPath(joined.invitation_id);
      const initial = await privateJson<{ allowed_actions: string[]; trip: { organizer: object } }>(
        await send('GET', firstCard, first),
      );
      expect(initial).toEqual({
        invitation_id: joined.invitation_id,
        viewer_id: first.id,
        trip: {
          trip_id: draft.trip_id,
          title: 'Томь ' + draft.trip_id,
          start_date: '2200-01-01',
          end_date: '2200-01-02',
          trip_type: 'foot',
          cover_id: draft.cover_id,
          organizer: expect.objectContaining({ id: owner.id, display_name: expect.any(String) }),
        },
        status: 'sent',
        admission_mode: 'open',
        available_seats: 1,
        result_status: null,
        participation_status: null,
        allowed_actions: expect.arrayContaining(['accept', 'decline']),
      });
      expect(initial.allowed_actions).toHaveLength(2);
      expect(Object.keys(initial.trip.organizer).filter(key => key !== 'presence').sort()).toEqual(['avatar', 'display_name', 'id']);
      expect(await privateJson(await send('POST', firstCard + '/response', first, { action: 'accept' }))).toEqual({
        invitation_id: joined.invitation_id,
        status: 'accepted',
        result_status: 'joined',
      });
      expect(await privateJson(await send('GET', firstCard, first))).toEqual({
        ...initial,
        status: 'accepted',
        available_seats: 0,
        result_status: 'joined',
        participation_status: 'joined',
        allowed_actions: [],
      });
      await privateProblem(await send('DELETE', sendPath + '/' + joined.invitation_id, owner), 'DELETE', revokeSpec,
        409, 'TRIP_INVITATION_ALREADY_ANSWERED');

      const secondPayload = payload(await candidate(draft.trip_id, second, secondFriendship));
      const full = await privateJson<Sent>(await send('POST', sendPath, owner, secondPayload));
      expect(full).toEqual({ invitation_id: expect.any(String), status: 'sent' });
      const secondCard = recipientPath(full.invitation_id);
      const identity = vi.spyOn(server.app.get(IdentityService), 'publicOrganizers').mockResolvedValueOnce(new Map());
      try {
        expect(await privateJson(await send('GET', secondCard, second))).toEqual({
          ...initial,
          invitation_id: full.invitation_id,
          viewer_id: second.id,
          trip: { ...initial.trip, organizer: null },
          available_seats: 0,
          allowed_actions: ['decline'],
        });
      }
      finally {
        identity.mockRestore();
      }
      await privateProblem(await send('POST', secondCard + '/response', second, { action: 'accept' }), 'POST', respondSpec,
        409, 'TRIP_INVITATION_FULL');
      for (let attempt = 0; attempt < 2; attempt++) {
        const revoked = await send('DELETE', sendPath + '/' + full.invitation_id, owner, undefined, { key: false });
        expect(revoked.status).toBe(204);
        privateHeaders(revoked);
        expect(await revoked.text()).toBe('');
      }
      await privateProblem(await send('GET', secondCard, second), 'GET', cardSpec, 404, 'NOT_FOUND');
      await privateProblem(await send('POST', secondCard + '/response', second, { action: 'decline' }), 'POST', respondSpec,
        404, 'NOT_FOUND');
      await privateProblem(await send('POST', sendPath, owner, secondPayload), 'POST', sendSpec,
        409, 'TRIP_INVITATION_CANDIDATE_CHANGED');
      expect((await factsFor(draft.trip_id)).map(fact => fact.invitation_id).sort())
        .toEqual([joined.invitation_id, full.invitation_id].sort());
    }, 30_000);

    it('fills search pages across hidden friends and binds the cursor to the viewer, trip and query', async () => {
      const publisher = await actor();
      const { path } = await published('open', publisher);
      const ids = Array.from({ length: 128 }, () => randomUUID()).sort();
      await identityPool.query(
        `INSERT INTO identity.users (id, email_normalized, display_name, email_verified_at, status)
           SELECT id, id::text || '@example.test',
                  CASE WHEN position <= 102 OR position = 118 THEN 'Алёна Мороз' ELSE 'Мария' END, now(),
                  CASE WHEN position BETWEEN 2 AND 102 THEN 'blocked' ELSE 'active' END
           FROM unnest($1::uuid[]) WITH ORDINALITY AS people(id, position)`,
        [ids],
      );
      await server.app.get(SocialDatabase).transaction(client => client.query(
        `INSERT INTO social.friendships (first_user_id, second_user_id)
           SELECT least($1::uuid, person), greatest($1::uuid, person) FROM unnest($2::uuid[]) person`,
        [publisher.id, ids],
      ));

      const first = await candidatePage(path, publisher, { q: '  АЛЁНА   мороз ', limit: '1' });
      expect(first.viewer_id).toBe(publisher.id);
      expect(first.items.map(item => item.user.id)).toEqual([ids[0]]);
      expect(first.next_cursor).toEqual(expect.stringMatching(/^.{1,160}$/u));
      const cursor = first.next_cursor!;
      const second = await candidatePage(path, publisher, { q: 'алена мороз', limit: '1', cursor });
      expect(second.items.map(item => item.user.id)).toEqual([ids[117]]);
      expect(second.next_cursor).toBeNull();
      expect(JSON.stringify([first, second])).not.toContain('friendship_id');
      const visible = [ids[0], ...ids.slice(102)];
      const defaultPage = await candidatePage(path, publisher);
      expect(defaultPage.items.map(item => item.user.id)).toEqual(visible.slice(0, 24));
      expect(defaultPage.next_cursor).not.toBeNull();
      const maximumPage = await candidatePage(path, publisher, { limit: '50' });
      expect(maximumPage.items.map(item => item.user.id)).toEqual(visible);
      expect(maximumPage.next_cursor).toBeNull();
      expect((await candidatePage(path, publisher, { q: 'я'.repeat(100) })).items).toEqual([]);

      const sameOwner = await published('open', publisher);
      const otherOwner = await published();
      const endpoint = '/friend-invitation-candidates?';
      for (const [target, viewer, query] of [
        [path, publisher, { q: 'мария', cursor }],
        [sameOwner.path, publisher, { q: 'алена мороз', cursor }],
        [otherOwner.path, owner, { q: 'алена мороз', cursor }],
        [path, publisher, { q: 'я'.repeat(101) }],
        [path, publisher, { limit: '0' }],
        [path, publisher, { limit: '51' }],
        [path, publisher, { cursor: 'a'.repeat(161) }],
      ] as const) {
        await privateProblem(await send('GET', target + endpoint + new URLSearchParams(query), viewer), 'GET',
          candidatesSpec, 400, 'INVALID_REQUEST');
      }
    }, 30_000);

    it('protects all five paths and returns the same not-found problem for inaccessible and missing resources', async () => {
      const { draft, path } = await published();
      const invited = await invite(draft.trip_id);
      const outsider = await actor();
      const sendPath = path + '/friend-invitations';
      const revokePath = sendPath + '/' + invited.invitationId;
      const cardPath = recipientPath(invited.invitationId);
      const responsePath = cardPath + '/response';
      const sendBody = { recipient_user_id: invited.recipient.id, candidate_version: invited.sendCommand.candidate_version };
      const responseBody = { action: 'decline' };
      for (const [method, target, spec, body] of [
        ['GET', path + '/friend-invitation-candidates', candidatesSpec, undefined],
        ['POST', sendPath, sendSpec, sendBody],
        ['DELETE', revokePath, revokeSpec, undefined],
        ['GET', cardPath, cardSpec, undefined],
        ['POST', responsePath, respondSpec, responseBody],
      ] as const) {
        await privateProblem(await send(method, target, undefined, body), method, spec, 401, 'SESSION_REQUIRED');
      }
      for (const [method, target, spec, viewer, body] of [
        ['POST', sendPath, sendSpec, owner, sendBody],
        ['DELETE', revokePath, revokeSpec, owner, undefined],
        ['POST', responsePath, respondSpec, invited.recipient, responseBody],
      ] as const) {
        for (const options of [{ csrf: 'invalid' }, { origin: 'https://other.example.test' }]) {
          await privateProblem(await send(method, target, viewer, body, options), method, spec, 403, 'CSRF_REJECTED');
        }
      }
      await privateProblem(await send('POST', sendPath, owner, sendBody, { key: false }), 'POST', sendSpec,
        400, 'INVALID_REQUEST');
      await privateProblem(await send('POST', responsePath, invited.recipient, responseBody, { key: false }), 'POST', respondSpec,
        400, 'INVALID_REQUEST');
      await privateProblem(await send('POST', sendPath, owner, { ...sendBody, friendship_id: invited.friendshipId }),
        'POST', sendSpec, 400, 'INVALID_REQUEST');
      await privateProblem(await send('POST', responsePath, invited.recipient, { ...responseBody, trip_id: draft.trip_id }),
        'POST', respondSpec, 400, 'INVALID_REQUEST');

      const missing = recipientPath(randomUUID());
      const { request_id: missingRequest, ...genericNotFound } = await privateProblem(
        await send('GET', missing, invited.recipient), 'GET', cardSpec, 404, 'NOT_FOUND',
      );
      for (const [method, target, spec, viewer, body] of [
        ['GET', path + '/friend-invitation-candidates', candidatesSpec, outsider, undefined],
        ['POST', sendPath, sendSpec, outsider, sendBody],
        ['DELETE', revokePath, revokeSpec, outsider, undefined],
        ['GET', cardPath, cardSpec, owner, undefined],
        ['GET', cardPath, cardSpec, outsider, undefined],
        ['POST', responsePath, respondSpec, outsider, responseBody],
        ['POST', missing + '/response', respondSpec, invited.recipient, responseBody],
      ] as const) {
        const { request_id, ...shape } = await privateProblem(await send(method, target, viewer, body), method, spec,
          404, 'NOT_FOUND');
        expect(request_id).not.toBe(missingRequest);
        expect(shape).toEqual(genericNotFound);
      }
      expect(await privateJson(await send('GET', cardPath, invited.recipient))).toMatchObject({ status: 'sent' });
      expect(await factsFor(draft.trip_id)).toHaveLength(1);
    }, 30_000);

    it('keeps the original response key usable after a Social dependency failure', async () => {
      const { draft, path } = await published('request');
      const invited = await invite(draft.trip_id);
      const cardPath = recipientPath(invited.invitationId);
      const replyPath = cardPath + '/response';
      const options = { key: randomUUID() };
      const replyBody = { action: 'apply' };
      expect(await privateJson(await send('GET', cardPath, invited.recipient))).toMatchObject({
        status: 'sent',
        admission_mode: 'request',
        allowed_actions: expect.arrayContaining(['apply', 'decline']),
      });
      const active = vi.spyOn(friendships(), 'activeFriendshipId').mockRejectedValueOnce(dependencyUnavailable);
      try {
        await privateProblem(await send('POST', replyPath, invited.recipient, replyBody, options), 'POST', respondSpec,
          503, 'DEPENDENCY_UNAVAILABLE');
      }
      finally {
        active.mockRestore();
      }
      expect(await privateJson(await send('GET', cardPath, invited.recipient))).toMatchObject({
        status: 'sent',
        result_status: null,
        participation_status: null,
      });
      expect((await roster(path)).items).toEqual([]);
      expect(await applicationFactsFor(draft.trip_id)).toEqual([]);
      const applied = { invitation_id: invited.invitationId, status: 'accepted', result_status: 'pending' };
      expect(await privateJson(await send('POST', replyPath, invited.recipient, replyBody, options))).toEqual(applied);
      expect(await privateJson(await send('POST', replyPath, invited.recipient, replyBody, options))).toEqual(applied);
      expect(await applicationFactsFor(draft.trip_id)).toHaveLength(1);
    }, 30_000);

    it('sends one invitation while twelve HTTP requests share the ten Travel connections', async () => {
      const { draft, path } = await published();
      const friend = await actor();
      const friendship = await befriend(friend);
      const body = payload(await candidate(draft.trip_id, friend, friendship));
      const service = invitations();
      const originalSend = service.send.bind(service);
      const gate = barrier<number>();
      let entered = 0;
      const gatedSend = vi.spyOn(service, 'send').mockImplementation((tripId, principal, input, checks) => {
        let held = false;
        return originalSend(tripId, {
          ...principal,
          confirmSession: async () => {
            await principal.confirmSession();
            if (!held) {
              held = true;
              entered++;
              await gate.hold(entered);
            }
          },
        }, input, checks);
      });

      const responses = Promise.all(Array.from({ length: 12 }, () =>
        send('POST', path + '/friend-invitations', owner, body)));
      try {
        await expect.poll(() => entered, { timeout: 3_000, interval: 20 }).toBe(10);
      }
      finally {
        gate.release();
        await responses.finally(() => gatedSend.mockRestore());
      }
      const sent = await Promise.all((await responses).map(response => privateJson<Sent>(response)));
      expect(sent).toEqual(Array.from({ length: 12 }, () => ({
        invitation_id: sent[0]!.invitation_id,
        status: 'sent',
      })));
      expect(await factsFor(draft.trip_id)).toEqual([expect.objectContaining({ invitation_id: sent[0]!.invitation_id })]);
    }, 30_000);

    async function retitle(path: string, route: Route, title: string) {
      const current = await json<Draft>(await send('GET', path + '/draft', owner), 200);
      const changed = await json<Draft>(await send('PATCH', path, owner, {
        trip_revision_id: current.trip_revision_id,
        title,
      }), 200);
      return publish(path, manifest(changed, route));
    }

    it('uses the newer Geo manifest if the trip is republished before sending acquires the Travel lock', async () => {
      const { draft, path, route } = await published();
      const friend = await actor();
      const friendship = await befriend(friend);
      const body = payload(await candidate(draft.trip_id, friend, friendship));
      const service = invitations();
      const originalSend = service.send.bind(service);
      const catalog = server.app.get(PublicCatalog);
      const geo = vi.spyOn(server.app.get(GeoPublicationService), 'readSummaries');
      const before = await catalog.candidate(draft.trip_id);
      let replacement: Operation | undefined;
      const interceptedSend = vi.spyOn(service, 'send').mockImplementationOnce(async (...args) => {
        replacement = await retitle(path, route, 'Новое название перед отправкой');
        return originalSend(...args);
      });
      try {
        const options = { key: randomUUID() };
        const sent = await privateJson<Sent>(await send('POST', path + '/friend-invitations', owner, body, options));
        expect(sent).toEqual({ invitation_id: expect.any(String), status: 'sent' });
        expect(replacement?.publication_id).toEqual(expect.any(String));
        expect(replacement?.publication_id).not.toBe(before?.publication_id);
        const fresh = await catalog.candidate(draft.trip_id);
        expect(fresh?.publication_id).toBe(replacement?.publication_id);
        expect(geo.mock.calls.flatMap(([manifests]) => manifests).filter(value => value.tripId === draft.trip_id))
          .toEqual([expect.objectContaining({ operationId: fresh?.operationId })]);
        expect(interceptedSend.mock.calls.map(([, , input]) => input.key)).toEqual([options.key, options.key]);
        expect(await factsFor(draft.trip_id)).toEqual([expect.objectContaining({ invitation_id: sent.invitation_id })]);
      }
      finally {
        interceptedSend.mockRestore();
        geo.mockRestore();
      }
    }, 30_000);

    it.each(['before', 'after'] as const)('returns a fresh card if a new publication commits %s the first Geo read', async (timing) => {
      const { draft, path, route } = await published();
      const invited = await invite(draft.trip_id);
      const service = server.app.get(GeoPublicationService);
      const readSummaries = service.readSummaries.bind(service);
      const title = 'Новое название при чтении карточки';
      const geo = vi.spyOn(service, 'readSummaries').mockImplementationOnce(async (manifests) => {
        if (timing === 'before') {
          await retitle(path, route, title);
          await service.release(manifests[0]!.operationId, draft.trip_id);
          return readSummaries(manifests);
        }
        const current = await readSummaries(manifests);
        await retitle(path, route, title);
        return current;
      });
      try {
        expect(await privateJson(await send('GET', recipientPath(invited.invitationId), invited.recipient))).toMatchObject({
          invitation_id: invited.invitationId,
          status: 'sent',
          trip: { trip_id: draft.trip_id, title },
        });
        if (timing === 'before') {
          await expect(geo.mock.results[0]?.value).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
          geo.mockClear();
          geo.mockRejectedValueOnce(dependencyUnavailable);
          await privateProblem(await send('GET', recipientPath(invited.invitationId), invited.recipient), 'GET', cardSpec,
            503, 'DEPENDENCY_UNAVAILABLE');
          expect(geo).toHaveBeenCalledTimes(1);
        }
      }
      finally {
        geo.mockRestore();
      }
    }, 30_000);
  });

  function recipientChecks(recipient: Actor) {
    return {
      confirmPublicRoute: (publicationId: string, tripId: string) => checks(tripId).confirmPublicRoute(publicationId),
      activeFriendshipId: (organizerId: string) => friendships().activeFriendshipId(recipient.id, organizerId),
    };
  }

  async function invite(tripId: string) {
    const recipient = await actor();
    const friendshipId = await befriend(recipient);
    const row = await candidate(tripId, recipient, friendshipId);
    const sendCommand = command(row);
    const sent = await invitations().send(tripId, editor(), sendCommand, checks(tripId));
    return {
      recipient,
      friendshipId,
      invitationId: sent.invitation_id,
      sendCommand,
    };
  }

  type SentInvitation = Awaited<ReturnType<typeof invite>>;
  type ReplyAction = 'apply' | 'accept' | 'decline';

  function view({ invitationId, recipient }: SentInvitation) {
    return invitations().recipientState(invitationId, editor(recipient), recipientChecks(recipient));
  }

  function reply({ invitationId, recipient }: SentInvitation, action: ReplyAction, key = randomUUID(),
    confirm = recipientChecks(recipient)) {
    return invitations().respond(invitationId, editor(recipient), { action, key }, confirm);
  }

  function enrollment(path: string, recipient: Actor, mode: 'open' | 'request') {
    return send('POST', path + '/applications', recipient, { admission_mode: mode }).then(response => json(response, 200));
  }

  function roster(path: string) {
    return send('GET', path + '/roster', owner).then(response => json<{
      occupied_slots: number;
      items: { id: string; user_id: string; status: string }[];
    }>(response, 200));
  }

  async function reviseAdmission(path: string, route: Route, mode: 'open' | 'request') {
    const current = await json<Draft>(await send('GET', path + '/draft', owner), 200);
    const edited = await json<Draft>(await send('PATCH', path, owner, {
      trip_revision_id: current.trip_revision_id,
      admission_mode: mode,
    }), 200);
    return manifest(edited, route);
  }

  async function applicationFactsFor(tripId: string) {
    return (await server.app.get(TripApplications).applicationFacts()).filter(fact => fact.trip_id === tripId);
  }

  function barrier<T>() {
    let arrive!: (value: T) => void;
    let release!: () => void;
    const entered = new Promise<T>((resolve) => {
      arrive = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      entered,
      release,
      hold(value: T) {
        arrive(value);
        return released;
      },
    };
  }

  async function waitForTripLock(blocker: number) {
    const database = server.app.get(TravelDatabase);
    await expect.poll(() => database.transaction(async (client) => {
      const { rows } = await client.query<{ blocked: boolean }>(
        `SELECT EXISTS (
           SELECT FROM pg_stat_activity activity
           WHERE activity.datname = current_database() AND $1 = ANY(pg_blocking_pids(activity.pid))
         ) AS blocked`,
        [blocker],
      );
      return rows[0]!.blocked;
    }), { timeout: 3_000, interval: 40 }).toBe(true);
  }

  it('serializes friend invitation responses for the last seat', async () => {
    const { draft, path } = await published();
    const first = await invite(draft.trip_id);
    const second = await invite(draft.trip_id);
    const invited = [first, second];
    for (const { invitationId, recipient } of invited) {
      const state = await invitations().recipientState(invitationId, editor(recipient), recipientChecks(recipient));
      expect(state).toMatchObject({
        invitation_id: invitationId,
        trip_id: draft.trip_id,
        organizer_user_id: owner.id,
        status: 'sent',
        admission_mode: 'open',
        available_seats: 1,
        result_status: null,
        participation_status: null,
        allowed_actions: expect.arrayContaining(['accept', 'decline']),
      });
    }

    const keys = [randomUUID(), randomUUID()];
    const attempts = await Promise.allSettled(invited.map((invitation, index) => reply(invitation, 'accept', keys[index]!)));
    const winner = attempts.findIndex(attempt => attempt.status === 'fulfilled');
    expect(winner).toBeGreaterThanOrEqual(0);
    const loser = 1 - winner;
    expect(attempts[winner]).toEqual({
      status: 'fulfilled',
      value: { invitation_id: invited[winner]!.invitationId, status: 'accepted', result_status: 'joined' },
    });
    expect(attempts[loser]).toMatchObject({ status: 'rejected', reason: { code: 'TRIP_INVITATION_FULL' } });
    const full = await roster(path);
    expect(full).toMatchObject({
      occupied_slots: 1,
      items: [expect.objectContaining({ user_id: invited[winner]!.recipient.id, status: 'joined' })],
    });
    const { invitationId, recipient } = invited[loser]!;
    expect(await invitations().recipientState(invitationId, editor(recipient), recipientChecks(recipient))).toMatchObject({
      status: 'sent',
      available_seats: 0,
      allowed_actions: ['decline'],
      result_status: null,
      participation_status: null,
    });
    expect((await send('PUT', path + '/roster/' + full.items[0]!.id, owner, { action: 'remove' })).status).toBe(204);
    expect(await view(invited[loser]!)).toMatchObject({ status: 'sent', available_seats: 1, allowed_actions: ['accept', 'decline'] });
    expect(await reply(invited[loser]!, 'accept', keys[loser]!)).toEqual({ invitation_id: invitationId, status: 'accepted', result_status: 'joined' });
    expect(await roster(path)).toMatchObject({ occupied_slots: 1, items: [{ user_id: recipient.id, status: 'joined' }] });
  }, 30_000);

  it('lets the addressed friend decline while the only request-mode seat is occupied', async () => {
    const { draft, path } = await published('request');
    const invited = await invite(draft.trip_id);
    expect(await enrollment(path, visitor, 'request')).toEqual({ status: 'pending' });
    const original = (await roster(path)).items[0]!;
    expect((await send('PUT', path + '/roster/' + original.id, owner, { action: 'accept' })).status).toBe(204);
    const full = await roster(path);

    expect(await view(invited)).toMatchObject({ status: 'sent', available_seats: 0, allowed_actions: ['decline'] });
    await expect(reply(invited, 'apply')).rejects.toMatchObject({ code: 'TRIP_INVITATION_FULL' });
    await expect(invitations().recipientState(invited.invitationId, editor(visitor), recipientChecks(visitor)))
      .rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(invitations().respond(invited.invitationId, editor(visitor), { action: 'decline', key: randomUUID() }, recipientChecks(visitor)))
      .rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(invitations().revoke(draft.trip_id, invited.invitationId, editor(visitor), checks(draft.trip_id, visitor).activeFriendshipId))
      .rejects.toMatchObject({ code: 'NOT_FOUND' });
    const key = randomUUID();
    const result = await reply(invited, 'decline', key);
    expect(result).toEqual({ invitation_id: invited.invitationId, status: 'declined', result_status: null });
    expect(await reply(invited, 'decline', key)).toEqual(result);
    await expect(reply(invited, 'apply')).rejects.toMatchObject({ code: 'TRIP_INVITATION_ALREADY_ANSWERED' });
    expect(await view(invited)).toMatchObject({ status: 'declined', result_status: null, allowed_actions: [] });
    expect(await roster(path)).toEqual(full);
    expect(await factsFor(draft.trip_id)).toHaveLength(1);
  }, 30_000);

  it('reuses an existing application and keeps its historical result after later roster changes', async () => {
    const { draft, path } = await published('request');
    const invited = await invite(draft.trip_id);
    expect(await enrollment(path, invited.recipient, 'request')).toEqual({ status: 'pending' });
    const pending = await roster(path);
    expect(pending.items).toMatchObject([{ user_id: invited.recipient.id, status: 'pending' }]);
    const application = pending.items[0]!;
    const initialFacts = await applicationFactsFor(draft.trip_id);
    expect(initialFacts).toEqual([expect.objectContaining({ application_id: application.id })]);
    expect(await view(invited)).toMatchObject({
      status: 'sent',
      result_status: null,
      participation_status: 'pending',
      allowed_actions: [],
    });
    await expect(reply(invited, 'decline')).rejects.toMatchObject({ code: 'TRIP_INVITATION_PARTICIPATION_EXISTS' });

    const key = randomUUID();
    const accepted = await reply(invited, 'apply', key);
    expect(accepted).toEqual({ invitation_id: invited.invitationId, status: 'accepted', result_status: 'pending' });
    expect(await roster(path)).toEqual(pending);
    expect(await applicationFactsFor(draft.trip_id)).toEqual(initialFacts);
    expect((await send('PUT', path + '/roster/' + application.id, owner, { action: 'accept' })).status).toBe(204);
    expect(await view(invited)).toMatchObject({
      status: 'accepted',
      result_status: 'pending',
      participation_status: 'joined',
      allowed_actions: [],
    });

    const participant = (await roster(path)).items[0]!;
    expect((await send('PUT', path + '/roster/' + participant.id, owner, { action: 'remove' })).status).toBe(204);
    expect(await view(invited)).toMatchObject({
      status: 'accepted',
      result_status: 'pending',
      participation_status: null,
      allowed_actions: [],
    });
    expect(await reply(invited, 'apply', key)).toEqual(accepted);
    await expect(reply(invited, 'decline', key)).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(await roster(path)).toMatchObject({ occupied_slots: 0, items: [] });
  }, 30_000);

  it('reuses an ordinary open enrollment and rejects a late decline', async () => {
    const { draft, path } = await published();
    const invited = await invite(draft.trip_id);
    expect(await enrollment(path, invited.recipient, 'open')).toEqual({ status: 'joined' });
    const joined = await roster(path);
    expect(joined.items).toMatchObject([{ user_id: invited.recipient.id, status: 'joined' }]);
    expect(await view(invited)).toMatchObject({
      status: 'sent',
      result_status: null,
      participation_status: 'joined',
      allowed_actions: [],
    });
    await expect(reply(invited, 'decline')).rejects.toMatchObject({ code: 'TRIP_INVITATION_PARTICIPATION_EXISTS' });
    expect(await reply(invited, 'accept')).toEqual({ invitation_id: invited.invitationId, status: 'accepted', result_status: 'joined' });
    expect(await roster(path)).toEqual(joined);
    expect(await applicationFactsFor(draft.trip_id)).toEqual([]);
    expect(await factsFor(draft.trip_id)).toHaveLength(1);
  }, 30_000);

  it('requires an explicit action after changing the published admission mode', async () => {
    const { draft, path, route } = await published();
    const invited = await invite(draft.trip_id);
    const updated = await reviseAdmission(path, route, 'request');
    expect(await view(invited)).toMatchObject({ status: 'sent', admission_mode: 'open' });
    await publish(path, updated);
    await expect(reply(invited, 'accept')).rejects.toMatchObject({ code: 'TRIP_INVITATION_ADMISSION_CHANGED' });
    expect(await roster(path)).toMatchObject({ occupied_slots: 0, items: [] });
    expect(await applicationFactsFor(draft.trip_id)).toEqual([]);
    expect(await view(invited)).toMatchObject({ status: 'sent', admission_mode: 'request', allowed_actions: expect.arrayContaining(['apply', 'decline']) });
    const key = randomUUID();
    const result = await reply(invited, 'apply', key);
    expect(result).toEqual({ invitation_id: invited.invitationId, status: 'accepted', result_status: 'pending' });
    const state = await roster(path);
    expect(state).toMatchObject({ occupied_slots: 0, items: [{ user_id: invited.recipient.id, status: 'pending' }] });
    expect(await reply(invited, 'apply', key)).toEqual(result);
    expect(await applicationFactsFor(draft.trip_id)).toEqual([expect.objectContaining({ application_id: state.items[0]!.id })]);
  }, 30_000);

  it('keeps an existing request pending instead of upgrading it when the trip switches to open', async () => {
    const { draft, path, route } = await published('request');
    const invited = await invite(draft.trip_id);
    expect(await enrollment(path, invited.recipient, 'request')).toEqual({ status: 'pending' });
    const pending = await roster(path);
    await publish(path, await reviseAdmission(path, route, 'open'));
    expect(await view(invited)).toMatchObject({
      status: 'sent',
      admission_mode: 'open',
      participation_status: 'pending',
      allowed_actions: [],
    });
    await expect(reply(invited, 'accept')).rejects.toMatchObject({ code: 'TRIP_INVITATION_PARTICIPATION_EXISTS' });
    const after = await roster(path);
    expect(after.occupied_slots).toBe(0);
    expect(after.items).toEqual(pending.items);
    expect(await applicationFactsFor(draft.trip_id)).toEqual([expect.objectContaining({ application_id: pending.items[0]!.id })]);
  }, 30_000);

  it('retries the same command after an unavailable Social check without writing participation or an answer', async () => {
    const { draft, path } = await published();
    const invited = await invite(draft.trip_id);
    const key = randomUUID();
    const original = await view(invited);
    const failed = {
      ...recipientChecks(invited.recipient),
      activeFriendshipId: () => Promise.reject(dependencyUnavailable),
    };
    await expect(reply(invited, 'accept', key, failed)).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    expect(await view(invited)).toEqual(original);
    expect(await roster(path)).toMatchObject({ occupied_slots: 0, items: [] });
    expect(await applicationFactsFor(draft.trip_id)).toEqual([]);
    await server.app.get(TravelDatabase).transaction(async (client) => {
      const { rowCount } = await client.query(
        'SELECT FROM travel.trip_friend_invitation_commands WHERE actor_user_id = $1 AND idempotency_key = $2',
        [invited.recipient.id, key],
      );
      expect(rowCount).toBe(0);
    });
    expect(await reply(invited, 'accept', key)).toEqual({ invitation_id: invited.invitationId, status: 'accepted', result_status: 'joined' });
    expect(await roster(path)).toMatchObject({ occupied_slots: 1, items: [{ user_id: invited.recipient.id, status: 'joined' }] });
    expect(await factsFor(draft.trip_id)).toHaveLength(1);
  }, 30_000);

  it('rejects a response key already used by the same actor for sending to another trip', async () => {
    const { draft, path } = await published();
    const invited = await invite(draft.trip_id);
    const { recipient, friendshipId } = invited;
    const { draft: other } = await published('open', recipient);
    const forOwner = await candidate(other.trip_id, owner, friendshipId, recipient);
    const key = randomUUID();
    const input = command(forOwner, key);
    const sent = await invitations().send(other.trip_id, editor(recipient), input, checks(other.trip_id, recipient));
    const before = await view(invited);

    await expect(reply(invited, 'accept', key)).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(await view(invited)).toEqual(before);
    expect(await roster(path)).toMatchObject({ occupied_slots: 0, items: [] });
    expect(await invitations().send(other.trip_id, editor(recipient), input, checks(other.trip_id, recipient))).toEqual(sent);
    expect(await factsFor(other.trip_id)).toEqual([expect.objectContaining({ invitation_id: sent.invitation_id })]);
  }, 30_000);

  it.each(['revoke', 'respond'] as const)('serializes revocation and response when %s holds the trip lock first', async (firstAction) => {
    const { draft, path } = await published();
    const invited = await invite(draft.trip_id);
    const answerKey = randomUUID();
    const revoke = () => invitations().revoke(draft.trip_id, invited.invitationId, editor(), checks(draft.trip_id).activeFriendshipId);
    const accept = () => reply(invited, 'accept', answerKey);
    const revokeFirst = firstAction === 'revoke';

    const database = server.app.get(TravelDatabase);
    const transaction = database.transaction.bind(database);
    const commit = barrier<number>();
    const pause = vi.spyOn(database, 'transaction').mockImplementationOnce(execute => transaction(async (client) => {
      const response = await execute(client);
      const { rows } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      await commit.hold(rows[0]!.pid);
      return response;
    }));

    const first = revokeFirst ? revoke() : accept();
    let completion: Promise<PromiseSettledResult<Awaited<typeof first>>[]> = Promise.allSettled([first]);
    try {
      const blocker = await Promise.race([commit.entered, first.then(() => {
        throw new Error('First operation did not stop before commit');
      })]);
      const second = revokeFirst ? accept() : revoke();
      completion = Promise.allSettled([first, second]);
      await waitForTripLock(blocker);
      commit.release();
      const [earlier, later] = await completion;
      if (revokeFirst) {
        expect(earlier).toEqual({ status: 'fulfilled', value: undefined });
        expect(later).toMatchObject({ status: 'rejected', reason: { code: 'NOT_FOUND' } });
        await expect(view(invited)).rejects.toMatchObject({ code: 'NOT_FOUND' });
        expect(await roster(path)).toMatchObject({ occupied_slots: 0, items: [] });
        await expect(revoke()).resolves.toBeUndefined();
      }
      else {
        const joined = { invitation_id: invited.invitationId, status: 'accepted', result_status: 'joined' };
        expect(earlier).toEqual({ status: 'fulfilled', value: joined });
        expect(later).toMatchObject({ status: 'rejected', reason: { code: 'TRIP_INVITATION_ALREADY_ANSWERED' } });
        expect(await view(invited)).toMatchObject({ status: 'accepted', result_status: 'joined', participation_status: 'joined' });
        expect(await roster(path)).toMatchObject({ occupied_slots: 1, items: [{ user_id: invited.recipient.id, status: 'joined' }] });
        expect(await accept()).toEqual(joined);
      }
      expect(await factsFor(draft.trip_id)).toHaveLength(1);
    }
    finally {
      commit.release();
      pause.mockRestore();
      await completion;
    }
  }, 30_000);

  it.each(['before', 'after'] as const)('matches a friendship ending %s the authoritative Social check', async (order) => {
    const { draft, path } = await published();
    const invited = await invite(draft.trip_id);
    const inspect = recipientChecks(invited.recipient);
    const cutoff = barrier<void>();
    const readFriendship = vi.fn(async (organizerId: string) => {
      if (order === 'before') {
        await cutoff.hold(undefined);
      }
      const observed = await inspect.activeFriendshipId(organizerId);
      expect(observed).toBe(order === 'before' ? null : invited.friendshipId);
      if (order === 'after') {
        await cutoff.hold(undefined);
      }
      return observed;
    });
    const key = randomUUID();
    const response = reply(invited, 'accept', key, { ...inspect, activeFriendshipId: readFriendship });
    const completion = Promise.allSettled([response]);
    try {
      await Promise.race([cutoff.entered, response.then(() => {
        throw new Error('Response did not reach the Social check');
      })]);
      await friendships().endFriendship(invited.recipient.id, invited.friendshipId);
      expect(await friendships().activeFriendshipId(owner.id, invited.recipient.id)).toBeNull();
      cutoff.release();
      const [result] = await completion;
      expect(readFriendship).toHaveBeenCalledExactlyOnceWith(owner.id);
      if (order === 'before') {
        expect(result).toMatchObject({ status: 'rejected', reason: { code: 'NOT_FOUND' } });
        expect(await roster(path)).toMatchObject({ occupied_slots: 0, items: [] });
        const confirm = checks(draft.trip_id);
        const closed = { invitation_id: invited.invitationId, status: 'closed' };
        expect(await invitations().send(draft.trip_id, editor(), invited.sendCommand, confirm)).toEqual(closed);
        await expect(invitations().revoke(draft.trip_id, invited.invitationId, editor(), confirm.activeFriendshipId)).resolves.toBeUndefined();
        expect(await invitations().send(draft.trip_id, editor(), invited.sendCommand, confirm)).toEqual(closed);
      }
      else {
        expect(result).toEqual({
          status: 'fulfilled',
          value: { invitation_id: invited.invitationId, status: 'accepted', result_status: 'joined' },
        });
        expect(await roster(path)).toMatchObject({ occupied_slots: 1, items: [{ user_id: invited.recipient.id, status: 'joined' }] });
      }
      await expect(view(invited)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(reply(invited, 'accept', key)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(await factsFor(draft.trip_id)).toHaveLength(1);
    }
    finally {
      cutoff.release();
      await completion;
    }
  }, 30_000);

  it('creates one invitation and one durable fact for concurrent sends from the same candidate', async () => {
    const { draft } = await published();
    const friend = await actor();
    const friendshipId = await befriend(friend);
    const row = await candidate(draft.trip_id, friend, friendshipId);
    expect(row).toEqual({
      recipient_user_id: friend.id,
      status: 'available',
      candidate_version: expect.any(String),
      invitation_id: null,
    });
    const first = command(row);
    const edited = editor();
    const confirm = checks(draft.trip_id);
    const results = await Promise.all([first, command(row), first].map(input =>
      invitations().send(draft.trip_id, edited, input, confirm)));
    const invited = results[0]!;
    expect(invited).toEqual({ invitation_id: expect.stringMatching(/^[a-f0-9-]{36}$/), status: 'sent' });
    expect(results).toEqual([invited, invited, invited]);
    expect(await candidate(draft.trip_id, friend, friendshipId)).toMatchObject({ status: 'sent', invitation_id: invited.invitation_id });

    const savedFacts = await factsFor(draft.trip_id);
    expect(savedFacts).toEqual([{
      event_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
      event_type: 'trip.friend_invitation.created',
      event_version: 1,
      invitation_id: invited.invitation_id,
      trip_id: draft.trip_id,
      organizer_user_id: owner.id,
      recipient_user_id: friend.id,
      occurred_at: expect.any(String),
    }]);
    expect(savedFacts[0]!.occurred_at).toBe(new Date(savedFacts[0]!.occurred_at).toISOString());
    await invitations().acknowledgeFacts([invited.invitation_id]);
    expect(await factsFor(draft.trip_id)).toEqual(savedFacts);
    await invitations().acknowledgeFacts([savedFacts[0]!.event_id]);
    expect(await factsFor(draft.trip_id)).toEqual([]);
    expect(await invitations().send(draft.trip_id, edited, first, confirm)).toEqual(invited);
    expect(await factsFor(draft.trip_id)).toEqual([]);
  }, 30_000);

  it.each(['declined', 'revoked'] as const)('replays the original key after %s and requires an explicit new candidate', async (status) => {
    const { draft } = await published('request');
    const friend = await actor();
    const friendshipId = await befriend(friend);
    const tripId = draft.trip_id;
    const initial = await candidate(tripId, friend, friendshipId);
    const first = command(initial);
    const delayed = command(initial);
    const edited = editor();
    const confirm = checks(tripId);
    const sent = await invitations().send(tripId, edited, first, confirm);
    await resolveInvitation(sent.invitation_id, status);

    await expect(invitations().send(tripId, edited, delayed, confirm)).rejects.toMatchObject(candidateChanged);
    expect(await invitations().send(tripId, edited, first, confirm)).toEqual({ invitation_id: sent.invitation_id, status });
    const current = await candidate(tripId, friend, friendshipId);
    expect(current.status).toBe(status === 'declined' ? 'declined' : 'available');
    expect(current.candidate_version).not.toBe(initial.candidate_version);
    const replacement = await invitations().send(tripId, edited, command(current), confirm);
    expect(replacement).toMatchObject({ status: 'sent' });
    expect(replacement.invitation_id).not.toBe(sent.invitation_id);
    expect(await invitations().send(tripId, edited, first, confirm)).toEqual({ invitation_id: sent.invitation_id, status });
    expect((await factsFor(tripId)).map(fact => fact.invitation_id).sort()).toEqual([sent.invitation_id, replacement.invitation_id].sort());
  }, 30_000);

  it('rejects a delayed candidate once the published enrollment deadline has passed', async () => {
    const { draft, path, route } = await published();
    const friend = await actor();
    const friendshipId = await befriend(friend);
    const tripId = draft.trip_id;
    const initial = await candidate(tripId, friend, friendshipId);
    const first = command(initial);
    const edited = editor();
    const confirm = checks(tripId);
    const sent = await invitations().send(tripId, edited, first, confirm);

    const current = await json<Draft>(await send('GET', path + '/draft', owner), 200);
    const expired = await json<Draft>(await send('PATCH', path, owner, {
      trip_revision_id: current.trip_revision_id,
      start_date: '2000-01-01',
      end_date: '2000-01-02',
    }), 200);
    await publish(path, manifest(expired, route));
    expect(await json(await send('GET', publicPath + '/' + tripId, friend), 200)).toMatchObject({ applications_open: false });
    await expect(invitations().send(tripId, edited, command(initial), confirm)).rejects.toMatchObject(candidateChanged);
    expect(await invitations().send(tripId, edited, first, confirm)).toEqual({ invitation_id: sent.invitation_id, status: 'closed' });

    const another = await actor();
    const anotherFriendship = await befriend(another);
    const closed = await candidate(tripId, another, anotherFriendship);
    await expect(invitations().send(tripId, edited, command(closed), confirm)).rejects.toMatchObject({
      code: 'TRIP_INVITATION_ENROLLMENT_CLOSED',
    });
    expect(await factsFor(tripId)).toEqual([expect.objectContaining({ invitation_id: sent.invitation_id })]);
  }, 30_000);

  it('does not reuse a candidate or reactivate an invitation after a friendship period ends', async () => {
    const { draft } = await published();
    const friend = await actor();
    const previousFriendship = await befriend(friend);
    const tripId = draft.trip_id;
    const initial = await candidate(tripId, friend, previousFriendship);
    const first = command(initial);
    const edited = editor();
    const confirm = checks(tripId);
    const sent = await invitations().send(tripId, edited, first, confirm);
    const stale = command(initial);

    await friendships().endFriendship(friend.id, previousFriendship);
    expect(await friendships().activeFriendshipId(owner.id, friend.id)).toBeNull();
    await expect(invitations().send(tripId, edited, stale, confirm)).rejects.toMatchObject(candidateChanged);
    expect(await invitations().send(tripId, edited, first, confirm)).toEqual({ invitation_id: sent.invitation_id, status: 'closed' });
    expect(await factsFor(tripId)).toEqual([expect.objectContaining({ invitation_id: sent.invitation_id })]);

    const replacementFriendship = await befriend(friend);
    expect(replacementFriendship).not.toBe(previousFriendship);
    await expect(invitations().send(tripId, edited, stale, confirm)).rejects.toMatchObject(candidateChanged);
    const current = await candidate(tripId, friend, replacementFriendship);
    expect(current).toMatchObject({ status: 'available', invitation_id: null });
    expect(current.candidate_version).not.toBe(initial.candidate_version);
    const replacement = await invitations().send(tripId, edited, command(current, stale.key), confirm);
    expect(replacement).toMatchObject({ status: 'sent' });
    expect(replacement.invitation_id).not.toBe(sent.invitation_id);
    expect(await invitations().send(tripId, edited, first, confirm)).toEqual({ invitation_id: sent.invitation_id, status: 'closed' });
    expect((await factsFor(tripId)).map(fact => fact.invitation_id).sort()).toEqual([sent.invitation_id, replacement.invitation_id].sort());
  }, 30_000);

  it('rejects a foreign owner and a publication denied by the route check', async () => {
    const { draft } = await published();
    const friend = await actor();
    const friendshipId = await befriend(friend);
    const tripId = draft.trip_id;
    const initial = await candidate(tripId, friend, friendshipId);
    const input = command(initial);
    await expect(candidate(tripId, friend, friendshipId, visitor)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(invitations().send(tripId, editor(visitor), input, checks(tripId, visitor))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(invitations().send(tripId, editor(), input, {
      ...checks(tripId),
      confirmPublicRoute: async () => false,
    })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(await factsFor(tripId)).toEqual([]);
    expect(await candidate(tripId, friend, friendshipId)).toEqual(initial);
    expect(await invitations().send(tripId, editor(), input, checks(tripId))).toMatchObject({ status: 'sent' });
    expect(await factsFor(tripId)).toHaveLength(1);
  }, 30_000);

  it.each(['open', 'request'] as const)('sends an invitation in %s mode while the only seat is occupied', async (mode) => {
    const { draft, path } = await published(mode);
    const tripId = draft.trip_id;
    const joined = await json<{ status: string }>(await send('POST', path + '/applications', visitor, { admission_mode: mode }), 200);
    expect(joined).toEqual({ status: mode === 'open' ? 'joined' : 'pending' });
    if (mode === 'request') {
      const roster = await json<{ items: { id: string; user_id: string }[] }>(await send('GET', path + '/roster', owner), 200);
      const application = roster.items.find(item => item.user_id === visitor.id);
      expect(application).toBeDefined();
      expect((await send('PUT', path + '/roster/' + application!.id, owner, { action: 'accept' })).status).toBe(204);
    }

    const friend = await actor();
    const friendshipId = await befriend(friend);
    const initial = await candidate(tripId, friend, friendshipId);
    const before = await json(await send('GET', path + '/roster', owner), 200);
    expect(before).toMatchObject({ occupied_slots: 1, capacity: 1, can_accept: false });
    expect(await json(await send('GET', publicPath + '/' + tripId, friend), 200)).toMatchObject({ applications_open: false });
    const invited = await invitations().send(tripId, editor(), command(initial), checks(tripId));
    expect(invited).toMatchObject({ status: 'sent' });
    expect(await json(await send('GET', path + '/roster', owner), 200)).toEqual(before);
    expect(await factsFor(tripId)).toEqual([expect.objectContaining({ invitation_id: invited.invitation_id })]);
  }, 30_000);

  it('keeps an idempotency key scoped to one command even when two trips send concurrently', async () => {
    const { draft: first } = await published();
    const { draft: second } = await published();
    const friend = await actor();
    const friendshipId = await befriend(friend);
    const key = randomUUID();
    const edited = editor();
    const ids = [first.trip_id, second.trip_id];
    const commands = await Promise.all(ids.map(async tripId => command(await candidate(tripId, friend, friendshipId), key)));
    const replies = await Promise.allSettled(ids.map((tripId, index) =>
      invitations().send(tripId, edited, commands[index]!, checks(tripId))));
    const successful = replies.filter(reply => reply.status === 'fulfilled');
    const rejected = replies.filter(reply => reply.status === 'rejected');
    expect(successful).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    const winningIndex = replies.findIndex(reply => reply.status === 'fulfilled');
    const losingIndex = 1 - winningIndex;
    const result = successful[0]!.value;
    expect(await factsFor(ids[winningIndex]!)).toEqual([expect.objectContaining({ invitation_id: result.invitation_id })]);
    expect(await factsFor(ids[losingIndex]!)).toEqual([]);
    expect(await invitations().send(ids[winningIndex]!, edited, commands[winningIndex]!, checks(ids[winningIndex]!))).toEqual(result);
    const changed = { ...commands[winningIndex]!, candidate_version: commands[losingIndex]!.candidate_version };
    await expect(invitations().send(ids[winningIndex]!, edited, changed, checks(ids[winningIndex]!)))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    await expect(invitations().send(ids[losingIndex]!, edited, commands[losingIndex]!, checks(ids[losingIndex]!)))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  }, 30_000);

  it('rolls back the invitation, command and fact on dependency or transaction failures', async () => {
    const { draft } = await published();
    const friend = await actor();
    const friendshipId = await befriend(friend);
    const tripId = draft.trip_id;
    const initial = await candidate(tripId, friend, friendshipId);
    const input = command(initial);
    const edited = editor();
    const confirm = checks(tripId);
    const fail = () => Promise.reject(dependencyUnavailable);
    for (const failedCheck of ['confirmPublicRoute', 'confirmRecipient', 'activeFriendshipId'] as const) {
      await expect(invitations().send(tripId, edited, input, { ...confirm, [failedCheck]: fail }))
        .rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
      expect(await factsFor(tripId)).toEqual([]);
      expect(await candidate(tripId, friend, friendshipId)).toEqual(initial);
    }
    const revokedSession = new BffProblem('SESSION_REQUIRED');
    const revoked = vi.fn(edited.confirmSession).mockImplementationOnce(edited.confirmSession).mockRejectedValueOnce(revokedSession);
    await expect(invitations().send(tripId, { ...edited, confirmSession: revoked }, input, confirm)).rejects.toBe(revokedSession);
    expect(revoked).toHaveBeenCalledTimes(2);

    const database = server.app.get(TravelDatabase);
    const transaction = database.transaction.bind(database);
    const failAfterWrite = vi.spyOn(database, 'transaction').mockImplementationOnce(execute => transaction(async (client) => {
      const response = await execute(client);
      expect(response).toMatchObject({ status: 'sent' });
      const { rowCount } = await client.query(
        `SELECT invitation.id FROM travel.trip_friend_invitations invitation
         JOIN travel.trip_friend_invitation_commands command ON command.invitation_id = invitation.id
         JOIN travel.trip_friend_invitation_facts fact ON fact.invitation_id = invitation.id
         WHERE invitation.trip_id = $1 AND command.idempotency_key = $2`,
        [tripId, input.key],
      );
      expect(rowCount).toBe(1);
      throw dependencyUnavailable;
    }));
    try {
      await expect(invitations().send(tripId, edited, input, confirm)).rejects.toBe(dependencyUnavailable);
    }
    finally {
      failAfterWrite.mockRestore();
    }
    expect(await factsFor(tripId)).toEqual([]);
    expect(await candidate(tripId, friend, friendshipId)).toEqual(initial);
    const sent = await invitations().send(tripId, edited, input, confirm);
    expect(sent).toMatchObject({ status: 'sent' });
    expect(await factsFor(tripId)).toEqual([expect.objectContaining({ invitation_id: sent.invitation_id })]);
  }, 30_000);
});

describe('SOC-03 trip publication feed through the BFF', () => {
  it('paginates active publications for confirmed friends and the world', async () => {
    const path = '/feed';
    const publisher = await actor();
    const friend = await actor();
    const pending = await actor();
    const stranger = await actor();
    await problem(await send('GET', path + '?audience=world'), 'GET', path, 401, 'SESSION_REQUIRED');
    await json(await send('PUT', '/me/friend-requests/with/' + friend.id, publisher), 200);
    await json(await send('PUT', '/me/friend-requests/with/' + pending.id, publisher), 200);
    const incoming = await json<{ items: { request_id: string }[] }>(await send('GET', '/me/friends?kind=incoming', friend), 200);
    expect((await send('POST', '/me/friend-requests/' + incoming.items[0]!.request_id + '/accept', friend)).status).toBe(204);

    const linked = await createPoi(publisher, 'global');
    const linkedVersion = await approve(linked);
    const first = await prepareTrip(linked.poi_id, undefined, undefined, undefined, undefined, publisher);
    const title = 'Публикация в ленте ' + randomUUID();
    const second = await prepareTrip(undefined, undefined, title, undefined, undefined, publisher);
    const drafts = await json<FeedPage>(await send('GET', path + '?audience=friends', friend), 200);
    expect(drafts.items.every(item => !item.trip)).toBe(true);
    await publish(first.path, manifest(first.draft, first.route, [linked.poi_id]), undefined, publisher);
    const command = manifest(second.draft, second.route);
    const key = randomUUID();
    const secondPublication = await publish(second.path, command, key, publisher);
    const replay = await json<Operation>(await send('POST', second.path + '/publish', publisher, command, { key }), 200);
    expect(replay.operation_id).toBe(secondPublication.operation_id);

    const firstPageResponse = await send('GET', path + '?audience=friends&limit=1', friend);
    expect(firstPageResponse.headers.get('cache-control')).toBe('private, no-store');
    expect(firstPageResponse.headers.get('vary')).toBe('Cookie');
    const firstPage = await json<FeedPage>(firstPageResponse, 200);
    expect(firstPage).toMatchObject({
      viewer_id: friend.id,
      items: [{
        id: second.draft.trip_id,
        organizer: { id: publisher.id },
        trip: { trip_id: second.draft.trip_id, publication_id: secondPublication.publication_id, title },
        published_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/),
      }],
      next_cursor: expect.any(String),
    });
    const next = '&cursor=' + firstPage.next_cursor;
    const secondPage = await json<FeedPage>(await send('GET', path + '?audience=friends&limit=1' + next, friend), 200);
    expect(secondPage).toMatchObject({ items: [{ trip: { trip_id: first.draft.trip_id } }], next_cursor: expect.any(String) });
    const own = await json<FeedPage>(await send('GET', path + '?audience=friends', publisher), 200);
    expect(own.items.flatMap(item => item.trip ? [item.trip.trip_id] : [])).toEqual([second.draft.trip_id, first.draft.trip_id]);
    await problem(await send('GET', path + '?audience=world' + next, friend), 'GET', path, 400, 'INVALID_REQUEST');
    await problem(await send('GET', path + '?audience=friends' + next, stranger), 'GET', path, 400, 'INVALID_REQUEST');
    await problem(await send('GET', path + '?audience=friends&limit=51', friend), 'GET', path, 400, 'INVALID_REQUEST');
    for (const observer of [pending, stranger]) {
      const restricted = await json<FeedPage>(await send('GET', path + '?audience=friends', observer), 200);
      expect(restricted).toEqual({ viewer_id: observer.id, items: [], next_cursor: null });
      const world = await json<FeedPage>(await send('GET', path + '?audience=world&limit=50', observer), 200);
      expect(world.items.flatMap(item => item.organizer.id === publisher.id && item.trip ? [item.trip.trip_id] : [])).toEqual([second.draft.trip_id, first.draft.trip_id]);
    }

    const current = await json<Draft>(await send('GET', second.path + '/draft', publisher), 200);
    const completedPath = second.path + '/complete';
    const completeKey = first.draft.trip_id;
    const completeInput = { trip_revision_id: current.trip_revision_id };
    expect((await send('POST', completedPath, stranger, completeInput, { key: completeKey })).status).toBe(404);
    const completed = await json<Draft>(await send('POST', completedPath, publisher, completeInput, { key: completeKey }), 200);
    expect(completed).toMatchObject({ lifecycle: 'completed' });
    expect(await json(await send('POST', completedPath, publisher, completeInput, { key: completeKey }), 200)).toEqual(completed);
    expect((await send('POST', completedPath, publisher, { trip_revision_id: completed.trip_revision_id })).status).toBe(422);
    const completedFeed = await json<FeedPage>(await send('GET', path + '?audience=friends', friend), 200);
    expect(completedFeed.items[0]).toMatchObject({ trip: { trip_id: current.trip_id, completed: true } });
    expect(completedFeed.items[0]?.id).not.toBe(completeKey);
    expect(completedFeed.items.find(item => item.id === completeKey)?.trip.trip_id).toBe(first.draft.trip_id);
    expect(completedFeed.items.filter(item => item.trip?.trip_id === current.trip_id)).toHaveLength(2);
    const personalPath = second.path + '/completion';
    expect(await json(await send('GET', personalPath, publisher), 200)).toEqual({ viewer_id: publisher.id, state: 'ready' });
    expect((await send('GET', personalPath)).status).toBe(401);
    expect(await json(await send('GET', personalPath, stranger), 200)).toEqual({ viewer_id: stranger.id, state: 'unavailable' });
    expect((await send('PUT', personalPath, stranger)).status).toBe(404);
    expect((await send('PUT', personalPath, publisher, undefined, { origin: 'https://foreign.example' })).status).toBe(403);
    const confirmations = await Promise.all([send('PUT', personalPath, publisher), send('PUT', personalPath, publisher)]);
    for (const confirmation of confirmations) {
      expect(await json(confirmation, 200)).toEqual({ viewer_id: publisher.id, state: 'confirmed' });
    }
    expect(await json(await send('GET', personalPath, publisher), 200)).toEqual({ viewer_id: publisher.id, state: 'confirmed' });
    const milestones = await json<{ items: { kind: string; progress?: { achievement: string } }[] }>(
      await send('GET', path + '?audience=friends&author=' + publisher.id, friend), 200,
    );
    expect(milestones.items).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'progress', progress: expect.objectContaining({ achievement: 'first_trip' }) })]));
    await json(await send('POST', second.path + '/unpublish', publisher, {
      trip_revision_id: completed.trip_revision_id,
      publication_id: secondPublication.publication_id,
    }), 200);
    const friends = await json<FeedPage>(await send('GET', path + '?audience=friends', friend), 200);
    expect(friends.items.flatMap(item => item.trip ? [item.trip.trip_id] : [])).toEqual([first.draft.trip_id]);
    const world = await json<FeedPage>(await send('GET', path + '?audience=world&limit=50', stranger), 200);
    expect(world.items.map(item => item.trip?.trip_id)).not.toContain(second.draft.trip_id);
    await json(await send('PATCH', `/pois/${linked.poi_id}/visibility`, publisher, {
      poi_revision_id: linkedVersion.poi_revision_id,
      visibility: 'private',
    }), 200);
    const restricted = await json<FeedPage>(await send('GET', path + '?audience=friends', friend), 200);
    expect(restricted.items.every(item => !item.trip)).toBe(true);
  }, 30_000);
});
