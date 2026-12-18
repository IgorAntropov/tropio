import { randomUUID } from 'node:crypto';
import process from 'node:process';
import {
  beforeAll,
  expect,
  it,
} from 'vitest';
import { ApplicationNotificationIntake } from '../src/notification/application-notification-intake.js';
import { TripChatAccess } from '../src/travel/trip-chat-access.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import {
  actor,
  configureNotificationFixture,
  draftBody,
  identityPool,
  json,
  organizationAchievementsAdmin,
  owner,
  positions,
  send,
  server,
} from './geo-http-fixture.js';
import type {
  Actor,
  Route,
  Trip,
} from './geo-http-fixture.js';
import { tripCover } from './trip-cover-fixture.js';

type Organization = { id: string };
type Template = { id: string; template_revision_id: string };
type Departure = { id: string; start_date: string; end_date: string; price_minor: number };
type Preview = {
  action: 'cancel';
  departure_id: string;
  start_date: string;
  end_date: string;
  closes_enrollment: true;
  recipients: { confirmed: number; pending: number };
  notification_text: string;
  preview_token: string;
};
type Roster = { items: { id: string; user_id: string; status: string }[] };
type NotificationPage = { items: { id: string; kind: string; trip_id: string; explanation?: string }[] };
type Catalog = { items: { trip_id: string }[] };
type PublicationOperation = { operation_id: string; status: 'pending' | 'succeeded' | 'failed'; code?: string };
type ChangesScope = { organization: string; template: string; departure: string };

configureNotificationFixture({ databaseUrl: process.env.TROPIO_NOTIFICATION_TEST_DATABASE_URL, worker: false });

const title = 'Два бесплатных выезда COM-01';
const explanation = 'Организатор отменил выезд из-за состояния тропы';
const program = { title, description: 'Пилотная однодневная программа', days: [{ description: 'Берег Томи' }] };
const cancellationScope = '?include_departure_cancellations=true';
let platform: Actor;

beforeAll(async () => {
  platform = await organizationAchievementsAdmin(false);
});

function templatePath(organization: string) {
  return `/organizations/${organization}/templates`;
}

function changes(scope: ChangesScope) {
  return `${templatePath(scope.organization)}/${scope.template}/departures/${scope.departure}/changes`;
}

function preview(path: string, editor: Actor = owner, input = { action: 'cancel', explanation }) {
  return send('POST', path + '/preview', editor, input, { key: false }).then(response => json<Preview>(response, 200));
}

function confirm(path: string, token: string, editor: Actor = owner, key = randomUUID()) {
  return send('POST', path, editor, { preview_token: token }, { key });
}

async function setupOrganization(platform: Actor, organizer: Actor, name: string) {
  return json<Organization>(await send('POST', '/admin/organizations', platform, {
    name,
    owner_user_id: organizer.id,
  }), 201);
}

async function publish(departure: Departure, organizer: Actor) {
  const path = '/trips/' + departure.id;
  const current = await json<Trip>(await send('GET', path + '/draft', organizer), 200);
  let draft = await json<Trip>(await send('PATCH', path, organizer, {
    trip_revision_id: current.trip_revision_id,
    visibility: 'public',
    admission_mode: 'request',
    difficulty: 'Легко',
    timezone: 'Asia/Tomsk',
    cover: await tripCover('png'),
  }), 200);
  const routes = [];
  for (const { day_id } of draft.days) {
    draft = await json<Trip>(await send('PUT', '/days/' + day_id + '/route', organizer, {
      trip_revision_id: draft.trip_revision_id,
    }), 200);
    const route = await json<Route>(await send('PUT', '/routes/' + draft.days.find(day => day.day_id === day_id)!.route_id,
      organizer, draftBody([positions[0], positions[1]], ['foot'])), 200);
    routes.push({ day_id, route_id: route.route_id, route_revision_id: route.route_revision_id });
  }
  const operation = await json<PublicationOperation>(await send('POST', path + '/publish', organizer, {
    trip_revision_id: draft.trip_revision_id,
    routes,
    poi_ids: [],
  }), 202);
  await expect.poll(async () => json<PublicationOperation>(
    await send('GET', path + '/publication-operations/' + operation.operation_id, organizer), 200,
  ), { timeout: 10_000, interval: 40 }).toMatchObject({ status: 'succeeded' });
  return path;
}

