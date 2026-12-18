import { randomUUID } from 'node:crypto';
import {
  mkdtemp,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import {
  beforeAll,
  expect,
  it,
  vi,
} from 'vitest';
import demoAccount from '../../fixtures/demo-account.json' with { type: 'json' };
import departureChangesVersion from '../../fixtures/demo/0072-departure-changes.json' with { type: 'json' };
import { applyLocalDemoData } from '../local/demo-data.mjs';
import { GeoDatabase } from '../src/geo/geo-database.js';
import { GeoPublicationService } from '../src/geo/publication/geo-publication.service.js';
import {
  readHead,
  readSnapshot,
  saveSnapshot,
} from '../src/geo/routes/route-store.js';
import { ApplicationNotificationIntake } from '../src/notification/application-notification-intake.js';
import { DepartureRescheduleWorker } from '../src/publication/departure-reschedule-worker.js';
import { PublicationWorker } from '../src/publication/publication-worker.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import {
  actor,
  configurePaidDeparturePublicationFixture,
  draftBody,
  geoPool,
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
  action: 'reschedule';
  departure_id: string;
  start_date: string;
  end_date: string;
  new_start_date: string;
  new_end_date: string;
  closes_enrollment: false;
  recipients: { confirmed: number; pending: number };
  notification_text: string;
  preview_token: string;
};
type Roster = { items: { id: string; user_id: string; status: string }[] };
type Notice = {
  id: string;
  kind: string;
  trip_id: string;
  start_date: string;
  end_date: string;
  new_start_date: string;
  new_end_date: string;
  explanation: string | null;
};
type Operation = {
  operation_id: string;
  status: 'pending' | 'succeeded' | 'failed';
  publication_id?: string;
};
type Card = {
  publication_id: string;
  trip_id: string;
  start_date: string;
  end_date: string;
  days: { position: number; local_date: string | null; lines: unknown; legs: unknown }[];
};
type HeldVersion = {
  route_id: string;
  revision_id: string;
  first_point_date: string | null;
  first_point_time: string | null;
  last_point_date: string | null;
  track_date: string | null;
  track_end_date: string | null;
  track_time: string | null;
  track_end_time: string | null;
  geometry: string;
};
type ChangesScope = { organization: string; template: string; departure: string };

configurePaidDeparturePublicationFixture('departure-reschedule');

const title = 'Перенос бесплатного выезда COM-01';
const explanation = 'Организатор перенёс выезд из-за состояния тропы';
const program = {
  title,
  description: 'Двухдневная программа выезда',
  days: [{ description: 'Берег Томи' }, { description: 'Сосновый лес' }],
};
const rescheduleScope = '?include_departure_reschedules=true';
const oldStart = '2200-06-05';
const oldEnd = '2200-06-06';
const newStart = '2200-06-15';
const newEnd = '2200-06-16';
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

function previewBody(date = newStart) {
  return { action: 'reschedule', new_start_date: date, explanation };
}

function preview(path: string, editor: Actor = owner, input = previewBody()) {
  return send('POST', path + '/preview', editor, input, { key: false }).then(response => json<Preview>(response, 200));
}

function confirm(path: string, token: string, editor: Actor = owner, key: string = randomUUID()) {
  return send('POST', path, editor, { preview_token: token }, { key });
}

async function setupOrganization(platform: Actor, organizer: Actor, name: string) {
  return json<Organization>(await send('POST', '/admin/organizations', platform, {
    name,
    owner_user_id: organizer.id,
  }), 201);
}

