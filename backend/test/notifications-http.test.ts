import { Buffer } from 'node:buffer';
import {
  createECDH,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import {
  afterAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import webPush from 'web-push';
import { GeoPublicationService } from '../src/geo/publication/geo-publication.service.js';
import { NotificationDatabase } from '../src/notification/notification-database.js';
import { NotificationPush } from '../src/notification/notification-push.js';
import { Notifications } from '../src/notification/notifications.js';
import { ReminderWorker } from '../src/notification/reminder-worker.js';
import type { PushSender } from '../src/notification/web-push.js';
import {
  actor,
  approve,
  configureNotificationFixture,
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

const vapid = webPush.generateVAPIDKeys();
const pushSender = vi.fn<PushSender>(async () => ({ statusCode: 201 }));
configureNotificationFixture({
  push: {
    ...vapid,
    subject: 'mailto:push@example.test',
  },
  pushSender,
});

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

function pushDevice() {
  const subscriber = createECDH('prime256v1');
  subscriber.generateKeys();
  const id = randomUUID();
  return {
    id,
    path: `${notificationsPath}/push/subscriptions/${id}`,
    subscription: {
      endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
      keys: { p256dh: subscriber.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') },
    },
  };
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
  it('binds consent to the current session and secures subscription commands', async () => {
    const receiver = await actor();
    const config = notificationsPath + '/push';
    const { path, subscription: body } = pushDevice();

    expect(await json(await send('GET', config), 401)).toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await json(await send('GET', path, receiver), 200)).toEqual({ enabled: false });
    expect(await json(await send('GET', config, receiver), 200)).toEqual({ public_key: vapid.publicKey });
    expect(await json(await send('GET', config + '/subscriptions/invalid', receiver), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await json(await send('PUT', path, receiver, body, { csrf: 'invalid' }), 403)).toMatchObject({ code: 'CSRF_REJECTED' });
    expect(await json(await send('PUT', path, receiver, { ...body, endpoint: 'https://127.0.0.1/push' }), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    expect((await send('PUT', path, receiver, body)).status).toBe(204);
    expect((await send('PUT', path, receiver, body)).status).toBe(204);
    expect(await json(await send('GET', path, receiver), 200)).toEqual({ enabled: true });
    expect(await json(await send('GET', path, visitor), 200)).toEqual({ enabled: false });
    expect(await json(await send('PUT', config + '/subscriptions/' + randomUUID(), visitor, body), 409))
      .toMatchObject({ code: 'PUSH_SUBSCRIPTION_CONFLICT' });
    expect((await send('DELETE', path, visitor)).status).toBe(204);
    expect(await json(await send('GET', path, receiver), 200)).toEqual({ enabled: true });
    expect(await json(await send('DELETE', path, receiver, undefined, { csrf: 'invalid' }), 403)).toMatchObject({ code: 'CSRF_REJECTED' });
    expect((await send('DELETE', path, receiver)).status).toBe(204);
    expect((await send('DELETE', path, receiver)).status).toBe(204);
    expect(await json(await send('GET', path, receiver), 200)).toEqual({ enabled: false });
  });

  it('sends the three upcoming reminders once per enabled device and stops pending and future attempts after disabling', async () => {
    pushSender.mockClear();
    const receiver = await actor();
    const enabled = pushDevice();
    const disabled = pushDevice();
    for (const device of [enabled, disabled]) {
      expect((await send('PUT', device.path, receiver, device.subscription)).status).toBe(204);
    }
    const at = meetingIn(80);
    const { path } = await prepare(at, 'Доставка на два устройства');
    await join(path, receiver);
    const push = server.app.get(NotificationPush);

    await Promise.all([tick(at, 24), tick(at, 24)]);
    const first = (await list(receiver)).items[0]!;
    await Promise.all([push.runDelivery(new Date(at.getTime() - 24 * hour)), push.runDelivery(new Date(at.getTime() - 24 * hour))]);
    expect(pushSender.mock.calls.map(([, payload]) => payload)).toEqual(expect.arrayContaining([
      { kind: 'trip_meeting_reminder', id: first.id, subscription_id: enabled.id },
      { kind: 'trip_meeting_reminder', id: first.id, subscription_id: disabled.id },
    ]));
    expect(pushSender).toHaveBeenCalledTimes(2);

    await tick(at, 5);
    expect((await send('DELETE', disabled.path, receiver)).status).toBe(204);
    await push.runDelivery(new Date(at.getTime() - 5 * hour));
    await tick(at, 1);
    await push.runDelivery(new Date(at.getTime() - hour));
    await push.runDelivery(new Date(at.getTime() - hour));

    const reminders = (await list(receiver)).items;
    expect(reminders.map(item => item.lead_hours)).toEqual([1, 5, 24]);
    expect(pushSender.mock.calls.map(([, payload]) => payload).filter(payload => payload.subscription_id === enabled.id).map(payload => payload.id))
      .toEqual(reminders.toReversed().map(item => item.id));
    expect(pushSender.mock.calls.filter(([, payload]) => payload.subscription_id === disabled.id)).toHaveLength(1);
    expect((await send('DELETE', enabled.path, receiver)).status).toBe(204);
  }, 20_000);

  it('queues the next reminder during a provider request and serializes disabling with that delivery', async () => {
    pushSender.mockClear();
    const receiver = await actor();
    const device = pushDevice();
    expect((await send('PUT', device.path, receiver, device.subscription)).status).toBe(204);
    const at = meetingIn(80);
    const { path } = await prepare(at, 'Отключение во время доставки');
    await join(path, receiver);
    await tick(at, 24);

    let releaseProvider!: () => void;
    const providerWait = new Promise<void>((resolve) => {
      releaseProvider = resolve;
    });
    pushSender.mockImplementationOnce(async () => {
      await providerWait;
      return { statusCode: 201 };
    });
    const push = server.app.get(NotificationPush);
    const delivery = push.runDelivery(new Date(at.getTime() - 24 * hour));
    let disable: ReturnType<typeof send> | undefined;
    try {
      await expect.poll(() => pushSender.mock.calls.length).toBe(1);
      expect(await tick(at, 5)).toBe(1);
      disable = send('DELETE', device.path, receiver);
      const database = server.app.get(NotificationDatabase);
      await expect.poll(() => database.transaction(async client => (await client.query(
        `SELECT DISTINCT waiting.pid FROM pg_locks waiting
         JOIN pg_locks holding ON holding.pid = ANY(pg_blocking_pids(waiting.pid))
         WHERE NOT waiting.granted AND holding.database = (SELECT oid FROM pg_database WHERE datname = current_database())
           AND holding.relation = 'notification.push_subscriptions'::regclass AND holding.mode = 'RowShareLock'`,
      )).rowCount)).toBe(1);
    }
    finally {
      releaseProvider();
      await Promise.allSettled([delivery, disable]);
    }

    expect(await delivery).toBe(1);
    expect((await disable)?.status).toBe(204);
    expect(await push.runDelivery(new Date(at.getTime() - 5 * hour))).toBe(0);
    expect(pushSender).toHaveBeenCalledTimes(1);
    expect((await list(receiver)).items.map(item => item.lead_hours)).toEqual([5, 24]);
  }, 20_000);

  it('retries a transient provider error, removes a dead subscription and drops delivery after logout', async () => {
    pushSender.mockClear();
    const receiver = await actor();
    const device = pushDevice();
    expect((await send('PUT', device.path, receiver, device.subscription)).status).toBe(204);
    const at = meetingIn(80);
    const { path } = await prepare(at, 'Повтор доставки и выход');
    await join(path, receiver);
    await tick(at, 24);

    pushSender.mockResolvedValueOnce({ statusCode: 503 }).mockResolvedValueOnce({ statusCode: 410 });
    const push = server.app.get(NotificationPush);
    const first = at.getTime() - 24 * hour;
    expect(await push.runDelivery(new Date(first))).toBe(1);
    expect(await push.runDelivery(new Date(first + 14_999))).toBe(0);
    expect(await push.runDelivery(new Date(first + 15_000))).toBe(1);
    expect(pushSender).toHaveBeenCalledTimes(2);
    expect(pushSender.mock.calls[0]?.[1]).toEqual(pushSender.mock.calls[1]?.[1]);
    expect(await json(await send('GET', device.path, receiver), 200)).toEqual({ enabled: false });

    const next = pushDevice();
    expect((await send('PUT', next.path, receiver, next.subscription)).status).toBe(204);
    await tick(at, 5);
    expect((await send('POST', '/auth/logout', receiver)).status).toBe(204);
    expect(await push.runDelivery(new Date(at.getTime() - 5 * hour))).toBe(1);
    expect(pushSender).toHaveBeenCalledTimes(2);
    expect((await send('GET', next.path, receiver)).status).toBe(401);
  }, 20_000);

  it('keeps the center entry but suppresses pending delivery if the trip is completed early', async () => {
    pushSender.mockClear();
    const receiver = await actor();
    const device = pushDevice();
    expect((await send('PUT', device.path, receiver, device.subscription)).status).toBe(204);
    const at = meetingIn(80);
    const { path } = await prepare(at, 'Сбор завершён раньше');
    await join(path, receiver);
    await tick(at, 24);

    const current = await json<Trip>(await send('GET', path + '/draft', owner), 200);
    expect(await json(await send('POST', path + '/complete', owner, { trip_revision_id: current.trip_revision_id }), 200))
      .toMatchObject({ lifecycle: 'completed' });
    expect(await server.app.get(NotificationPush).runDelivery(new Date(at.getTime() - 24 * hour))).toBe(1);
    expect(pushSender).not.toHaveBeenCalled();
    expect((await list(receiver)).items.map(item => item.lead_hours)).toEqual([24]);
    expect((await send('DELETE', device.path, receiver)).status).toBe(204);
  }, 20_000);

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