async function fixture(editor: Actor) {
  const organization = await setupOrganization(platform, owner, 'Тест отмены выезда ' + randomUUID());
  const editorPath = '/organizations/' + organization.id + '/members/' + editor.id;
  await json(await send('PUT', editorPath, owner, { enabled: true }), 200);
  const templates = templatePath(organization.id);
  const template = await json<Template>(await send('POST', templates, editor, program), 201);
  const list = templates + '/' + template.id + '/departures';
  const create = (date: string) => send('POST', list, editor, {
    template_revision_id: template.template_revision_id,
    start_date: date,
    end_date: date,
    capacity: 4,
    price_minor: 0,
    currency: 'RUB',
    sales_start_date: null,
    sales_end_date: null,
  }).then(response => json<Departure>(response, 201));
  const first = await create('2200-06-05');
  const firstPath = await publish(first, editor);
  return {
    platform,
    editorPath,
    list,
    create,
    first,
    firstPath,
    scope: { organization: organization.id, template: template.id, departure: first.id },
  };
}

function roster(path: string) {
  return send('GET', path + '/roster', owner).then(response => json<Roster>(response, 200));
}

async function apply(path: string, applicant: Actor, accept = false) {
  expect(await json(await send('POST', path + '/applications', applicant, { admission_mode: 'request' }), 200))
    .toMatchObject({ status: 'pending' });
  const result = await roster(path);
  const entry = result.items.find(item => item.user_id === applicant.id);
  expect(entry).toMatchObject({ user_id: applicant.id, status: 'pending' });
  if (accept) {
    expect((await send('PUT', path + '/roster/' + entry!.id, owner, { action: 'accept' })).status).toBe(204);
  }
  return entry!.id;
}

async function otherSession(user: Actor): Promise<Actor> {
  const { rows: [record] } = await identityPool.query<{ email_normalized: string }>(
    'SELECT email_normalized FROM identity.users WHERE id = $1', [user.id],
  );
  expect(record).toBeDefined();
  const response = await send('POST', '/auth/login', undefined, {
    email: record!.email_normalized,
    password: 'geo-pilot-verification-password',
  });
  const profile = await json<{ id: string; csrf_token: string }>(response, 200);
  const cookie = response.headers.getSetCookie().find(value => value.startsWith('tropio_session='))?.split(';')[0];
  expect(cookie).toBeTruthy();
  expect(cookie).not.toBe(user.cookie);
  return { id: profile.id, csrf: profile.csrf_token, cookie: cookie! };
}

function waitForTripRequests(database: TravelDatabase, blocker: number, count: number) {
  return expect.poll(() => database.transaction(async (client) => {
    const { rows: [locks] } = await client.query<{ waiting: number }>(
      `WITH RECURSIVE blocked(pid) AS (
         SELECT $1::integer
         UNION
         SELECT activity.pid FROM pg_stat_activity activity JOIN blocked ON blocked.pid = ANY(pg_blocking_pids(activity.pid))
         WHERE activity.datname = current_database()
       ) SELECT count(*)::int - 1 AS waiting FROM blocked`, [blocker],
    );
    return locks?.waiting;
  }), { timeout: 3_000, interval: 40 }).toBe(count);
}

function closureNotifications(recipient: Actor, scope = cancellationScope) {
  return send('GET', '/notifications' + scope, recipient)
    .then(response => json<NotificationPage>(response, 200))
    .then(result => result.items.filter(item => item.kind === 'trip_departure_cancelled'));
}