function datedTrack(route: Route, departure: Departure, organizer: Actor) {
  return server.app.get(GeoDatabase).transaction(async (client) => {
    const head = await readHead(client, route.route_id, true);
    expect(head?.revision_id).toBe(route.route_revision_id);
    const snapshot = await readSnapshot(client, route.route_id, head!.version);
    const [track] = snapshot.tracks;
    Object.assign(track!, {
      schedule_start_date: departure.start_date,
      schedule_start_time: '10:00:00',
      schedule_end_date: departure.end_date,
      schedule_end_time: '12:00:00',
      schedule_timezone: 'Asia/Tomsk',
    });
    return saveSnapshot(client, route.route_id, head!.version, snapshot, {
      actorId: organizer.id,
      key: randomUUID(),
      fingerprint: 'b'.repeat(64),
      kind: 'replace',
    });
  });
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
  for (const [index, { day_id }] of draft.days.entries()) {
    draft = await json<Trip>(await send('PUT', '/days/' + day_id + '/route', organizer, {
      trip_revision_id: draft.trip_revision_id,
    }), 200);
    const body = draftBody([positions[0], positions[1]], ['foot']);
    const route = await json<Route>(await send('PUT', '/routes/' + draft.days.find(day => day.day_id === day_id)!.route_id,
      organizer, index === 0
        ? {
            ...body,
            points: [
              { ...body.points[0], schedule: { local_date: departure.start_date, local_time: '09:20', timezone: 'Asia/Tomsk' } },
              body.points[1],
            ],
          }
        : body), 200);
    const revision = index === 0 ? (await datedTrack(route, departure, organizer)).revision_id : route.route_revision_id;
    routes.push({ day_id, route_id: route.route_id, route_revision_id: revision });
  }
  const command = {
    trip_revision_id: draft.trip_revision_id,
    routes,
    poi_ids: [],
  };
  const key = randomUUID();
  const operation = await json<Operation>(await send('POST', path + '/publish', organizer, command, { key }), 202);
  await server.app.get(PublicationWorker).runOnce();
  const status = await json<Operation>(await send('GET', path + '/publication-operations/' + operation.operation_id, organizer), 200);
  expect(status.status).toBe('succeeded');
  return {
    path,
    manifest: routes,
    operationId: operation.operation_id,
    command,
    key,
  };
}

