import {
  afterAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { TravelDatabase } from '../src/travel/travel-database.js';
import { TripLifecycleWorker } from '../src/travel/trip-lifecycle-worker.js';
import { runTripLifecycleTick } from '../src/travel/trip-lifecycle.js';
import type { TripLifecycle } from '../src/travel/trip-lifecycle.js';
import {
  draftBody,
  json,
  owner,
  positions,
  problem,
  routePath,
  send,
  server,
  visitor,
} from './geo-http-fixture.js';
import type {
  Route,
  Trip,
} from './geo-http-fixture.js';

const startLifecycleWorker = TripLifecycleWorker.prototype.onApplicationBootstrap;
const lifecycleBootstrap = vi.spyOn(TripLifecycleWorker.prototype, 'onApplicationBootstrap').mockImplementation(() => {});

afterAll(() => lifecycleBootstrap.mockRestore());

type Calendar = { start_date: string; end_date?: string; timezone?: string };
type Draft = Trip & { lifecycle: TripLifecycle; publication_id: string | null };
type Card = { lifecycle: TripLifecycle; applications_open: boolean; start_date: string | null; publication_id: string };
type Operation = { status: string; operation_id: string; publication_id: string };
type Bounds = { starts_at: Date; ends_at: Date };
type Schedule = Bounds & { publication_id: string };
type Feed = { items: { id: string; trip?: { trip_id: string; completed: boolean } }[] };
type LifecycleEvent = { id: string; action: string; actor_user_id: string | null };
type FriendInvitation = { id: string; status: string; resolved_at: Date | null };

const hour = 60 * 60 * 1000;

function database() {
  return server.app.get(TravelDatabase);
}

async function rollout() {
  return database().transaction(async (client) => {
    const { rows: [setting] } = await client.query<{ enabled_at: Date }>('SELECT enabled_at FROM travel.trip_lifecycle_rollout');
    return setting!.enabled_at;
  });
}

async function schedule(tripId: string) {
  return database().transaction(async (client) => {
    const { rows: [result] } = await client.query<Schedule>(
      `SELECT s.starts_at, s.ends_at, s.publication_id FROM travel.automatic_trip_schedule s
       JOIN travel.trips t ON (t.id, t.publication_id) = (s.trip_id, s.publication_id) WHERE t.id = $1`,
      [tripId],
    );
    return result;
  });
}

function calendarWindow(day: string, timezone: string, meeting: Date | null = null) {
  return database().transaction(async (client) => {
    const { rows: [window] } = await client.query<{ [Key in keyof Bounds]: Bounds[Key] | null }>(
      `SELECT lower(bounds) AS starts_at, upper(bounds) AS ends_at
       FROM (SELECT travel.trip_calendar_window($1, NULL, $2, $3) AS bounds) AS calendar`,
      [day, timezone, meeting],
    );
    return window;
  });
}

function currentCalendar() {
  return database().transaction(async (client) => {
    const { rows: [clock] } = await client.query<Required<Calendar> & { future_date: string }>(
      `SELECT timezone, day::text AS start_date, (day + 2)::text AS end_date, (day + 1)::text AS future_date
       FROM (SELECT timezone, (statement_timestamp() AT TIME ZONE timezone)::date AS day
             FROM (VALUES ('Asia/Tomsk'), ('Pacific/Honolulu')) AS zones(timezone)
             ORDER BY (statement_timestamp() AT TIME ZONE timezone)::time LIMIT 1) AS clock`,
    );
    return clock!;
  });
}

function lifecycleEvents(tripId: string) {
  return database().transaction(async (client) => {
    const { rows } = await client.query<LifecycleEvent>(
      `SELECT id, action, actor_user_id FROM travel.trip_audit_events
       WHERE trip_id = $1 AND action LIKE 'trip.lifecycle.%' ORDER BY occurred_at, id`,
      [tripId],
    );
    return rows;
  });
}

function seedFriendInvitation(tripId: string, status: 'sent' | 'accepted' | 'declined' | 'revoked' = 'sent') {
  return database().transaction(async (client) => {
    const { rows: [invitation] } = await client.query<FriendInvitation>(
      `INSERT INTO travel.trip_friend_invitations
         (trip_id, organizer_user_id, recipient_user_id, friendship_id, candidate_version, status,
          created_at, resolved_at, resolved_action, result_status, result_entry_id)
       VALUES ($1, $2, $3, gen_random_uuid(), repeat('a', 64), $4, statement_timestamp(),
         CASE WHEN $4 <> 'sent' THEN statement_timestamp() END,
         CASE $4 WHEN 'declined' THEN 'decline' WHEN 'accepted' THEN 'accept' END,
         CASE WHEN $4 = 'accepted' THEN 'joined' END,
         CASE WHEN $4 = 'accepted' THEN (
           SELECT id FROM travel.trip_participants WHERE trip_id = $1 AND user_id = $3 AND status = 'confirmed'
         ) END)
       RETURNING id, status, resolved_at`,
      [tripId, owner.id, visitor.id, status],
    );
    return invitation!;
  });
}

function friendInvitation(id: string) {
  return database().transaction(async (client) => {
    const { rows: [invitation] } = await client.query<FriendInvitation>(
      'SELECT id, status, resolved_at FROM travel.trip_friend_invitations WHERE id = $1', [id],
    );
    return invitation!;
  });
}

function readDraft(path: string) {
  return send('GET', path + '/draft', owner).then(response => json<Draft>(response, 200));
}

function readCard(tripId: string) {
  return send('GET', '/catalog/trips/' + tripId).then(response => json<Card>(response, 200));
}

async function prepareTrip(calendar: Calendar) {
  const created = await json<Trip>(await send('POST', '/trips', owner, {
    title: 'Путешествие с календарными границами',
    free_capacity: 4,
    admission_mode: 'open',
    ...calendar,
  }), 201);
  const bound = await json<Trip>(await send('PUT', `/days/${created.days[0]!.day_id}/route`, owner, {
    trip_revision_id: created.trip_revision_id,
  }), 200);
  const path = `/trips/${bound.trip_id}`;
  const draft = await json<Draft>(await send('PATCH', path, owner, {
    trip_revision_id: bound.trip_revision_id,
    visibility: 'public',
  }), 200);
  const route = await json<Route>(await send('PUT', routePath(draft), owner, draftBody([positions[0], positions[1]], ['foot'])), 200);
  return { draft, path, route };
}

async function publish(path: string, draft: Draft, route: Route) {
  const pending = await json<Operation>(await send('POST', path + '/publish', owner, {
    trip_revision_id: draft.trip_revision_id,
    poi_ids: [],
    routes: [{ day_id: draft.days[0]!.day_id, route_id: route.route_id, route_revision_id: route.route_revision_id }],
  }), 202);
  const operationPath = `${path}/publication-operations/${pending.operation_id}`;
  await expect.poll(async () => (await json<Operation>(await send('GET', operationPath, owner), 200)).status, {
    timeout: 10_000,
    interval: 40,
  }).not.toBe('pending');
  const operation = await json<Operation>(await send('GET', operationPath, owner), 200);
  expect(operation.status).toBe('succeeded');
  return operation.publication_id;
}

async function moveTrip(path: string, calendar: Calendar) {
  const draft = await readDraft(path);
  return json<Draft>(await send('PATCH', path, owner, {
    trip_revision_id: draft.trip_revision_id,
    shift_day_dates: true,
    ...calendar,
  }), 200);
}

function dateOnly(value: Date) {
  return value.toISOString().slice(0, 10);
}

function immediatelyBefore(value: Date) {
  return new Date(value.getTime() - 1);
}

describe('Automatic trip lifecycle through Travel and the BFF', () => {
  it('uses the exact meeting over local midnight and keeps the late DST day 25 hours long', async () => {
    const day = new Date(Date.UTC((await rollout()).getUTCFullYear() + 1, 9, 31));
    day.setUTCDate(day.getUTCDate() - day.getUTCDay());
    const calendar = dateOnly(day);
    const start = new Date(day.getTime() - 2 * hour);
    const end = new Date(day.getTime() + 23 * hour);
    const meeting = new Date(day.getTime() + 10 * hour);
    expect(await calendarWindow(calendar, 'Europe/Berlin')).toEqual({ starts_at: start, ends_at: end });
    expect(await calendarWindow(calendar, 'Europe/Berlin', meeting)).toEqual({ starts_at: meeting, ends_at: end });
    expect(await calendarWindow(calendar, 'Invalid/Zone', meeting)).toEqual({ starts_at: null, ends_at: null });
  });

  it('uses the first instant of the date when local midnight repeats or is skipped', async () => {
    const havanaStart = new Date('2027-11-07T04:00:00Z');
    const saoPauloStart = new Date('2018-11-04T03:00:00Z');
    expect(await calendarWindow('2027-11-07', 'America/Havana')).toEqual({
      starts_at: havanaStart,
      ends_at: new Date('2027-11-08T05:00:00Z'),
    });
    expect(await calendarWindow('2027-11-06', 'America/Havana')).toMatchObject({ ends_at: havanaStart });
    expect(await calendarWindow('2018-11-04', 'America/Sao_Paulo')).toEqual({
      starts_at: saoPauloStart,
      ends_at: new Date('2018-11-05T02:00:00Z'),
    });
    expect(await calendarWindow('2018-11-03', 'America/Sao_Paulo')).toMatchObject({ ends_at: saoPauloStart });
  });

  it('uses local midnight at both DST boundaries and publishes one completion without confirming personal attendance', async () => {
    const day = new Date(Date.UTC((await rollout()).getUTCFullYear() + 1, 2, 31));
    day.setUTCDate(day.getUTCDate() - day.getUTCDay());
    const start = new Date(day.getTime() - hour);
    const end = new Date(day.getTime() + 22 * hour);
    const { draft, path, route } = await prepareTrip({ start_date: dateOnly(day), timezone: 'Europe/Berlin' });
    const id = draft.trip_id;
    const publicationId = await publish(path, draft, route);
    expect(await schedule(id)).toEqual({ starts_at: start, ends_at: end, publication_id: publicationId });
    expect(await readCard(id)).toMatchObject({ lifecycle: 'planned', applications_open: true, start_date: dateOnly(day) });
    const addressed = await seedFriendInvitation(id);
    await json(await send('POST', path + '/applications', visitor, { admission_mode: 'open' }), 200);
    const accepted = await seedFriendInvitation(id, 'accepted');
    expect(await runTripLifecycleTick(database(), immediatelyBefore(start))).toBe(0);
    expect(await readCard(id)).toMatchObject({ lifecycle: 'planned' });
    expect(await friendInvitation(addressed.id)).toEqual(addressed);

    const starts = await Promise.all([runTripLifecycleTick(database(), start), runTripLifecycleTick(database(), start)]);
    expect(starts.sort()).toEqual([0, 1]);
    expect(await readCard(id)).toMatchObject({ lifecycle: 'in_progress', publication_id: publicationId, applications_open: false });
    const closed = await friendInvitation(addressed.id);
    expect(closed).toMatchObject({ status: 'closed', resolved_at: expect.any(Date) });
    expect(await friendInvitation(accepted.id)).toEqual(accepted);
    const accounts = await json<{ items: { trip_id: string }[] }>(await send('GET', '/me/trips?status=in_progress&collection=created', owner), 200);
    expect(accounts.items.map(item => item.trip_id)).toContain(id);
    expect(await runTripLifecycleTick(database(), immediatelyBefore(end))).toBe(0);
    expect(await readCard(id)).toMatchObject({ lifecycle: 'in_progress' });

    const finishes = await Promise.all([runTripLifecycleTick(database(), end), runTripLifecycleTick(database(), end)]);
    expect(finishes.sort()).toEqual([0, 1]);
    expect(await runTripLifecycleTick(database(), end)).toBe(0);
    expect(await readCard(id)).toMatchObject({ lifecycle: 'completed', publication_id: publicationId, applications_open: false });
    expect(await friendInvitation(addressed.id)).toEqual(closed);
    expect(await friendInvitation(accepted.id)).toEqual(accepted);
    expect(await json(await send('GET', path + '/completion', visitor), 200)).toEqual({ viewer_id: visitor.id, state: 'ready' });
    const events = await lifecycleEvents(id);
    expect(events).toMatchObject([
      { action: 'trip.lifecycle.in_progress', actor_user_id: null },
      { action: 'trip.lifecycle.completed', actor_user_id: null },
    ]);
    const feed = await json<Feed>(await send('GET', '/feed?audience=world&limit=50', visitor), 200);
    expect(feed.items.filter(item => item.trip?.trip_id === id && item.trip.completed)).toMatchObject([{ id: events[1]!.id }]);
  }, 30_000);

  it('closes enrollment at the published boundary before the worker changes the status', async () => {
    const calendar = await currentCalendar();
    const { draft, path, route } = await prepareTrip({
      start_date: calendar.future_date,
      end_date: calendar.end_date,
      timezone: calendar.timezone,
    });
    const id = draft.trip_id;
    await publish(path, draft, route);
    const first = await json<{ invitation_id: string }>(await send('POST', path + '/invitation', owner, {}), 200);
    const invitePath = `/trip-invitations/${first.invitation_id}`;
    expect((await send('GET', invitePath, visitor)).status).toBe(200);
    const addressed = await seedFriendInvitation(id);

    const revised = await moveTrip(path, { start_date: calendar.start_date, end_date: calendar.end_date });
    expect(await readCard(id)).toMatchObject({ lifecycle: 'planned', applications_open: true });
    const publicationId = await publish(path, revised, route);
    expect(await readCard(id)).toMatchObject({ lifecycle: 'planned', applications_open: false, publication_id: publicationId });
    expect(await json(await send('GET', path + '/invitation', owner), 200)).toMatchObject({ can_create: false, invitation_id: null });
    expect((await send('GET', invitePath, visitor)).status).toBe(404);
    const invitation = await database().transaction(async (client) => {
      const { rows: [item] } = await client.query<{ revoked_at: Date | null }>(
        'SELECT revoked_at FROM travel.trip_invitations WHERE id = $1', [first.invitation_id],
      );
      return item;
    });
    expect(invitation?.revoked_at).toBeInstanceOf(Date);
    expect(await friendInvitation(addressed.id)).toMatchObject({ status: 'closed', resolved_at: expect.any(Date) });
    await problem(await send('POST', path + '/applications', visitor, { admission_mode: 'open' }),
      'POST', '/trips/{tripId}/applications', 409, 'TRIP_APPLICATION_UNAVAILABLE');
    expect(await lifecycleEvents(id)).toEqual([]);
    expect(await runTripLifecycleTick(database())).toBe(1);
    expect(await readCard(id)).toMatchObject({ lifecycle: 'in_progress', applications_open: false });
    const movedSchedule = await schedule(id);
    expect(await runTripLifecycleTick(database(), movedSchedule!.ends_at)).toBe(1);
  }, 30_000);

  it.each(['unpublish', 'private'] as const)('closes addressed invitations on %s and keeps them closed after republication', async (change) => {
    const { future_date, end_date, timezone } = await currentCalendar();
    const { draft, path, route } = await prepareTrip({ start_date: future_date, end_date, timezone });
    const id = draft.trip_id;
    const publicationId = await publish(path, draft, route);
    const addressed = await seedFriendInvitation(id);
    const declined = await seedFriendInvitation(id, 'declined');
    const revoked = await seedFriendInvitation(id, 'revoked');
    const revision = (await readDraft(path)).trip_revision_id;
    if (change === 'unpublish') {
      await json(await send('POST', path + '/unpublish', owner, { trip_revision_id: revision, publication_id: publicationId }), 200);
    }
    else {
      await json(await send('PATCH', path, owner, { trip_revision_id: revision, visibility: 'private' }), 200);
    }
    const closed = await friendInvitation(addressed.id);
    expect(closed).toMatchObject({ status: 'closed', resolved_at: expect.any(Date) });
    expect(await friendInvitation(declined.id)).toEqual(declined);
    expect(await friendInvitation(revoked.id)).toEqual(revoked);

    let updated = await readDraft(path);
    if (change === 'private') {
      updated = await json<Draft>(await send('PATCH', path, owner, { trip_revision_id: updated.trip_revision_id, visibility: 'public' }), 200);
    }
    expect(await publish(path, updated, route)).not.toBe(publicationId);
    expect(await readCard(id)).toMatchObject({ applications_open: true });
    expect(await friendInvitation(addressed.id)).toEqual(closed);
  }, 30_000);

  it('preserves legacy, unzoned, archived and unpublished trips on a later tick', async () => {
    const enabledAt = await rollout();
    const future = dateOnly(new Date(enabledAt.getTime() + 72 * hour));
    const past = dateOnly(new Date(enabledAt.getTime() - 72 * hour));
    const legacy = await prepareTrip({ start_date: past, timezone: 'UTC' });
    const unzoned = await prepareTrip({ start_date: future });
    const archived = await prepareTrip({ start_date: future, timezone: 'UTC' });
    const unpublished = await prepareTrip({ start_date: future, timezone: 'UTC' });
    for (const { path, draft, route } of [legacy, unzoned, archived]) {
      await publish(path, draft, route);
    }
    const addressed = await seedFriendInvitation(archived.draft.trip_id);
    const oldDraft = await readDraft(archived.path);
    await json(await send('POST', archived.path + '/archive', owner, { trip_revision_id: oldDraft.trip_revision_id }), 200);
    expect(await friendInvitation(addressed.id)).toMatchObject({ status: 'closed', resolved_at: expect.any(Date) });

    await runTripLifecycleTick(database(), new Date(enabledAt.getTime() + 168 * hour));
    for (const { draft } of [legacy, unzoned, archived, unpublished]) {
      expect(await schedule(draft.trip_id)).toBeUndefined();
      expect(await lifecycleEvents(draft.trip_id)).toEqual([]);
    }
    expect(await readCard(legacy.draft.trip_id)).toMatchObject({ lifecycle: 'planned' });
    expect(await readCard(unzoned.draft.trip_id)).toMatchObject({ lifecycle: 'planned' });
    expect(await readDraft(unpublished.path)).toMatchObject({ lifecycle: 'planned', publication_id: null });
    expect((await send('GET', '/catalog/trips/' + archived.draft.trip_id)).status).toBe(404);
  }, 30_000);

  it('uses the new dates after republication and records one completion in a race with the organizer', async () => {
    const start = new Date(Date.UTC((await rollout()).getUTCFullYear() + 1, 6, 1));
    const nextStart = new Date(start.getTime() + 48 * hour);
    const finalEnd = new Date(nextStart.getTime() + 24 * hour);
    const { draft, path, route } = await prepareTrip({ start_date: dateOnly(start), timezone: 'UTC' });
    const id = draft.trip_id;
    const originalId = await publish(path, draft, route);
    const addressed = await seedFriendInvitation(id);
    const revised = await moveTrip(path, { start_date: dateOnly(nextStart) });
    expect(await schedule(id)).toMatchObject({ starts_at: start, publication_id: originalId });
    const nextId = await publish(path, revised, route);
    expect(await friendInvitation(addressed.id)).toEqual(addressed);
    expect(await schedule(id)).toEqual({ starts_at: nextStart, ends_at: finalEnd, publication_id: nextId });
    await runTripLifecycleTick(database(), start);
    expect(await readCard(id)).toMatchObject({ lifecycle: 'planned', publication_id: nextId });

    const current = await readDraft(path);
    const [completion] = await Promise.all([
      send('POST', path + '/complete', owner, { trip_revision_id: current.trip_revision_id }),
      runTripLifecycleTick(database(), finalEnd),
    ]);
    expect([200, 409]).toContain(completion.status);
    expect(await readCard(id)).toMatchObject({ lifecycle: 'completed', publication_id: nextId });
    expect(await friendInvitation(addressed.id)).toMatchObject({ status: 'closed', resolved_at: expect.any(Date) });
    await runTripLifecycleTick(database(), finalEnd);
    const events = await lifecycleEvents(id);
    expect(events).toMatchObject([{ action: 'trip.lifecycle.completed', actor_user_id: completion.ok ? owner.id : null }]);
    const feed = await json<Feed>(await send('GET', '/feed?audience=world&limit=50', visitor), 200);
    expect(feed.items.filter(item => item.trip?.trip_id === id && item.trip.completed)).toMatchObject([{ id: events[0]!.id }]);
  }, 30_000);

  it('starts due trips through the scheduled worker without a request to the trip', async () => {
    const { start_date, end_date, timezone } = await currentCalendar();
    const { draft, path, route } = await prepareTrip({ start_date, end_date, timezone });
    const id = draft.trip_id;
    await publish(path, draft, route);
    expect(await lifecycleEvents(id)).toEqual([]);
    const worker = new TripLifecycleWorker(database(), true);
    startLifecycleWorker.call(worker);
    try {
      await expect.poll(() => lifecycleEvents(id), { timeout: 10_000 }).toMatchObject([
        { action: 'trip.lifecycle.in_progress', actor_user_id: null },
      ]);
      expect(await readCard(id)).toMatchObject({ lifecycle: 'in_progress', applications_open: false });
    }
    finally {
      await worker.onModuleDestroy();
    }
  }, 30_000);
});