it('AT-14 cancels only the selected free departure and notifies each of its recipients once', async () => {
  const [editor, confirmed, pending, siblingConfirmed, siblingPending, newcomer] = await Promise.all(
    [actor(), actor(), actor(), actor(), actor(), actor()],
  );
  const { first, firstPath, create, list, scope } = await fixture(editor);
  const second = await create('2200-06-12');
  const secondPath = await publish(second, editor);
  await apply(firstPath, confirmed, true);
  await apply(firstPath, pending);
  await apply(secondPath, siblingConfirmed, true);
  await apply(secondPath, siblingPending);

  const firstCatalog = '/catalog/trips/' + first.id;
  const siblingCatalog = '/catalog/trips/' + second.id;
  const siblingBefore = await json(await send('GET', siblingCatalog), 200);
  const siblingRoster = await roster(secondPath);
  const listDepartures = () => send('GET', list, owner).then(response => json<{ items: Departure[] }>(response, 200));
  const siblingRecord = (await listDepartures()).items.find(item => item.id === second.id);
  expect(siblingRecord).toMatchObject({ price_minor: 0, start_date: second.start_date, end_date: second.end_date });
  const firstBefore = await json<{ publication_id: string }>(await send('GET', firstCatalog), 200);
  expect(firstBefore).toMatchObject({ lifecycle: 'planned', applications_open: true });
  const participation = `/catalog/participation?trip_ids=${first.id},${second.id}`;
  expect(await json(await send('GET', participation, confirmed), 200)).toMatchObject({ joined_trip_ids: [first.id] });
  expect(await json(await send('GET', participation, pending), 200)).toMatchObject({ trip_ids: [first.id] });

  const path = changes(scope);
  const different = await preview(path, owner, { action: 'cancel', explanation: 'Другое пояснение' });
  const proposed = await preview(path);
  expect(proposed).toMatchObject({
    action: 'cancel',
    departure_id: first.id,
    start_date: first.start_date,
    end_date: first.end_date,
    closes_enrollment: true,
    recipients: { confirmed: 1, pending: 1 },
  });
  expect(typeof proposed.notification_text).toBe('string');
  expect(await json(await send('GET', firstCatalog), 200)).toEqual(firstBefore);
  const intake = server.app.get(ApplicationNotificationIntake);
  await intake.run();
  expect(await closureNotifications(confirmed)).toEqual([]);
  expect(await closureNotifications(pending)).toEqual([]);

  const key = randomUUID();
  const updated = await json(await confirm(path, proposed.preview_token, owner, key), 200);
  expect(updated).toMatchObject({
    action: 'cancel',
    departure_id: first.id,
    lifecycle: 'cancelled',
    start_date: first.start_date,
    end_date: first.end_date,
    enrollment_closed: true,
    notifications_queued: 2,
  });
  expect(await json(await confirm(path, proposed.preview_token, owner, key), 200)).toEqual(updated);
  expect(await json(await confirm(path, different.preview_token, owner, key), 409))
    .toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });

  const after = await json(await send('GET', firstCatalog), 200);
  expect(after).toMatchObject({
    lifecycle: 'cancelled',
    applications_open: false,
    free_capacity: null,
    publication_id: firstBefore.publication_id,
    start_date: first.start_date,
    end_date: first.end_date,
  });
  expect(JSON.stringify(after)).not.toContain(explanation);
  expect((await roster(firstPath)).items).not.toContainEqual(expect.objectContaining({ user_id: pending.id, status: 'pending' }));
  for (const applicant of [confirmed, pending, newcomer]) {
    expect(await json(await send('POST', firstPath + '/applications', applicant, { admission_mode: 'request' }), 409))
      .toMatchObject({ code: 'TRIP_APPLICATION_UNAVAILABLE' });
    expect(await json(await send('GET', participation, applicant), 200)).toMatchObject({ trip_ids: [], joined_trip_ids: [] });
  }
  expect(await json(await send('GET', participation, siblingConfirmed), 200)).toMatchObject({ joined_trip_ids: [second.id] });
  expect(await json(await send('GET', participation, siblingPending), 200)).toMatchObject({ trip_ids: [second.id] });
  const allTrips = await json<Catalog>(await send('GET', '/catalog/trips'), 200);
  expect(allTrips.items.some(item => item.trip_id === first.id)).toBe(false);
  expect(allTrips.items.some(item => item.trip_id === second.id)).toBe(true);
  expect(await json(await send('GET', siblingCatalog), 200)).toEqual(siblingBefore);
  expect(await roster(secondPath)).toEqual(siblingRoster);
  expect((await listDepartures()).items.find(item => item.id === second.id)).toEqual(siblingRecord);
  const chat = server.app.get(TripChatAccess);
  expect(await chat.groupAccess(confirmed.id, [first.id])).toEqual(new Map([[first.id, 'read']]));
  expect(await chat.groupAccess(pending.id, [first.id])).toEqual(new Map([[first.id, 'none']]));

  await intake.run();
  await intake.run();
  for (const recipient of [confirmed, pending]) {
    expect(await closureNotifications(recipient)).toEqual([
      expect.objectContaining({ trip_id: first.id, explanation }),
    ]);
    const trips = await json<Catalog>(await send('GET', '/me/trips?status=cancelled', recipient), 200);
    expect(trips.items).toContainEqual(expect.objectContaining({ trip_id: first.id, lifecycle: 'cancelled' }));
  }
  for (const recipient of [siblingConfirmed, siblingPending, newcomer]) {
    expect(await closureNotifications(recipient)).toEqual([]);
  }
  expect(await closureNotifications(confirmed, '')).toEqual([]);
  const [notice] = await closureNotifications(confirmed);
  const markRead = '/notifications/' + notice!.id + '/read' + cancellationScope;
  expect(await json(await send('PATCH', markRead, pending, {}), 404)).toMatchObject({ code: 'NOT_FOUND' });
  expect((await send('PATCH', markRead, confirmed, {})).status).toBe(204);
}, 30_000);