async function fixture(editor: Actor) {
  const organization = await setupOrganization(platform, owner, 'Тест переноса выезда ' + randomUUID());
  const editorPath = '/organizations/' + organization.id + '/members/' + editor.id;
  await json(await send('PUT', editorPath, owner, { enabled: true }), 200);
  const templates = templatePath(organization.id);
  const template = await json<Template>(await send('POST', templates, editor, program), 201);
  const list = templates + '/' + template.id + '/departures';
  const create = (startDate: string, endDate: string, organizer = editor) => send('POST', list, organizer, {
    template_revision_id: template.template_revision_id,
    start_date: startDate,
    end_date: endDate,
    capacity: 4,
    price_minor: 0,
    currency: 'RUB',
    sales_start_date: null,
    sales_end_date: null,
  }).then(response => json<Departure>(response, 201));
  const first = await create(oldStart, oldEnd);
  const firstPublication = await publish(first, editor);
  return {
    platform,
    editorPath,
    list,
    create,
    first,
    firstPublication,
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

async function refreshSession(user: Actor): Promise<Actor> {
  const response = await send('POST', '/auth/refresh', user);
  const profile = await json<{ id: string; csrf_token: string }>(response, 200);
  const cookie = response.headers.getSetCookie().find(value => value.startsWith('tropio_session='))?.split(';')[0];
  expect(cookie).toBeTruthy();
  expect(cookie).not.toBe(user.cookie);
  return { id: profile.id, csrf: profile.csrf_token, cookie: cookie! };
}

function card(id: string) {
  return send('GET', '/catalog/trips/' + id).then(response => json<Card>(response, 200));
}

function status(path: string, operationId: string, viewer: Actor = owner) {
  return send('GET', path + '/' + operationId, viewer).then(response => json<Operation>(response, 200));
}

async function accepted(path: string, token: string, editor: Actor, key: string) {
  const response = await confirm(path, token, editor, key);
  const operation = await json<Operation>(response, 202);
  expect(operation).toMatchObject({ action: 'reschedule', status: 'pending', operation_id: expect.any(String) });
  expect(response.headers.get('location')).toBe('/api/v1' + path + '/' + operation.operation_id);
  return operation;
}

function rescheduleNotifications(recipient: Actor, scope = rescheduleScope) {
  return send('GET', '/notifications' + scope, recipient)
    .then(response => json<{ items: Notice[] }>(response, 200))
    .then(page => page.items.filter(item => item.kind === 'trip_departure_rescheduled'));
}

function activeInvitation(tripId: string) {
  const database = server.app.get(TravelDatabase);
  return database.transaction(async (client) => {
    const { rows: [invitation] } = await client.query<{ id: string }>(
      'INSERT INTO travel.trip_invitations (trip_id, inviter_user_id) VALUES ($1, $2) RETURNING id', [tripId, owner.id],
    );
    return '/trip-invitations/' + invitation!.id;
  });
}

async function heldGeometry(operationId: string) {
  const { rows } = await geoPool.query<HeldVersion>(
    `SELECT h.route_id, v.revision_id, p.schedule_start_date::text AS first_point_date,
       p.schedule_start_time::text AS first_point_time, q.schedule_start_date::text AS last_point_date,
       t.schedule_start_date::text AS track_date, t.schedule_end_date::text AS track_end_date,
       t.schedule_start_time::text AS track_time, t.schedule_end_time::text AS track_end_time, t.geom::text AS geometry
     FROM geo.route_geometry_holds h
     JOIN geo.route_geometry_versions v ON (v.route_id, v.version) = (h.route_id, h.route_version)
     JOIN geo.route_points p ON (p.route_id, p.route_version, p.position) = (h.route_id, h.route_version, 0)
     JOIN geo.route_points q ON (q.route_id, q.route_version, q.position) = (h.route_id, h.route_version, 1)
     JOIN geo.tracks t ON (t.route_id, t.route_version, t.start_point_id) = (h.route_id, h.route_version, p.point_id)
     WHERE h.travel_operation_id = $1 ORDER BY h.route_id`, [operationId],
  );
  return rows;
}

async function activeGeoOperation(id: string) {
  const database = server.app.get(TravelDatabase);
  return database.transaction(async (client) => {
    const { rows: [row] } = await client.query<{ operation_id: string }>(
      `SELECT v.operation_id FROM travel.trips t
       JOIN travel.trip_versions v ON (v.trip_id, v.publication_id) = (t.id, t.publication_id)
       WHERE t.id = $1`, [id],
    );
    return row!.operation_id;
  });
}

function delayGeoResponse(loseResponse: boolean) {
  const geo = server.app.get(GeoPublicationService);
  const prepare = geo.prepareDepartureReschedule.bind(geo);
  let onPrepared!: () => void;
  let release!: () => void;
  const prepared = new Promise<void>((resolve) => {
    onPrepared = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const spy = vi.spyOn(geo, 'prepareDepartureReschedule').mockImplementationOnce(async (...input) => {
    const result = await prepare(...input);
    onPrepared();
    await held;
    if (loseResponse) {
      throw new Error('Temporary loss of the Geo preparation response');
    }
    return result;
  });
  return { prepared, release, spy };
}

it('AT-14 switches only the selected free departure after a recoverable Geo preparation', async () => {
  const [editor, confirmed, pending, siblingConfirmed, siblingPending, outsider] = await Promise.all(
    [actor(), actor(), actor(), actor(), actor(), actor()],
  );
  const { first, firstPublication, create, list, scope } = await fixture(editor);
  const second = await create('2200-06-11', '2200-06-12');
  const sibling = await publish(second, editor);
  await apply(firstPublication.path, confirmed, true);
  await apply(firstPublication.path, pending);
  await apply(sibling.path, siblingConfirmed, true);
  await apply(sibling.path, siblingPending);
  const invitation = await activeInvitation(first.id);
  const before = await card(first.id);
  const siblingCard = await card(second.id);
  const rosterBefore = await roster(firstPublication.path);
  const siblingRoster = await roster(sibling.path);
  const listDepartures = () => send('GET', list, owner).then(response => json<{ items: Departure[] }>(response, 200));
  const siblingEntry = (await listDepartures()).items.find(item => item.id === second.id);
  const oldHolds = await heldGeometry(firstPublication.operationId);
  expect(oldHolds).toHaveLength(2);
  expect(oldHolds).toContainEqual(expect.objectContaining({
    route_id: firstPublication.manifest[0]!.route_id,
    revision_id: firstPublication.manifest[0]!.route_revision_id,
    first_point_date: oldStart,
    first_point_time: '09:20:00',
    last_point_date: null,
    track_date: oldStart,
    track_end_date: oldEnd,
    track_time: '10:00:00',
    track_end_time: '12:00:00',
  }));
  expect(before).toMatchObject({
    start_date: oldStart,
    end_date: oldEnd,
    meeting: { at: '2200-06-05T02:20:00.000Z', timezone: 'Asia/Tomsk' },
    applications_open: true,
  });
  expect(await json(await send('GET', invitation, outsider), 200)).toMatchObject({ start_date: oldStart });

  const path = changes(scope);
  expect(await json(await send('POST', path + '/preview', editor, previewBody(second.start_date)), 409))
    .toMatchObject({ code: 'TRIP_DEPARTURE_DATES_CONFLICT' });
  const proof = await preview(path, editor);
  expect(proof).toMatchObject({
    action: 'reschedule',
    departure_id: first.id,
    start_date: oldStart,
    end_date: oldEnd,
    new_start_date: newStart,
    new_end_date: newEnd,
    closes_enrollment: false,
    recipients: { confirmed: 1, pending: 1 },
  });
  expect(proof.notification_text).toContain(explanation);
  const confirmingEditor = await refreshSession(editor);
  expect(await json(await confirm(path, proof.preview_token, confirmingEditor, firstPublication.key), 409))
    .toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  const key = randomUUID();
  const operation = await accepted(path, proof.preview_token, confirmingEditor, key);
  const activeEditor = await refreshSession(confirmingEditor);
  expect(await accepted(path, proof.preview_token, activeEditor, key)).toEqual(operation);
  expect(await json(await send('POST', firstPublication.path + '/publish', activeEditor, firstPublication.command, { key }), 409))
    .toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  const delay = delayGeoResponse(true);
  const worker = server.app.get(DepartureRescheduleWorker);
  const attempt = worker.runOnce();
  try {
    await Promise.race([delay.prepared, attempt.then(() => {
      throw new Error('Worker returned before the Geo preparation was stored');
    })]);
    expect(await status(path, operation.operation_id, activeEditor)).toMatchObject({ status: 'pending' });
    expect(await card(first.id)).toEqual(before);
    expect(await card(second.id)).toEqual(siblingCard);
    expect(await rescheduleNotifications(confirmed)).toEqual([]);
  }
  finally {
    delay.release();
    await attempt;
    delay.spy.mockRestore();
  }
  expect(await status(path, operation.operation_id)).toMatchObject({ status: 'pending' });
  await expect.poll(async () => {
    await worker.runOnce();
    return status(path, operation.operation_id);
  }, { timeout: 12_000, interval: 80 }).toMatchObject({
    status: 'succeeded',
    departure_id: first.id,
    start_date: newStart,
    end_date: newEnd,
    lifecycle: 'planned',
    notifications_queued: 2,
  });

  const result = await status(path, operation.operation_id);
  const after = await card(first.id);
  expect(after.publication_id).not.toBe(before.publication_id);
  expect(after.publication_id).toBe(result.publication_id);
  expect(after).toMatchObject({
    trip_id: first.id,
    start_date: newStart,
    end_date: newEnd,
    meeting: { at: '2200-06-15T02:20:00.000Z', timezone: 'Asia/Tomsk' },
    applications_open: true,
    days: [{ ...before.days[0], local_date: newStart }, { ...before.days[1], local_date: newEnd }],
  });
  expect(JSON.stringify(after)).not.toContain(explanation);
  const newGeoOperation = await activeGeoOperation(first.id);
  expect(newGeoOperation).not.toBe(firstPublication.operationId);
  const newHolds = await heldGeometry(newGeoOperation);
  expect(newHolds).toHaveLength(2);
  expect(await heldGeometry(firstPublication.operationId)).toEqual(oldHolds);
  for (const [index, previous] of oldHolds.entries()) {
    const current = newHolds[index]!;
    expect(current).toMatchObject({
      route_id: previous.route_id,
      geometry: previous.geometry,
      first_point_date: previous.first_point_date === oldStart ? newStart : null,
      first_point_time: previous.first_point_time,
      last_point_date: previous.last_point_date,
      track_date: previous.track_date === oldStart ? newStart : null,
      track_end_date: previous.track_end_date === oldEnd ? newEnd : null,
      track_time: previous.track_time,
      track_end_time: previous.track_end_time,
    });
    if (previous.first_point_date) {
      expect(current.revision_id).not.toBe(previous.revision_id);
    }
  }

  expect(await roster(firstPublication.path)).toEqual(rosterBefore);
  expect(await json(await send('GET', invitation, outsider), 200)).toMatchObject({ start_date: newStart });
  expect(await card(second.id)).toEqual(siblingCard);
  expect(await roster(sibling.path)).toEqual(siblingRoster);
  const entries = (await listDepartures()).items;
  expect(entries.find(item => item.id === second.id)).toEqual(siblingEntry);
  expect(entries.find(item => item.id === first.id)).toMatchObject({ start_date: newStart, end_date: newEnd, price_minor: 0 });
  expect((await create(oldStart, oldEnd, activeEditor)).id).not.toBe(first.id);

  const intake = server.app.get(ApplicationNotificationIntake);
  await intake.run();
  await intake.run();
  for (const recipient of [confirmed, pending]) {
    expect(await rescheduleNotifications(recipient)).toEqual([
      expect.objectContaining({
        trip_id: first.id,
        start_date: oldStart,
        end_date: oldEnd,
        new_start_date: newStart,
        new_end_date: newEnd,
        explanation,
      }),
    ]);
  }
  for (const recipient of [siblingConfirmed, siblingPending, outsider]) {
    expect(await rescheduleNotifications(recipient)).toEqual([]);
  }
  expect(await rescheduleNotifications(confirmed, '')).toEqual([]);
  expect(await accepted(path, proof.preview_token, activeEditor, key)).toEqual(operation);
}, 30_000);

it('AT-54 scopes preview, confirmation, status and replay to the current session and actual managed departure', async () => {
  const [editor, outsider, applicant, replacement] = await Promise.all([actor(), actor(), actor(), actor()]);
  const { first, firstPublication, scope, editorPath, create } = await fixture(editor);
  const sibling = await create('2200-06-11', '2200-06-12');
  const otherOrganization = await setupOrganization(platform, outsider, 'Другая организация ' + randomUUID());
  const anotherOwned = await setupOrganization(platform, owner, 'Другая организация владельца ' + randomUUID());
  const otherTemplate = await json<Template>(await send('POST', templatePath(scope.organization), owner, program), 201);
  const path = changes(scope);
  const before = await card(first.id);
  const requested = await apply(firstPublication.path, applicant);
  const proof = await preview(path, editor);
  expect((await preview(path, owner)).departure_id).toBe(scope.departure);
  expect(proof.recipients).toEqual({ confirmed: 0, pending: 1 });

  const inaccessible = [
    changes({ ...scope, organization: otherOrganization.id }),
    changes({ ...scope, organization: anotherOwned.id }),
    changes({ ...scope, template: otherTemplate.id }),
    changes({ ...scope, departure: randomUUID() }),
  ];
  for (const foreignPath of inaccessible) {
    expect(await json(await send('POST', foreignPath + '/preview', owner, previewBody()), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await confirm(foreignPath, proof.preview_token, owner), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
  }
  for (const unauthorized of [outsider, applicant]) {
    const rejected = await json(await send('POST', path + '/preview', unauthorized, previewBody()), 404);
    expect(rejected).toMatchObject({ code: 'NOT_FOUND' });
    expect(JSON.stringify(rejected)).not.toContain(explanation);
    expect(await json(await confirm(path, proof.preview_token, unauthorized), 404)).toMatchObject({ code: 'NOT_FOUND' });
  }
  expect(await json(await send('POST', path + '/preview', undefined, previewBody()), 401))
    .toMatchObject({ code: 'SESSION_REQUIRED' });
  expect(await json(await send('POST', path + '/preview', editor, previewBody(), { csrf: 'invalid' }), 403))
    .toMatchObject({ code: 'CSRF_REJECTED' });
  expect(await json(await send('POST', path, editor, { preview_token: proof.preview_token }, { origin: 'https://other.invalid' }), 403))
    .toMatchObject({ code: 'CSRF_REJECTED' });
  expect(await json(await confirm(path, proof.preview_token, owner), 409))
    .toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });
  expect(await json(await confirm(path, proof.preview_token, await otherSession(editor)), 409))
    .toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });

  expect((await send('PUT', firstPublication.path + '/roster/' + requested, owner, { action: 'decline' })).status).toBe(204);
  await apply(firstPublication.path, replacement);
  const acceptedProof = await preview(path, editor);
  expect(acceptedProof.recipients).toEqual(proof.recipients);
  expect(await json(await confirm(path, proof.preview_token, editor), 409))
    .toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });

  const key = randomUUID();
  const operation = await accepted(path, acceptedProof.preview_token, editor, key);
  for (const foreignPath of [...inaccessible, changes({ ...scope, departure: sibling.id })]) {
    expect(await json(await send('GET', foreignPath + '/' + operation.operation_id, owner), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
  }
  expect(await json(await send('GET', path + '/' + randomUUID(), owner), 404))
    .toMatchObject({ code: 'NOT_FOUND' });
  for (const unauthorized of [outsider, applicant]) {
    const rejected = await json(await send('GET', path + '/' + operation.operation_id, unauthorized), 404);
    expect(rejected).toMatchObject({ code: 'NOT_FOUND' });
    expect(JSON.stringify(rejected)).not.toContain(explanation);
    expect(JSON.stringify(rejected)).not.toContain(newStart);
  }
  expect(await status(path, operation.operation_id)).toMatchObject({ status: 'pending' });
  const delay = delayGeoResponse(false);
  const worker = server.app.get(DepartureRescheduleWorker);
  const attempt = worker.runOnce();
  try {
    await Promise.race([delay.prepared, attempt.then(() => {
      throw new Error('Worker returned before the Geo preparation was stored');
    })]);
    await json(await send('PUT', editorPath, owner, { enabled: false }), 200);
    expect(await json(await send('GET', path + '/' + operation.operation_id, editor), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await confirm(path, acceptedProof.preview_token, editor, key), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
  }
  finally {
    delay.release();
    await attempt;
    delay.spy.mockRestore();
  }
  expect(await status(path, operation.operation_id)).toMatchObject({ status: 'failed', code: 'NOT_FOUND' });
  expect(await card(first.id)).toEqual(before);
  await server.app.get(PublicationWorker).runOnce();
  expect(await heldGeometry(operation.operation_id)).toEqual([]);
  await server.app.get(ApplicationNotificationIntake).run();
  expect(await rescheduleNotifications(replacement)).toEqual([]);
}, 30_000);

it.each([
  ['replacement', 'TRIP_REVISION_CONFLICT'],
  ['cancellation', 'PUBLICATION_CANCELLED'],
  ['occupied range', 'TRIP_DEPARTURE_DATES_CONFLICT'],
] as const)('AT-14 keeps the original publication when %s wins after acceptance', async (first, code) => {
  const [editor, applicant, replacement] = await Promise.all([actor(), actor(), actor()]);
  const { firstPublication, scope, create } = await fixture(editor);
  const requested = await apply(firstPublication.path, applicant);
  const path = changes(scope);
  const before = await card(scope.departure);
  const proof = await preview(path, editor);
  const operation = await accepted(path, proof.preview_token, editor, randomUUID());
  const worker = server.app.get(DepartureRescheduleWorker);
  const delay = delayGeoResponse(false);
  const attempt = worker.runOnce();
  try {
    await Promise.race([delay.prepared, attempt.then(() => {
      throw new Error('Worker returned before the Geo preparation was stored');
    })]);
    if (first === 'cancellation') {
      const cancellation = await json<Preview>(await send('POST', path + '/preview', editor, { action: 'cancel' }), 200);
      expect(await json(await confirm(path, cancellation.preview_token, editor), 200))
        .toMatchObject({ lifecycle: 'cancelled', start_date: oldStart, end_date: oldEnd });
    }
    else if (first === 'replacement') {
      expect((await send('PUT', firstPublication.path + '/roster/' + requested, owner, { action: 'decline' })).status).toBe(204);
      await apply(firstPublication.path, replacement);
    }
    else {
      await create(newStart, newEnd);
    }
  }
  finally {
    delay.release();
    await attempt;
    delay.spy.mockRestore();
  }
  expect(await status(path, operation.operation_id)).toMatchObject({
    status: 'failed',
    code,
  });
  const retained = await card(scope.departure);
  expect(retained).toMatchObject({
    publication_id: before.publication_id,
    start_date: oldStart,
    end_date: oldEnd,
    lifecycle: first === 'cancellation' ? 'cancelled' : 'planned',
  });
  await server.app.get(PublicationWorker).runOnce();
  expect(await heldGeometry(operation.operation_id)).toEqual([]);
  await server.app.get(ApplicationNotificationIntake).run();
  expect(await rescheduleNotifications(applicant)).toEqual([]);
  expect(await rescheduleNotifications(replacement)).toEqual([]);
}, 30_000);

it('loads the free departure demo independently and preserves real rescheduling and cancellation on replay', async () => {
  const { organizationId, owner: demoOwner, editor: demoEditor, startDates } = departureChangesVersion.departureChanges;
  const databases = {
    identityUrl: process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
    travelUrl: process.env.TROPIO_TRAVEL_TEST_DATABASE_URL!,
    geoUrl: process.env.TROPIO_GEO_TEST_DATABASE_URL!,
    socialUrl: process.env.TROPIO_SOCIAL_TEST_DATABASE_URL!,
    messagingUrl: process.env.TROPIO_MESSAGING_TEST_DATABASE_URL!,
    commerceUrl: process.env.TROPIO_COMMERCE_TEST_DATABASE_URL!,
  };
  const profiles = async (profile: { id: string; email: string }): Promise<Actor> => {
    const response = await send('POST', '/auth/login', undefined, { email: profile.email, password: demoAccount.password });
    const { id, csrf_token: csrf } = await json<{ id: string; csrf_token: string }>(response, 200);
    const cookie = response.headers.getSetCookie().find(value => value.startsWith('tropio_session='))?.split(';')[0];
    expect(id).toBe(profile.id);
    expect(cookie).toBeTruthy();
    return { id, csrf, cookie: cookie! };
  };
  const directory = await mkdtemp(join(tmpdir(), 'tropio-departure-demo-'));
  try {
    await writeFile(join(directory, '0001-departure-changes.json'), JSON.stringify({ ...departureChangesVersion, version: 1 }));
    expect(await applyLocalDemoData(databases, directory)).toBe(true);
    const [organizer, editor, traveler] = await Promise.all([profiles(demoOwner), profiles(demoEditor), profiles(demoAccount)]);
    const templates = templatePath(organizationId);
    const { items: [template] } = await json<{ items: Template[] }>(await send('GET', templates, organizer), 200);
    const list = async () => (await json<{ items: Departure[] }>(
      await send('GET', `${templates}/${template!.id}/departures`, organizer), 200,
    )).items;
    const departures = await list();
    expect(departures.map(({ start_date }) => start_date)).toEqual(startDates);
    for (const departure of departures) {
      expect(departure).toMatchObject({
        lifecycle: 'planned',
        price_minor: 0,
        occupied_slots: 1,
        pending_applications: 1,
        available_actions: ['cancel', 'reschedule'],
      });
      expect(await card(departure.id)).toMatchObject({
        meeting: { timezone: 'Asia/Tomsk' },
        days: [{ local_date: departure.start_date }, { local_date: departure.end_date }],
      });
    }
    const [first, second] = departures;
    const path = (departureId: string) => changes({ organization: organizationId, template: template!.id, departure: departureId });
    const proposed = await preview(path(first!.id), editor, previewBody('2027-06-08'));
    const operation = await accepted(path(first!.id), proposed.preview_token, editor, randomUUID());
    await server.app.get(DepartureRescheduleWorker).runOnce();
    expect(await status(path(first!.id), operation.operation_id, organizer)).toMatchObject({ status: 'succeeded' });
    const cancellation = await json<Preview>(await send('POST', path(second!.id) + '/preview', editor, { action: 'cancel' }), 200);
    expect(await json(await confirm(path(second!.id), cancellation.preview_token, editor), 200)).toMatchObject({ lifecycle: 'cancelled' });
    const changed = await list();
    expect(changed.slice(0, 2)).toMatchObject([
      {
        id: first!.id,
        start_date: '2027-06-08',
        end_date: '2027-06-09',
        lifecycle: 'planned',
      },
      {
        id: second!.id,
        start_date: startDates[1],
        lifecycle: 'cancelled',
        available_actions: [],
      },
    ]);
    expect(changed.slice(2)).toEqual(departures.slice(2));
    expect(await json(await send('GET', '/me/trips?status=cancelled', traveler), 200)).toMatchObject({
      items: expect.arrayContaining([expect.objectContaining({ trip_id: second!.id, lifecycle: 'cancelled' })]),
    });
    await server.app.get(TravelDatabase).transaction(client =>
      client.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = 1'));
    expect(await applyLocalDemoData(databases, directory)).toBe(true);
    expect(await list()).toEqual(changed);
  }
  finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 120_000);
