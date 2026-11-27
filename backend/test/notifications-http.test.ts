import { Buffer } from 'node:buffer';
import {
  afterAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { GeoPublicationService } from '../src/geo/publication/geo-publication.service.js';
import { NotificationDatabase } from '../src/notification/notification-database.js';
import { Notifications } from '../src/notification/notifications.js';
import { ReminderWorker } from '../src/notification/reminder-worker.js';
import {
  actor,
  approve,
  createPoi,
  draftBody,
  json,
  owner,
  positions,
  routePath,
  send,
  server,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Route,
  Trip,
} from './geo-http-fixture.js';

const workerBootstrap = vi.spyOn(ReminderWorker.prototype, 'onApplicationBootstrap').mockImplementation(() => undefined);
afterAll(() => workerBootstrap.mockRestore());

const notificationsPath = '/notifications';
const hour = 60 * 60 * 1000;
const minute = 60 * 1000;

type Publication = { status: string; publication_id: string; operation_id: string };
type Item = { id: string; kind: string; lead_hours: number; trip_id: string; trip_title: string; meeting: { at: string; timezone: string }; read_at: string | null };
type Page = { viewer_id: string; items: Item[]; unread_count: number; next_cursor: string | null };

function meetingIn(hours: number) {
  return new Date(Math.ceil((Date.now() + hour * hours) / minute) * minute);
}

function date(at: Date) {
  return at.toISOString().slice(0, 10);
}

function schedule(at: Date) {
  return { local_date: date(at), local_time: at.toISOString().slice(11, 16), timezone: 'Etc/UTC' };
}

function tick(at: Date, hoursBefore: number, milliseconds = 0) {
  return server.app.get(Notifications).runTick(new Date(at.getTime() - hoursBefore * hour + milliseconds));
}

function list(receiver: Actor, query = '') {
  return send('GET', notificationsPath + query, receiver).then(response => json<Page>(response, 200));
}

async function publish(draft: Trip, route: Route) {
  const path = `/trips/${draft.trip_id}/publish`;
  const publication = await json<Publication>(await send('POST', path, owner, {
    trip_revision_id: draft.trip_revision_id,
    poi_ids: [],
    routes: [{
      day_id: draft.days[0]!.day_id,
      route_id: route.route_id,
      route_revision_id: route.route_revision_id,
    }],
  }), 202);
  const operation = `/trips/${draft.trip_id}/publication-operations/${publication.operation_id}`;
  await expect.poll(async () => (await json<Publication>(await send('GET', operation, owner), 200)).status,
    { timeout: 10_000, interval: 40 }).toBe('succeeded');
}

async function prepare(at: Date, title: string, admissionMode: 'open' | 'request' = 'open', linkedPoi?: string) {
  const created = await json<Trip>(await send('POST', '/trips', owner, {
    title,
    admission_mode: admissionMode,
    start_date: date(at),
    end_date: date(new Date(at.getTime() + 48 * hour)),
  }), 201);
  const bound = await json<Trip>(await send('PUT', `/days/${created.days[0]!.day_id}/route`, owner, {
    trip_revision_id: created.trip_revision_id,
  }), 200);
  const path = `/trips/${bound.trip_id}`;
  const draft = await json<Trip>(await send('PATCH', path, owner, {
    trip_revision_id: bound.trip_revision_id,
    visibility: 'public',
  }), 200);
  if (linkedPoi) {
    expect((await send('PUT', `${path}/pois/${linkedPoi}`, owner)).status).toBe(204);
  }
  const body = draftBody([positions[0], positions[2]], ['foot']);
  const routeUrl = routePath(draft);
  const route = await json<Route>(await send('PUT', routeUrl, owner, {
    ...body,
    points: [{ ...body.points[0], ...(linkedPoi ? { poi_id: linkedPoi } : {}), schedule: schedule(at) }, body.points[1]],
  }), 200);
  await publish(draft, route);
  return {
    draft,
    path,
    routeUrl,
    route,
  };
}

function join(path: string, participant: Actor, status: 'joined' | 'pending' = 'joined') {
  return send('POST', path + '/applications', participant, status === 'joined' ? { admission_mode: 'open' } : undefined)
    .then(async response => expect(await json(response, 200)).toEqual({ status }));
}

function roster(path: string) {
  return send('GET', path + '/roster', owner)
    .then(response => json<{ items: { id: string; user_id: string; status: string }[] }>(response, 200));
}

describe('Trip gathering notifications', () => {
  it('delivers each absolute interval once and restricts list, reads and the counter to the recipient', async () => {
    const at = meetingIn(30);
    const receiver = await actor();
    const { path, draft } = await prepare(at, 'Три напоминания');
    await join(path, receiver);
    await tick(at, 24, -1);
    expect(await list(receiver)).toMatchObject({ viewer_id: receiver.id, items: [], unread_count: 0 });

    for (const lead of [24, 5, 1]) {
      await Promise.all([tick(at, lead), tick(at, lead), tick(at, lead)]);
    }
    await tick(at, 0);
    const all = await list(receiver);
    expect(all.items.map(item => item.lead_hours)).toEqual([1, 5, 24]);
    expect(all.unread_count).toBe(3);
    expect(all.items.every(item => item.read_at === null)).toBe(true);
    const latest = all.items[0]!;
    expect(latest).toMatchObject({
      trip_id: draft.trip_id,
      trip_title: 'Три напоминания',
      kind: 'trip_meeting_reminder',
      meeting: { at: at.toISOString(), timezone: 'Etc/UTC' },
    });
    const top = await list(receiver, '?limit=1');
    expect(top.items).toEqual([latest]);
    expect(top.next_cursor).toBeTruthy();
    const remaining = await list(receiver, `?limit=2&cursor=${top.next_cursor}`);
    expect(remaining.items).toEqual(all.items.slice(1));
    expect(remaining.next_cursor).toBeNull();
    expect(remaining.unread_count).toBe(3);

    const itemRead = `${notificationsPath}/${latest.id}/read`;
    expect(await list(visitor)).toMatchObject({ items: [], next_cursor: null, unread_count: 0 });
    await json(await send('GET', notificationsPath), 401);
    await json(await send('PATCH', itemRead, receiver, {}, { csrf: 'invalid' }), 403);
    await json(await send('PATCH', itemRead, visitor, {}), 404);
    await json(await send('GET', notificationsPath + '?cursor=invalid', receiver), 400);
    const zeroYear = Buffer.from(JSON.stringify(['0000-01-01T00:00:00.000Z', latest.id])).toString('base64url');
    await json(await send('GET', notificationsPath + '?cursor=' + zeroYear, receiver), 400);
    await json(await send('GET', notificationsPath + '?limit=51', receiver), 400);
    expect((await send('PATCH', itemRead, receiver, {})).status).toBe(204);
    const read = (await list(receiver)).items[0]!.read_at;
    expect(read).toBeTruthy();
    expect((await send('PATCH', itemRead, receiver, {})).status).toBe(204);
    expect((await list(receiver)).items[0]!.read_at).toBe(read);
    const unread = await list(receiver, '?unread_only=true');
    expect(unread.items.map(item => item.lead_hours)).toEqual([5, 24]);
    expect(unread.unread_count).toBe(2);
    expect((await send('PATCH', notificationsPath + '/read', receiver, {})).status).toBe(204);
    expect(await list(receiver, '?unread_only=true')).toMatchObject({ items: [], next_cursor: null, unread_count: 0 });

    const current = await json<Trip>(await send('GET', path + '/draft', owner), 200);
    expect(await json(await send('POST', path + '/complete', owner, { trip_revision_id: current.trip_revision_id }), 200))
      .toMatchObject({ lifecycle: 'completed' });
    expect((await list(receiver)).items.map(item => item.lead_hours)).toEqual([1, 5, 24]);
  }, 20_000);

  it('rechecks visibility after reading the notification page, including its unread count', async () => {
    const at = meetingIn(40);
    const receiver = await actor();
    const { path, draft } = await prepare(at, 'Поездка, доступ к которой закрывается');
    await join(path, receiver);
    await tick(at, 24);
    expect(await list(receiver)).toMatchObject({ items: [{ trip_id: draft.trip_id }], unread_count: 1 });

    const database = server.app.get(NotificationDatabase);
    const transaction = database.transaction.bind(database);
    const revokeAfterPage = vi.spyOn(database, 'transaction')
      .mockImplementationOnce(transaction)
      .mockImplementationOnce(async (execute) => {
        const result = await transaction(execute);
        const current = await json<Trip>(await send('GET', path + '/draft', owner), 200);
        await json(await send('PATCH', path, owner, { trip_revision_id: current.trip_revision_id, visibility: 'private' }), 200);
        return result;
      });
    try {
      expect(await list(receiver, '?unread_only=true')).toEqual({
        viewer_id: receiver.id,
        items: [],
        next_cursor: null,
        unread_count: 0,
      });
      expect(revokeAfterPage).toHaveBeenCalledTimes(4);
    }
    finally {
      revokeAfterPage.mockRestore();
    }
  }, 20_000);

  it('keeps the published snapshot for unchanged timing and suppresses old or already passed reminders after a reschedule or removal', async () => {
    const original = meetingIn(62);
    const receiver = await actor();
    const { path, routeUrl, route } = await prepare(original, 'Прогулка до переноса');
    await join(path, receiver);
    await tick(original, 24);
    const before = (await list(receiver)).items[0]!;
    const current = await json<Trip>(await send('GET', path + '/draft', owner), 200);
    const renamed = await json<Trip>(await send('PATCH', path, owner, {
      trip_revision_id: current.trip_revision_id,
      title: 'Новое название прогулки',
    }), 200);
    expect((await list(receiver)).items[0]!.trip_title).toBe('Прогулка до переноса');
    await publish(renamed, route);
    await tick(original, 24);
    expect((await list(receiver)).items).toEqual([{ ...before, trip_title: 'Новое название прогулки' }]);

    const moved = meetingIn(6);
    const updated = await json<Route>(await send('PATCH', routeUrl, owner, {
      route_revision_id: route.route_revision_id,
      target: { kind: 'point', id: route.points[0]!.point_id },
      changes: { schedule: schedule(moved) },
    }), 200);
    const republish = await json<Trip>(await send('GET', path + '/draft', owner), 200);
    await publish(republish, { ...route, route_revision_id: updated.route_revision_id });
    await tick(original, 5);
    await tick(moved, 24, hour);
    expect(await list(receiver)).toMatchObject({ items: [], unread_count: 0 });
    await tick(moved, 5);
    const reminder = (await list(receiver)).items[0]!;
    expect(reminder).toMatchObject({ lead_hours: 5, meeting: { at: moved.toISOString() } });

    const member = (await roster(path)).items.find(item => item.user_id === receiver.id)!;
    const geo = server.app.get(GeoPublicationService);
    const originalSummaries = geo.readSummaries.bind(geo);
    const replaceParticipantDuringRead = vi.spyOn(geo, 'readSummaries').mockImplementationOnce(async (manifests) => {
      const summaries = await originalSummaries(manifests);
      expect((await send('PUT', path + '/roster/' + member.id, owner, { action: 'remove' })).status).toBe(204);
      await join(path, receiver);
      return summaries;
    });
    try {
      expect(await list(receiver)).toMatchObject({ items: [], unread_count: 0 });
    }
    finally {
      replaceParticipantDuringRead.mockRestore();
    }
    await json(await send('PATCH', `${notificationsPath}/${reminder.id}/read`, receiver, {}), 404);
    expect(await list(receiver)).toMatchObject({ items: [], unread_count: 0 });
    await tick(moved, 1);
    expect((await list(receiver)).items.map(item => item.lead_hours)).toEqual([1]);

    const opened = await json<Trip>(await send('GET', path + '/draft', owner), 200);
    await json(await send('PATCH', path, owner, { trip_revision_id: opened.trip_revision_id, visibility: 'private' }), 200);
    expect(await list(receiver)).toMatchObject({ items: [], unread_count: 0 });
  }, 20_000);

  it('skips an already passed threshold, requires actual approval and checks current geometry access', async () => {
    const at = meetingIn(7);
    const receiver = await actor();
    const pending = await actor();
    const poi = await createPoi(owner, 'global');
    const linkedVersion = await approve(poi);
    const { draft, path } = await prepare(at, 'Сбор у открытой точки', 'request', poi.poi_id);
    await join(path, receiver, 'pending');
    await join(path, pending, 'pending');
    const member = (await roster(path)).items.find(item => item.user_id === receiver.id)!;
    expect((await send('PUT', path + '/roster/' + member.id, owner, { action: 'accept' })).status).toBe(204);
    await tick(at, 24);
    expect(await list(receiver)).toMatchObject({ items: [], unread_count: 0 });
    await tick(at, 5);
    expect((await list(receiver)).items.map(item => item.lead_hours)).toEqual([5]);
    expect(await list(pending)).toMatchObject({ items: [], unread_count: 0 });
    await json(await send('PATCH', `/pois/${poi.poi_id}/visibility`, owner, {
      poi_revision_id: linkedVersion.poi_revision_id,
      visibility: 'private',
    }), 200);
    await json(await send('GET', '/catalog/trips/' + draft.trip_id, receiver), 404);
    expect(await list(receiver)).toMatchObject({ items: [], unread_count: 0 });
  }, 20_000);
});