it.each(['application', 'cancellation'] as const)('AT-14 serializes a competing %s ahead of the other command', async (first) => {
  const [editor, applicant] = await Promise.all([actor(), actor()]);
  const { firstPath, scope } = await fixture(editor);
  const path = changes(scope);
  const proof = await preview(path, editor);
  const database = server.app.get(TravelDatabase);
  let announceLock!: (pid: number) => void;
  let releaseLock!: () => void;
  const locked = new Promise<number>((resolve) => {
    announceLock = resolve;
  });
  const released = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  const blocker = database.transaction(async (client) => {
    await client.query('SELECT FROM travel.trips WHERE id = $1 FOR UPDATE', [scope.departure]);
    const { rows: [connection] } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
    announceLock(connection!.pid);
    await released;
  });
  const commands = {
    application: () => send('POST', firstPath + '/applications', applicant, { admission_mode: 'request' }),
    cancellation: () => confirm(path, proof.preview_token, editor),
  };
  const requests: Promise<Response>[] = [];
  try {
    const pid = await Promise.race([locked, blocker.then(() => {
      throw new Error('Trip lock released before both commands were queued');
    })]);
    requests.push(commands[first]());
    await waitForTripRequests(database, pid, 1);
    requests.push(commands[first === 'cancellation' ? 'application' : 'cancellation']());
    await waitForTripRequests(database, pid, 2);
  }
  finally {
    releaseLock();
    await Promise.allSettled([blocker, ...requests]);
  }
  const [winner, loser] = await Promise.all(requests);
  if (first === 'cancellation') {
    expect(await json(winner!, 200)).toMatchObject({ lifecycle: 'cancelled', notifications_queued: 0 });
    expect(await json(loser!, 409)).toMatchObject({ code: 'TRIP_APPLICATION_UNAVAILABLE' });
  }
  else {
    expect(await json(winner!, 200)).toMatchObject({ status: 'pending' });
    expect(await json(loser!, 409)).toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });
    const fresh = await preview(path, editor);
    expect(fresh.recipients).toEqual({ confirmed: 0, pending: 1 });
    expect(await json(await confirm(path, fresh.preview_token, editor), 200)).toMatchObject({ lifecycle: 'cancelled', notifications_queued: 1 });
  }
}, 30_000);

it('AT-54 rechecks object relationships and live role for preview, confirmation and replay', async () => {
  const [editor, outsider, applicant, replacement] = await Promise.all([actor(), actor(), actor(), actor()]);
  const { platform, editorPath, firstPath, scope } = await fixture(editor);
  const otherOrg = await setupOrganization(platform, outsider, 'Другая организация ' + randomUUID());
  const sameOwnerOrg = await setupOrganization(platform, owner, 'Другая организация владельца ' + randomUUID());
  const otherTemplate = await json<Template>(await send('POST', templatePath(scope.organization), owner, program), 201);
  const path = changes(scope);
  const requested = await apply(firstPath, applicant);
  const proof = await preview(path, editor);
  expect(proof.recipients).toEqual({ confirmed: 0, pending: 1 });
  expect((await preview(path, owner)).departure_id).toBe(scope.departure);

  const invalidPaths = [
    changes({ ...scope, organization: otherOrg.id }),
    changes({ ...scope, organization: sameOwnerOrg.id }),
    changes({ ...scope, template: otherTemplate.id }),
    changes({ ...scope, departure: randomUUID() }),
  ];
  for (const inaccessible of invalidPaths) {
    expect(await json(await send('POST', inaccessible + '/preview', owner, { action: 'cancel', explanation }), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await confirm(inaccessible, proof.preview_token, owner), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
  }
  for (const viewer of [outsider, applicant]) {
    const rejected = await json(await send('POST', path + '/preview', viewer, { action: 'cancel' }), 404);
    expect(rejected).toMatchObject({ code: 'NOT_FOUND' });
    expect(JSON.stringify(rejected)).not.toContain(explanation);
    expect(await json(await confirm(path, proof.preview_token, viewer), 404)).toMatchObject({ code: 'NOT_FOUND' });
  }
  expect(await json(await send('POST', path + '/preview', undefined, { action: 'cancel' }), 401))
    .toMatchObject({ code: 'SESSION_REQUIRED' });
  expect(await json(await send('POST', path + '/preview', editor, { action: 'cancel' }, { csrf: 'invalid' }), 403))
    .toMatchObject({ code: 'CSRF_REJECTED' });
  expect(await json(await confirm(path, proof.preview_token, owner), 409))
    .toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });
  expect(await json(await confirm(path, proof.preview_token, await otherSession(editor)), 409))
    .toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });

  expect((await send('PUT', firstPath + '/roster/' + requested, owner, { action: 'decline' })).status).toBe(204);
  await apply(firstPath, replacement);
  expect((await preview(path, editor)).recipients).toEqual(proof.recipients);
  expect(await json(await confirm(path, proof.preview_token, editor), 409))
    .toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });
  const fresh = await preview(path, editor);
  const key = randomUUID();
  await json(await send('PUT', editorPath, owner, { enabled: false }), 200);
  expect(await json(await confirm(path, fresh.preview_token, editor, key), 404)).toMatchObject({ code: 'NOT_FOUND' });
  expect((await preview(path, owner)).recipients).toEqual({ confirmed: 0, pending: 1 });

  await json(await send('PUT', editorPath, owner, { enabled: true }), 200);
  const accepted = await preview(path, editor);
  await json(await confirm(path, accepted.preview_token, editor, key), 200);
  await json(await send('PUT', editorPath, owner, { enabled: false }), 200);
  const replay = await json(await confirm(path, accepted.preview_token, editor, key), 404);
  expect(replay).toMatchObject({ code: 'NOT_FOUND' });
  expect(JSON.stringify(replay)).not.toContain(explanation);
}, 30_000);
