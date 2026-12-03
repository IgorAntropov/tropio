import { Buffer } from 'node:buffer';
import {
  createECDH,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import {
  afterAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import webPush from 'web-push';
import { GeoPublicationService } from '../src/geo/publication/geo-publication.service.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { configuredApplicationEmailSender } from '../src/mail/application-request-mail.js';
import type { ApplicationEmailSender } from '../src/mail/application-request-mail.js';
import type { ChatEmailSender } from '../src/mail/chat-digest-mail.js';
import { ChatNotificationFacts } from '../src/messaging/chat-notification-facts.js';
import { ApplicationEmails } from '../src/notification/application-emails.js';
import { ApplicationNotificationIntake } from '../src/notification/application-notification-intake.js';
import { ChatEmails } from '../src/notification/chat-emails.js';
import { ChatNotificationIntake } from '../src/notification/chat-notification-intake.js';
import { ChatPush } from '../src/notification/chat-push.js';
import { NotificationDatabase } from '../src/notification/notification-database.js';
import { NotificationPush } from '../src/notification/notification-push.js';
import { Notifications } from '../src/notification/notifications.js';
import { ReminderWorker } from '../src/notification/reminder-worker.js';
import type { PushSender } from '../src/notification/web-push.js';
import { SocialFriendships } from '../src/social/friendships.js';
import { TripApplications } from '../src/travel/trip-applications.js';
import { TripFriendInvitations } from '../src/travel/trip-friend-invitations.js';
import {
  actor,
  approve,
  configureNotificationFixture,
  createPoi,
  draftBody,
  identityPool,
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
const emailSender = vi.fn<ApplicationEmailSender>(async () => 'accepted');
const chatEmailSender = vi.fn<ChatEmailSender>(async () => 'accepted');
configureNotificationFixture({
  push: {
    ...vapid,
    subject: 'mailto:push@example.test',
  },
  pushSender,
  emailSender,
  chatEmailSender,
});

const notificationsPath = '/notifications';
const emailPreferencesPath = notificationsPath + '/email/preferences';
const chatEmailPreferencesPath = notificationsPath + '/chat-email/preferences';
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

function inbox(receiver: Actor, query = '') {
  return list(receiver, '?include_applications=true' + (query ? '&' + query : ''));
}

async function publish(draft: Trip, route: Route, organizer = owner) {
  const path = `/trips/${draft.trip_id}/publish`;
  const publication = await json<Publication>(await send('POST', path, organizer, {
    trip_revision_id: draft.trip_revision_id,
    poi_ids: [],
    routes: [{
      day_id: draft.days[0]!.day_id,
      route_id: route.route_id,
      route_revision_id: route.route_revision_id,
    }],
  }), 202);
  const operation = `/trips/${draft.trip_id}/publication-operations/${publication.operation_id}`;
  let published: Publication | undefined;
  await expect.poll(async () => {
    published = await json<Publication>(await send('GET', operation, organizer), 200);
    return published.status;
  }, { timeout: 10_000, interval: 40 }).toBe('succeeded');
  return published!;
}

async function prepare(at: Date, title: string, admissionMode: 'open' | 'request' = 'open', linkedPoi?: string, organizer = owner) {
  const created = await json<Trip>(await send('POST', '/trips', organizer, {
    title,
    admission_mode: admissionMode,
    start_date: date(at),
    end_date: date(new Date(at.getTime() + 48 * hour)),
  }), 201);
  const bound = await json<Trip>(await send('PUT', `/days/${created.days[0]!.day_id}/route`, organizer, {
    trip_revision_id: created.trip_revision_id,
  }), 200);
  const path = `/trips/${bound.trip_id}`;
  const draft = await json<Trip>(await send('PATCH', path, organizer, {
    trip_revision_id: bound.trip_revision_id,
    visibility: 'public',
  }), 200);
  if (linkedPoi) {
    expect((await send('PUT', `${path}/pois/${linkedPoi}`, organizer)).status).toBe(204);
  }
  const body = draftBody([positions[0], positions[2]], ['foot']);
  const routeUrl = routePath(draft);
  const route = await json<Route>(await send('PUT', routeUrl, organizer, {
    ...body,
    points: [{ ...body.points[0], ...(linkedPoi ? { poi_id: linkedPoi } : {}), schedule: schedule(at) }, body.points[1]],
  }), 200);
  const publication = await publish(draft, route, organizer);
  return {
    draft,
    path,
    routeUrl,
    route,
    publication,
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

function emailPreference(application_requests: boolean, organizer: Actor = owner) {
  return send('PUT', emailPreferencesPath, organizer, { application_requests })
    .then(response => json(response, 200));
}

function intake() {
  return server.app.get(ApplicationNotificationIntake).run();
}

describe('Trip friend invitation notifications', () => {
  const scope = '?include_friend_invitations=true';

  async function befriend(organizer: Actor, recipient: Actor) {
    await json(await send('PUT', `/me/friend-requests/with/${recipient.id}`, organizer), 200);
    const incoming = await json<{ items: { request_id: string }[] }>(await send('GET', '/me/friends?kind=incoming', recipient), 200);
    expect(incoming.items).toHaveLength(1);
    expect((await send('POST', `/me/friend-requests/${incoming.items[0]!.request_id}/accept`, recipient)).status).toBe(204);
  }

  async function invite(path: string, organizer: Actor, recipient: Actor) {
    const candidates = await json<{ items: { user: { id: string }; candidate_version: string }[] }>(
      await send('GET', path + '/friend-invitation-candidates', organizer), 200,
    );
    const candidate = candidates.items.find(item => item.user.id === recipient.id);
    expect(candidate).toBeDefined();
    const result = await json<{ invitation_id: string }>(await send('POST', path + '/friend-invitations', organizer, {
      recipient_user_id: recipient.id,
      candidate_version: candidate!.candidate_version,
    }), 200);
    return result.invitation_id;
  }

  function readPath(notificationId: string, invitationId: string) {
    return `${notificationsPath}/${notificationId}/read${scope}&expected_invitation_id=${invitationId}`;
  }

  it('accepts the addressed invitation scope when the inbox is empty', async () => {
    const recipient = await actor();
    expect(await list(recipient, '?include_friend_invitations=true')).toEqual({
      viewer_id: recipient.id,
      items: [],
      unread_count: 0,
      next_cursor: null,
    });
    await json(await send('GET', notificationsPath + '?include_friend_invitations=1', recipient), 400);
    await json(await send('PATCH', notificationsPath + '/read' + scope + '&include_friend_invitations=false', recipient, {}), 400);
    await json(await send('PATCH', notificationsPath + '/read' + scope + '&expected_invitation_id=' + randomUUID(), recipient, {}), 400);
    await json(await send('PATCH', readPath(randomUUID(), 'invalid'), recipient, {}), 400);
  });

  it('commits before acknowledging delivery and preserves the first read across duplicate facts', async () => {
    const organizer = await actor();
    const recipient = await actor();
    await befriend(organizer, recipient);
    const trip = await prepare(meetingIn(72), 'Поездка с адресным приглашением', 'request', undefined, organizer);
    const invitationId = await invite(trip.path, organizer, recipient);
    const travel = server.app.get(TripFriendInvitations);
    const applications = server.app.get(TripApplications);
    const facts = await travel.pendingFacts();
    expect(facts).toMatchObject([{
      event_id: expect.any(String),
      event_type: 'trip.friend_invitation.created',
      event_version: 1,
      invitation_id: invitationId,
      trip_id: trip.draft.trip_id,
      organizer_user_id: organizer.id,
      recipient_user_id: recipient.id,
    }]);
    expect(await applications.applicationFacts()).toEqual([]);
    expect(await list(recipient, scope)).toMatchObject({ items: [], unread_count: 0 });

    const acknowledge = vi.spyOn(travel, 'acknowledgeFacts').mockRejectedValueOnce(new Error('Invitation acknowledgement unavailable'));
    let firstRead: string | null;
    let notificationId: string;
    try {
      await expect(intake()).rejects.toThrow('Invitation acknowledgement unavailable');
      expect(acknowledge).toHaveBeenCalledWith([facts[0]!.event_id]);
      expect(await travel.pendingFacts()).toEqual(facts);
      const identity = server.app.get(IdentityService);
      const publicProfile = (await identity.publicOrganizers([organizer.id])).get(organizer.id)!;
      const received = await send('GET', notificationsPath + scope, recipient);
      expect(received.headers.get('cache-control')).toBe('private, no-store');
      expect(received.headers.get('vary')).toBe('Cookie');
      const page = await json<Page>(received, 200);
      expect(page).toEqual({ viewer_id: recipient.id, unread_count: 1, next_cursor: null, items: [{
        id: expect.any(String),
        kind: 'trip_friend_invitation',
        invitation_id: invitationId,
        trip_id: trip.draft.trip_id,
        trip_title: 'Поездка с адресным приглашением',
        organizer_name: publicProfile.display_name,
        created_at: facts[0]!.occurred_at,
        read_at: null,
      }] });
      notificationId = page.items[0]!.id;
      const missingProfile = vi.spyOn(identity, 'publicOrganizers').mockResolvedValue(new Map());
      try {
        expect(await list(recipient, scope)).toMatchObject({ items: [{ organizer_name: null }], unread_count: 1 });
      }
      finally {
        missingProfile.mockRestore();
      }

      expect(await list(organizer, scope)).toMatchObject({ items: [], unread_count: 0 });
      expect(await list(recipient)).toMatchObject({ items: [], unread_count: 0 });
      expect(await list(recipient, '?include_friend_invitations=false')).toMatchObject({ items: [], unread_count: 0 });
      await json(await send('PATCH', readPath(notificationId, invitationId), organizer, {}), 404);
      await json(await send('PATCH', readPath(notificationId, randomUUID()), recipient, {}), 404);
      await json(await send('PATCH', `${notificationsPath}/${notificationId}/read${scope}`, recipient, {}), 404);
      await json(await send('PATCH', `${notificationsPath}/${notificationId}/read`, recipient, {}), 404);
      await json(await send('GET', `/trip-friend-invitations/${invitationId}`, recipient), 200);
      expect(await list(recipient, scope + '&unread_only=true')).toEqual(page);
      expect(await applications.applicationFacts()).toEqual([]);

      expect((await send('PATCH', readPath(notificationId, invitationId), recipient, {})).status).toBe(204);
      firstRead = (await list(recipient, scope)).items[0]!.read_at;
      expect(firstRead).toEqual(expect.any(String));
      expect(await list(recipient, scope + '&unread_only=true')).toMatchObject({ items: [], unread_count: 0 });
    }
    finally {
      acknowledge.mockRestore();
    }

    const pending = travel.pendingFacts.bind(travel);
    let releaseReaders!: () => void;
    const bothReaders = new Promise<void>((release) => {
      releaseReaders = release;
    });
    let readers = 0;
    const reads = vi.spyOn(travel, 'pendingFacts').mockImplementation(async (limit) => {
      const batch = await pending(limit);
      if (++readers === 2) {
        releaseReaders();
      }
      await bothReaders;
      expect(batch).toEqual(facts);
      return batch;
    });
    try {
      await Promise.all([intake(), intake()]);
    }
    finally {
      reads.mockRestore();
    }
    expect(await travel.pendingFacts()).toEqual([]);
    const replay = vi.spyOn(travel, 'pendingFacts').mockResolvedValueOnce(facts);
    try {
      await intake();
    }
    finally {
      replay.mockRestore();
    }
    expect((await send('PATCH', readPath(notificationId, invitationId), recipient, {})).status).toBe(204);
    expect(await list(recipient, scope)).toMatchObject({ unread_count: 0, items: [{ id: notificationId, read_at: firstRead }] });
    expect(await travel.pendingFacts()).toEqual([]);
  }, 24_000);

  it('creates a separate application fact only when the recipient explicitly applies', async () => {
    const organizer = await actor();
    const recipient = await actor();
    await befriend(organizer, recipient);
    const trip = await prepare(meetingIn(72), 'Поездка с заявкой по приглашению', 'request', undefined, organizer);
    const invitationId = await invite(trip.path, organizer, recipient);
    await intake();
    const travel = server.app.get(TripFriendInvitations);
    const applications = server.app.get(TripApplications);
    const [notice] = (await list(recipient, scope)).items;
    expect(notice).toMatchObject({ invitation_id: invitationId, read_at: null });
    expect((await send('PATCH', readPath(notice!.id, invitationId), recipient, {})).status).toBe(204);
    expect(await applications.applicationFacts()).toEqual([]);

    const reply = `/trip-friend-invitations/${invitationId}/response`;
    const replyKey = { key: randomUUID() };
    const apply = () => send('POST', reply, recipient, { action: 'apply' }, replyKey).then(response => json(response, 200));
    const applied = await apply();
    expect(applied).toMatchObject({ result_status: 'pending' });
    expect(await apply()).toEqual(applied);
    expect(await applications.applicationFacts()).toMatchObject([{
      application_id: expect.any(String),
      trip_id: trip.draft.trip_id,
      recipient_user_id: organizer.id,
    }]);
    expect(await travel.pendingFacts()).toEqual([]);
    await intake();
    expect(await inbox(organizer)).toMatchObject({ items: [{ kind: 'trip_application_created', trip_id: trip.draft.trip_id }], unread_count: 1 });
    expect(await list(recipient, scope)).toMatchObject({ unread_count: 0, items: [{ id: notice!.id, read_at: expect.any(String) }] });
  }, 24_000);

  it('excludes a late revoked invitation before paginating, counting and marking all kinds', async () => {
    const recipient = await actor();
    const organizer = await actor();
    await befriend(organizer, recipient);
    const visible = await prepare(meetingIn(72), 'Доступное приглашение', 'open', undefined, organizer);
    const visibleId = await invite(visible.path, organizer, recipient);
    const hidden = await prepare(meetingIn(72), 'Отозванное приглашение', 'open', undefined, organizer);
    const hiddenId = await invite(hidden.path, organizer, recipient);
    expect((await send('DELETE', `${hidden.path}/friend-invitations/${hiddenId}`, organizer)).status).toBe(204);
    const at = meetingIn(30);
    const reminder = await prepare(at, 'Напоминание среди приглашений', 'open', undefined, organizer);
    await join(reminder.path, recipient);
    await tick(at, 24);
    await intake();

    const legacy = await list(recipient, '?limit=1&unread_only=true');
    expect(legacy).toMatchObject({ items: [{ kind: 'trip_meeting_reminder', trip_id: reminder.draft.trip_id }], unread_count: 1, next_cursor: null });
    const top = await list(recipient, scope + '&limit=1&unread_only=true');
    expect(top.items).toEqual(legacy.items);
    expect(top.unread_count).toBe(2);
    expect(top.next_cursor).toEqual(expect.any(String));
    const next = await list(recipient, scope + `&limit=1&unread_only=true&cursor=${top.next_cursor}`);
    expect(next).toMatchObject({
      items: [{ kind: 'trip_friend_invitation', invitation_id: visibleId }],
      unread_count: 2,
      next_cursor: null,
    });
    expect(next.items).toHaveLength(1);
    const database = server.app.get(NotificationDatabase);
    const getHidden = () => database.transaction(async client => (await client.query<{ id: string; read_at: Date | null }>(
      'SELECT id, read_at FROM notification.notifications WHERE recipient_user_id = $1 AND invitation_id = $2', [recipient.id, hiddenId],
    )).rows);
    const [closed] = await getHidden();
    expect(closed).toMatchObject({ id: expect.any(String), read_at: null });
    await json(await send('PATCH', readPath(closed!.id, hiddenId), recipient, {}), 404);
    expect((await send('PATCH', notificationsPath + '/read', recipient, {})).status).toBe(204);
    expect(await list(recipient, scope + '&unread_only=true')).toMatchObject({
      items: [{ kind: 'trip_friend_invitation', invitation_id: visibleId }],
      unread_count: 1,
    });
    expect((await send('PATCH', notificationsPath + '/read' + scope, recipient, {})).status).toBe(204);
    expect(await list(recipient, scope + '&unread_only=true')).toMatchObject({ items: [], unread_count: 0 });
    expect(await getHidden()).toEqual([closed]);
  }, 24_000);

  it('rechecks the exact friendship period before returning an enriched invitation', async () => {
    const organizer = await actor();
    const recipient = await actor();
    await befriend(organizer, recipient);
    const trip = await prepare(meetingIn(72), 'Приглашение из прежнего периода дружбы', 'open', undefined, organizer);
    const invitationId = await invite(trip.path, organizer, recipient);
    await intake();
    const [notice] = (await list(recipient, scope)).items;
    expect(notice).toMatchObject({ invitation_id: invitationId });
    const social = server.app.get(SocialFriendships);
    const previous = await social.activeFriendshipId(organizer.id, recipient.id);
    expect(previous).toEqual(expect.any(String));
    const identity = server.app.get(IdentityService);
    const profiles = identity.publicOrganizers.bind(identity);
    const endOnEnrichment = vi.spyOn(identity, 'publicOrganizers').mockImplementationOnce(async (ids) => {
      const result = await profiles(ids);
      await social.endFriendship(organizer.id, previous!);
      return result;
    });
    try {
      expect(await list(recipient, scope)).toMatchObject({ items: [], unread_count: 0, next_cursor: null });
    }
    finally {
      endOnEnrichment.mockRestore();
    }
    await befriend(organizer, recipient);
    expect(await social.activeFriendshipId(organizer.id, recipient.id)).not.toBe(previous);
    expect(await list(recipient, scope)).toMatchObject({ items: [], unread_count: 0 });
    await json(await send('PATCH', readPath(notice!.id, invitationId), recipient, {}), 404);
    const replacementId = await invite(trip.path, organizer, recipient);
    expect(replacementId).not.toBe(invitationId);
    await intake();
    const replacement = await list(recipient, scope);
    expect(replacement.unread_count).toBe(1);
    expect(replacement.items).toMatchObject([{ invitation_id: replacementId, read_at: null }]);
  }, 24_000);

  it('hides an invitation when its current route loses public Geo access', async () => {
    const organizer = await actor();
    const recipient = await actor();
    await befriend(organizer, recipient);
    const poi = await createPoi(organizer, 'global');
    const revision = await approve(poi);
    const trip = await prepare(meetingIn(72), 'Приглашение к открытой точке', 'open', poi.poi_id, organizer);
    const invitationId = await invite(trip.path, organizer, recipient);
    await intake();
    const [notice] = (await list(recipient, scope)).items;
    expect(notice).toMatchObject({ invitation_id: invitationId, read_at: null });
    await json(await send('PATCH', `/pois/${poi.poi_id}/visibility`, organizer, {
      poi_revision_id: revision.poi_revision_id,
      visibility: 'private',
    }), 200);
    await json(await send('GET', `/trip-friend-invitations/${invitationId}`, recipient), 404);
    expect(await list(recipient, scope)).toMatchObject({ items: [], unread_count: 0, next_cursor: null });
    await json(await send('PATCH', readPath(notice!.id, invitationId), recipient, {}), 404);
  }, 24_000);
});

describe('Trip participant removal notifications', () => {
  it('creates one private notification per removed participation and preserves it after a new enrollment', async () => {
    const at = meetingIn(72);
    const trip = await prepare(at, 'Поездка с отменой участия', 'request');
    const receiver = await actor();
    const other = await actor();
    const removals = '?include_removals=true';
    const confirmations = '?include_confirmations=true';
    await emailPreference(true, receiver);
    const device = pushDevice();
    expect((await send('PUT', device.path, receiver, device.subscription)).status).toBe(204);
    await join(trip.path, receiver, 'pending');
    const [application] = (await roster(trip.path)).items;
    expect((await send('PUT', trip.path + '/roster/' + application!.id, owner, { action: 'accept' })).status).toBe(204);
    await intake();
    await tick(at, 24);
    const previous = await list(receiver, confirmations);
    expect(previous.items.map(item => item.kind)).toEqual(['trip_meeting_reminder', 'trip_participant_confirmed']);
    const [participant] = (await roster(trip.path)).items;
    const decisionPath = trip.path + '/roster/' + participant!.id;
    await json(await send('PUT', decisionPath, other, { action: 'remove' }), 404);
    const decisions = await Promise.all([1, 2].map(() => send('PUT', decisionPath, owner, { action: 'remove' })));
    expect(decisions.map(response => response.status)).toEqual([204, 204]);
    const travel = server.app.get(TripApplications);
    const facts = await travel.participantRemovalFacts();
    expect(facts).toMatchObject([{ participant_entry_id: participant!.id, recipient_user_id: receiver.id, trip_id: trip.draft.trip_id }]);
    const acknowledge = vi.spyOn(travel, 'acknowledgeParticipantRemovalFacts').mockRejectedValueOnce(new Error('Removal acknowledgement unavailable'));
    try {
      await expect(intake()).rejects.toThrow('Removal acknowledgement unavailable');
      expect(await list(receiver, removals)).toMatchObject({ unread_count: 1 });
      expect(await travel.participantRemovalFacts()).toEqual(facts);
    }
    finally {
      acknowledge.mockRestore();
    }
    await Promise.all([intake(), intake()]);
    expect(await travel.participantRemovalFacts()).toEqual([]);
    const page = await list(receiver, removals);
    expect(page).toEqual({ viewer_id: receiver.id, unread_count: 1, next_cursor: null, items: [{
      id: expect.any(String),
      kind: 'trip_participant_removed',
      trip_id: trip.draft.trip_id,
      trip_title: 'Поездка с отменой участия',
      created_at: expect.any(String),
      read_at: null,
    }] });
    expect(await list(other, removals)).toMatchObject({ items: [], unread_count: 0 });
    expect(await list(owner, removals)).toMatchObject({ items: [], unread_count: 0 });
    expect(await list(receiver, '?include_applications=true&include_confirmations=true&include_declines=true'))
      .toMatchObject({ items: [], unread_count: 0 });
    const database = server.app.get(NotificationDatabase);
    expect((await database.transaction(client => client.query(
      `SELECT EXISTS (SELECT FROM notification.application_email_deliveries WHERE recipient_user_id = $1) AS email,
         EXISTS (SELECT FROM notification.push_deliveries WHERE notification_id = $2) AS push,
         (SELECT count(*)::int FROM notification.notifications WHERE recipient_user_id = $1
           AND participant_entry_id = $3 AND kind IN ('trip_participant_confirmed', 'trip_participant_removed')) AS decisions`,
      [receiver.id, page.items[0]!.id, participant!.id],
    ))).rows).toEqual([{ email: false, push: false, decisions: 2 }]);
    expect((await send('DELETE', device.path, receiver)).status).toBe(204);
    const readPath = `${notificationsPath}/${page.items[0]!.id}/read`;
    await json(await send('PATCH', readPath + removals, other, {}), 404);
    await json(await send('PATCH', readPath + '?include_removals=false', receiver, {}), 404);
    expect((await send('PATCH', readPath + removals, receiver, {})).status).toBe(204);
    const first = (await list(receiver, removals)).items[0]!;
    expect(first.read_at).toBeTruthy();

    await join(trip.path, receiver, 'pending');
    expect((await list(receiver, removals)).items).toEqual([first]);
    const [newApplication] = (await roster(trip.path)).items;
    expect((await send('PUT', trip.path + '/roster/' + newApplication!.id, owner, { action: 'accept' })).status).toBe(204);
    await intake();
    const [newParticipant] = (await roster(trip.path)).items;
    expect(newParticipant?.id).not.toBe(participant!.id);
    expect((await list(receiver, removals)).items).toEqual([first]);
    expect((await list(receiver, confirmations)).items).toMatchObject([{ kind: 'trip_participant_confirmed' }]);
    for (const item of previous.items) {
      await json(await send('PATCH', `${notificationsPath}/${item.id}/read${confirmations}`, receiver, {}), 404);
    }
    expect((await send('PATCH', readPath + removals, receiver, {})).status).toBe(204);
    expect((await list(receiver, removals)).items).toEqual([first]);

    expect((await send('PUT', trip.path + '/roster/' + newParticipant!.id, owner, { action: 'remove' })).status).toBe(204);
    await intake();
    expect(await list(receiver, removals)).toMatchObject({
      items: [{ kind: 'trip_participant_removed', read_at: null }, first],
      unread_count: 1,
    });
    const transaction = database.transaction.bind(database);
    const unpublishAfterPage = vi.spyOn(database, 'transaction')
      .mockImplementationOnce(transaction)
      .mockImplementationOnce(async (execute) => {
        const result = await transaction(execute);
        const current = await json<Trip>(await send('GET', trip.path + '/draft', owner), 200);
        await json(await send('POST', trip.path + '/unpublish', owner, {
          trip_revision_id: current.trip_revision_id,
          publication_id: trip.publication.publication_id,
        }), 200);
        return result;
      });
    try {
      expect(await list(receiver, removals)).toMatchObject({ items: [], unread_count: 0 });
    }
    finally {
      unpublishAfterPage.mockRestore();
    }
    await json(await send('PATCH', readPath + removals, receiver, {}), 404);
  }, 24_000);
});

describe('Trip application decline notifications', () => {
  it('creates one private decline for each declined application and preserves history across reapplication', async () => {
    const request = await prepare(meetingIn(72), 'Поездка с отклонённой заявкой', 'request');
    const requester = await actor();
    const other = await actor();
    const declines = '?include_declines=true';
    await emailPreference(true, requester);
    const device = pushDevice();
    expect((await send('PUT', device.path, requester, device.subscription)).status).toBe(204);
    await join(request.path, requester, 'pending');
    const [application] = (await roster(request.path)).items;
    const decisionPath = request.path + '/roster/' + application!.id;
    await json(await send('PUT', decisionPath, other, { action: 'decline' }), 404);
    const decisions = await Promise.all([1, 2].map(() => send('PUT', decisionPath, owner, { action: 'decline' })));
    expect(decisions.map(response => response.status)).toEqual([204, 204]);
    const travel = server.app.get(TripApplications);
    const facts = await travel.applicationDeclineFacts();
    expect(facts).toMatchObject([{ application_id: application!.id, recipient_user_id: requester.id, trip_id: request.draft.trip_id }]);
    const acknowledge = vi.spyOn(travel, 'acknowledgeApplicationDeclineFacts').mockRejectedValueOnce(new Error('Decline acknowledgement unavailable'));
    try {
      await expect(intake()).rejects.toThrow('Decline acknowledgement unavailable');
      expect(await list(requester, declines)).toMatchObject({ unread_count: 1 });
      expect(await travel.applicationDeclineFacts()).toEqual(facts);
    }
    finally {
      acknowledge.mockRestore();
    }
    await Promise.all([intake(), intake()]);
    expect(await travel.applicationDeclineFacts()).toEqual([]);
    const page = await list(requester, declines);
    expect(page).toEqual({ viewer_id: requester.id, unread_count: 1, next_cursor: null, items: [{
      id: expect.any(String),
      kind: 'trip_application_declined',
      trip_id: request.draft.trip_id,
      trip_title: 'Поездка с отклонённой заявкой',
      created_at: expect.any(String),
      read_at: null,
    }] });
    expect(await list(other, declines)).toMatchObject({ items: [], unread_count: 0 });
    expect(await list(owner, declines)).toMatchObject({ items: [], unread_count: 0 });
    expect(await list(requester, '?include_applications=true&include_confirmations=true')).toMatchObject({ items: [], unread_count: 0 });
    const readPath = `${notificationsPath}/${page.items[0]!.id}/read`;
    await json(await send('PATCH', readPath + declines, other, {}), 404);
    await json(await send('PATCH', readPath, requester, {}), 404);
    expect((await send('PATCH', readPath + declines, requester, {})).status).toBe(204);
    const first = (await list(requester, declines)).items[0]!;
    expect(first.read_at).toBeTruthy();

    await join(request.path, requester, 'pending');
    const [next] = (await roster(request.path)).items;
    expect(next?.id).not.toBe(application!.id);
    expect((await list(requester, declines)).items).toEqual([first]);
    expect((await send('PATCH', readPath + declines, requester, {})).status).toBe(204);
    expect((await send('PUT', request.path + '/roster/' + next!.id, owner, { action: 'decline' })).status).toBe(204);
    await intake();
    const updated = await list(requester, declines);
    expect(updated.unread_count).toBe(1);
    expect(updated.items).toMatchObject([{ kind: 'trip_application_declined', read_at: null }, first]);
    expect(updated.items[0]!.id).not.toBe(first.id);

    const database = server.app.get(NotificationDatabase);
    expect((await database.transaction(client => client.query(
      `SELECT EXISTS (SELECT FROM notification.application_email_deliveries WHERE recipient_user_id = $1) AS email,
         EXISTS (SELECT FROM notification.push_deliveries WHERE notification_id = ANY ($2::uuid[])) AS push`,
      [requester.id, updated.items.map(item => item.id)],
    ))).rows).toEqual([{ email: false, push: false }]);
    const transaction = database.transaction.bind(database);
    const revokeAfterPage = vi.spyOn(database, 'transaction')
      .mockImplementationOnce(transaction)
      .mockImplementationOnce(async (execute) => {
        const result = await transaction(execute);
        const current = await json<Trip>(await send('GET', request.path + '/draft', owner), 200);
        await json(await send('PATCH', request.path, owner, {
          trip_revision_id: current.trip_revision_id,
          visibility: 'private',
        }), 200);
        return result;
      });
    try {
      expect(await list(requester, declines)).toMatchObject({ items: [], unread_count: 0 });
    }
    finally {
      revokeAfterPage.mockRestore();
    }
    await json(await send('GET', '/catalog/trips/' + request.draft.trip_id, requester), 404);
    await json(await send('PATCH', readPath + declines, requester, {}), 404);
  }, 24_000);
});

describe('Trip participation confirmation notifications', () => {
  it('creates one private confirmation per organizer acceptance from catalog and invitation', async () => {
    const request = await prepare(meetingIn(72), 'Подтверждённое участие', 'request');
    const requester = await actor();
    const invitee = await actor();
    const { invitation_id } = await json<{ invitation_id: string }>(await send('POST', request.path + '/invitation', owner, {}), 200);
    await join(request.path, requester, 'pending');
    await json(await send('POST', `/trip-invitations/${invitation_id}/participation`, invitee, { admission_mode: 'request' }), 200);
    const applications = (await roster(request.path)).items;
    for (const application of applications) {
      const responses = await Promise.all([1, 2].map(() => send('PUT', request.path + '/roster/' + application.id, owner, { action: 'accept' })));
      expect(responses.map(response => response.status)).toEqual([204, 204]);
    }
    const confirmations = '?include_confirmations=true';
    const travel = server.app.get(TripApplications);
    const facts = (await travel.participationConfirmationFacts()).filter(fact => fact.trip_id === request.draft.trip_id);
    expect(facts.map(fact => fact.recipient_user_id).sort()).toEqual([requester.id, invitee.id].sort());
    const acknowledge = vi.spyOn(travel, 'acknowledgeParticipationConfirmationFacts').mockRejectedValueOnce(new Error('Travel unavailable'));
    try {
      await expect(intake()).rejects.toThrow('Travel unavailable');
      expect(await list(requester, confirmations)).toMatchObject({ unread_count: 1 });
      expect(await travel.participationConfirmationFacts()).toEqual(facts);
    }
    finally {
      acknowledge.mockRestore();
    }
    await Promise.all([intake(), intake()]);
    expect(await travel.participationConfirmationFacts()).toEqual([]);

    const page = await list(requester, confirmations);
    expect(page).toEqual({ viewer_id: requester.id, unread_count: 1, next_cursor: null, items: [{
      id: expect.any(String),
      kind: 'trip_participant_confirmed',
      trip_id: request.draft.trip_id,
      trip_title: 'Подтверждённое участие',
      created_at: expect.any(String),
      read_at: null,
    }] });
    expect(await list(invitee, confirmations)).toMatchObject({
      unread_count: 1,
      items: [{ kind: 'trip_participant_confirmed', trip_id: request.draft.trip_id }],
    });
    expect(await inbox(requester)).toMatchObject({ items: [], unread_count: 0 });
    const readPath = `${notificationsPath}/${page.items[0]!.id}/read`;
    await json(await send('PATCH', readPath + confirmations, invitee, {}), 404);
    await json(await send('PATCH', readPath + '?include_confirmations=false', requester, {}), 404);
    expect((await send('PATCH', readPath + confirmations, requester, {})).status).toBe(204);
    const readAt = (await list(requester, confirmations)).items[0]!.read_at;
    expect(readAt).toBeTruthy();
    expect((await send('PATCH', readPath + confirmations, requester, {})).status).toBe(204);
    expect((await list(requester, confirmations)).items[0]!.read_at).toBe(readAt);

    const joined = (await roster(request.path)).items.find(item => item.user_id === requester.id)!;
    expect((await send('PUT', request.path + '/roster/' + joined.id, owner, { action: 'remove' })).status).toBe(204);
    await json(await send('PATCH', readPath + confirmations, requester, {}), 404);
    expect(await list(requester, confirmations)).toMatchObject({ items: [], unread_count: 0 });
    const current = await json<Trip>(await send('GET', request.path + '/draft', owner), 200);
    await json(await send('POST', request.path + '/unpublish', owner, {
      trip_revision_id: current.trip_revision_id,
      publication_id: request.publication.publication_id,
    }), 200);
    expect(await list(invitee, confirmations)).toMatchObject({ items: [], unread_count: 0 });
  }, 24_000);

  it('paginates five kinds with independent filters and keeps legacy read-all scoped to reminders', async () => {
    const receiver = await actor();
    const outgoing = await prepare(meetingIn(72), 'Заявка туриста', 'request', undefined, receiver);
    const incoming = await prepare(meetingIn(72), 'Принятая заявка', 'request');
    const denial = await prepare(meetingIn(72), 'Отклонённая заявка', 'request');
    const removal = await prepare(meetingIn(72), 'Отменённое участие');
    const reminderAt = meetingIn(30);
    const reminder = await prepare(reminderAt, 'Напоминание о сборе');
    const declined = await actor();
    await join(outgoing.path, visitor, 'pending');
    await join(incoming.path, receiver, 'pending');
    await join(incoming.path, declined, 'pending');
    await join(reminder.path, receiver);
    await join(removal.path, receiver);
    for (const application of (await roster(incoming.path)).items) {
      const action = application.user_id === receiver.id ? 'accept' : 'decline';
      expect((await send('PUT', incoming.path + '/roster/' + application.id, owner, { action })).status).toBe(204);
    }
    await join(denial.path, receiver, 'pending');
    const [denied] = (await roster(denial.path)).items;
    expect((await send('PUT', denial.path + '/roster/' + denied!.id, owner, { action: 'decline' })).status).toBe(204);
    const [removed] = (await roster(removal.path)).items;
    expect((await send('PUT', removal.path + '/roster/' + removed!.id, owner, { action: 'remove' })).status).toBe(204);
    const travel = server.app.get(TripApplications);
    const applicationFacts = vi.spyOn(travel, 'applicationFacts').mockRejectedValueOnce(new Error('Application facts unavailable'));
    try {
      await expect(intake()).rejects.toThrow('Application facts unavailable');
      expect(await list(receiver, '?include_confirmations=true')).toMatchObject({ unread_count: 1 });
      expect(await list(receiver, '?include_declines=true')).toMatchObject({ unread_count: 1 });
      expect(await list(receiver, '?include_removals=true')).toMatchObject({ unread_count: 1 });
    }
    finally {
      applicationFacts.mockRestore();
    }
    await intake();
    await tick(reminderAt, 24);

    await json(await send('GET', notificationsPath + '?include_confirmations=1', receiver), 400);
    await json(await send('PATCH', notificationsPath + '/read?include_confirmations=true&include_confirmations=false', receiver, {}), 400);
    await json(await send('GET', notificationsPath + '?include_declines=1', receiver), 400);
    await json(await send('PATCH', notificationsPath + '/read?include_declines=true&include_declines=false', receiver, {}), 400);
    await json(await send('GET', notificationsPath + '?include_removals=1', receiver), 400);
    await json(await send('PATCH', notificationsPath + '/read?include_removals=true&include_removals=false', receiver, {}), 400);
    expect((await list(receiver, '?include_confirmations=true')).items.map(item => item.kind))
      .toEqual(['trip_meeting_reminder', 'trip_participant_confirmed']);
    expect((await inbox(receiver)).items.map(item => item.kind))
      .toEqual(['trip_meeting_reminder', 'trip_application_created']);
    expect((await list(receiver, '?include_declines=true')).items.map(item => item.kind))
      .toEqual(['trip_meeting_reminder', 'trip_application_declined']);
    expect((await list(receiver, '?include_removals=true')).items.map(item => item.kind))
      .toEqual(['trip_meeting_reminder', 'trip_participant_removed']);
    expect(await list(declined, '?include_confirmations=true')).toMatchObject({ items: [], unread_count: 0 });

    const previousKinds = '?include_applications=true&include_confirmations=true&include_declines=true';
    const all = previousKinds + '&include_removals=true';
    const paged = [];
    let query = all + '&limit=1';
    for (let pageNumber = 1; pageNumber <= 5; pageNumber++) {
      const page = await list(receiver, query);
      expect(page.unread_count).toBe(5);
      expect(page.items).toHaveLength(1);
      paged.push(page.items[0]!.kind);
      if (pageNumber < 5) {
        expect(page.next_cursor).toBeTruthy();
        query = all + `&limit=1&cursor=${page.next_cursor}`;
      }
      else {
        expect(page.next_cursor).toBeNull();
      }
    }
    expect(paged).toEqual(['trip_meeting_reminder', 'trip_participant_removed', 'trip_application_declined',
      'trip_participant_confirmed', 'trip_application_created']);
    expect((await send('PATCH', notificationsPath + '/read', receiver, {})).status).toBe(204);
    expect(await list(receiver, '?unread_only=true')).toMatchObject({ items: [], unread_count: 0 });
    expect(await list(receiver, all + '&unread_only=true')).toMatchObject({ unread_count: 4 });
    expect((await send('PATCH', notificationsPath + '/read?include_declines=true', receiver, {})).status).toBe(204);
    expect((await send('PATCH', notificationsPath + '/read?include_confirmations=true', receiver, {})).status).toBe(204);
    expect(await list(receiver, all + '&unread_only=true')).toMatchObject({
      items: [{ kind: 'trip_participant_removed' }, { kind: 'trip_application_created' }],
      unread_count: 2,
    });
    expect((await send('PATCH', notificationsPath + '/read' + previousKinds, receiver, {})).status).toBe(204);
    expect(await list(receiver, all + '&unread_only=true')).toMatchObject({ items: [{ kind: 'trip_participant_removed' }], unread_count: 1 });
    expect((await send('PATCH', notificationsPath + '/read' + all, receiver, {})).status).toBe(204);
    expect(await list(receiver, all + '&unread_only=true')).toMatchObject({ items: [], unread_count: 0 });
  }, 24_000);
});

describe('Trip application notifications', () => {
  it('creates one private center entry for a new application despite replay through catalog and invitation', async () => {
    const request = await prepare(meetingIn(72), 'Поход с заявками', 'request');
    const open = await prepare(meetingIn(72), 'Поход со свободным входом');
    const requester = await actor();
    const { invitation_id } = await json<{ invitation_id: string }>(await send('POST', request.path + '/invitation', owner, {}), 200);
    const invitePath = `/trip-invitations/${invitation_id}/participation`;
    await emailPreference(false);
    await Promise.all([
      join(request.path, requester, 'pending'),
      send('POST', invitePath, requester, { admission_mode: 'request' }).then(response => json(response, 200)),
    ]);
    await join(open.path, requester);
    await Promise.all([intake(), intake()]);
    await join(request.path, requester, 'pending');
    await intake();

    const identity = server.app.get(IdentityService);
    const applicant = (await identity.publicOrganizers([requester.id])).get(requester.id)!;
    const page = await inbox(owner, 'unread_only=true');
    expect(page).toEqual({
      viewer_id: owner.id,
      unread_count: 1,
      next_cursor: null,
      items: [{
        id: expect.any(String),
        kind: 'trip_application_created',
        trip_id: request.draft.trip_id,
        trip_title: 'Поход с заявками',
        applicant_name: applicant.display_name,
        created_at: expect.any(String),
        read_at: null,
      }],
    });
    const [notice] = page.items;
    const readPath = `${notificationsPath}/${notice!.id}/read?include_applications=true`;
    const hiddenProfile = vi.spyOn(identity, 'publicOrganizers').mockResolvedValueOnce(new Map());
    try {
      expect(await inbox(owner, 'unread_only=true')).toMatchObject({ items: [{ applicant_name: null }], unread_count: 1 });
    }
    finally {
      hiddenProfile.mockRestore();
    }
    expect((await inbox(requester)).items).toEqual([]);
    await json(await send('GET', request.path + '/roster', requester), 404);
    await json(await send('PATCH', readPath, requester, {}), 404);
    expect((await send('PATCH', readPath, owner, {})).status).toBe(204);
    const readAt = (await inbox(owner)).items[0]!.read_at;
    expect(readAt).toBeTruthy();
    expect((await send('PATCH', readPath, owner, {})).status).toBe(204);
    expect((await inbox(owner)).items[0]!.read_at).toBe(readAt);
    expect((await inbox(owner, 'unread_only=true')).unread_count).toBe(0);

    const { items } = await roster(request.path);
    expect((await send('PUT', request.path + '/roster/' + items[0]!.id, owner, { action: 'accept' })).status).toBe(204);
    expect((await inbox(owner)).items).toEqual([]);
    await json(await send('PATCH', readPath, owner, {}), 404);
  }, 20_000);

  it('rechecks the pending target after reading its row and unread count', async () => {
    const request = await prepare(meetingIn(72), 'Заявка на согласовании', 'request');
    await join(request.path, visitor, 'pending');
    await intake();
    const { items: [application] } = await roster(request.path);
    expect(await inbox(owner, 'unread_only=true')).toMatchObject({
      items: [{ kind: 'trip_application_created', trip_id: request.draft.trip_id }],
      unread_count: 1,
    });

    const database = server.app.get(NotificationDatabase);
    const transaction = database.transaction.bind(database);
    const decideAfterPage = vi.spyOn(database, 'transaction')
      .mockImplementationOnce(transaction)
      .mockImplementationOnce(async (execute) => {
        const result = await transaction(execute);
        expect((await send('PUT', request.path + '/roster/' + application!.id, owner, { action: 'decline' })).status).toBe(204);
        return result;
      });
    try {
      expect(await inbox(owner, 'unread_only=true')).toEqual({
        viewer_id: owner.id,
        items: [],
        next_cursor: null,
        unread_count: 0,
      });
    }
    finally {
      decideAfterPage.mockRestore();
    }
  }, 20_000);

  it('paginates both kinds together and marks all accessible entries while the owner can still decline unpublished applications', async () => {
    const request = await prepare(meetingIn(72), 'Заявки вне каталога', 'request');
    const at = meetingIn(30);
    const reminder = await prepare(at, 'Поездка другого организатора', 'open', undefined, await actor());
    await join(reminder.path, owner);
    await tick(at, 24);
    await Promise.all([join(request.path, visitor, 'pending'), actor().then(traveler => join(request.path, traveler, 'pending'))]);
    await intake();
    const current = await json<Trip>(await send('GET', request.path + '/draft', owner), 200);
    await json(await send('POST', request.path + '/unpublish', owner, {
      trip_revision_id: current.trip_revision_id,
      publication_id: request.publication.publication_id,
    }), 200);

    const legacy = await list(owner, '?limit=1&unread_only=true');
    expect(legacy.items).toMatchObject([{ kind: 'trip_meeting_reminder', trip_id: reminder.draft.trip_id }]);
    expect(legacy.unread_count).toBe(1);
    expect(legacy.next_cursor).toBeNull();
    expect(await list(owner, '?limit=1&unread_only=true&include_applications=false')).toEqual(legacy);
    await json(await send('GET', notificationsPath + '?include_applications=1', owner), 400);
    await json(await send('PATCH', notificationsPath + '/read?include_applications=true&include_applications=false', owner, {}), 400);

    const top = await inbox(owner, 'limit=1');
    expect(top.items).toMatchObject([{ kind: 'trip_meeting_reminder', trip_id: reminder.draft.trip_id }]);
    expect(top.unread_count).toBe(3);
    expect(top.next_cursor).toBeTruthy();
    const middle = await inbox(owner, `limit=1&cursor=${top.next_cursor}`);
    expect(middle.items).toMatchObject([{ kind: 'trip_application_created', trip_id: request.draft.trip_id }]);
    expect(middle.next_cursor).toBeTruthy();
    const last = await inbox(owner, `limit=1&cursor=${middle.next_cursor}`);
    expect(last.items).toMatchObject([{ kind: 'trip_application_created', trip_id: request.draft.trip_id }]);
    expect(last.items[0]?.id).not.toBe(middle.items[0]?.id);
    expect(last.next_cursor).toBeNull();
    const applicationRead = `${notificationsPath}/${last.items[0]!.id}/read`;
    await json(await send('PATCH', applicationRead, owner, {}), 404);
    await json(await send('PATCH', applicationRead + '?include_applications=false', owner, {}), 404);
    expect((await send('PATCH', notificationsPath + '/read', owner, {})).status).toBe(204);
    expect(await list(owner, '?unread_only=true')).toMatchObject({ items: [], unread_count: 0 });
    const applications = await inbox(owner, 'unread_only=true');
    expect(applications.unread_count).toBe(2);
    expect(applications.items.map(item => item.kind)).toEqual(['trip_application_created', 'trip_application_created']);
    expect((await send('PATCH', notificationsPath + '/read?include_applications=true', owner, {})).status).toBe(204);
    expect(await inbox(owner, 'unread_only=true')).toMatchObject({ items: [], unread_count: 0 });
    expect((await inbox(owner)).items.every(item => item.read_at)).toBe(true);
  }, 20_000);
});

describe('Trip application email preferences', () => {
  it('requires explicit account consent and protects changes with Origin and CSRF', async () => {
    const organizer = await actor();
    expect(await json(await send('GET', emailPreferencesPath), 401)).toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await json(await send('GET', emailPreferencesPath, organizer), 200)).toEqual({ available: true, application_requests: false });
    const options = { application_requests: true };
    expect(await json(await send('PUT', emailPreferencesPath, organizer, options, { csrf: 'invalid' }), 403)).toMatchObject({ code: 'CSRF_REJECTED' });
    expect(await json(await send('PUT', emailPreferencesPath, organizer, options, { origin: 'https://other.example.test' }), 403)).toMatchObject({ code: 'CSRF_REJECTED' });
    expect(await json(await send('PUT', emailPreferencesPath, organizer, { application_requests: 'true' }), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await json(await send('PUT', emailPreferencesPath, organizer, {}), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await json(await send('PUT', emailPreferencesPath, organizer, { ...options, user_id: visitor.id }), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await emailPreference(true, organizer)).toEqual({ available: true, application_requests: true });
    expect(await emailPreference(true, organizer)).toEqual({ available: true, application_requests: true });
    expect(await json(await send('GET', emailPreferencesPath, visitor), 200)).toEqual({ available: true, application_requests: false });
    expect(await emailPreference(false, organizer)).toEqual({ available: true, application_requests: false });
  }, 20_000);

  it('lets an authenticated account without a verified address only turn email off', async () => {
    const organizer = await actor();
    expect(await emailPreference(true, organizer)).toEqual({ available: true, application_requests: true });
    const address = vi.spyOn(server.app.get(IdentityService), 'applicationEmailAddress').mockResolvedValue(null);
    try {
      expect(await json(await send('GET', emailPreferencesPath, organizer), 200)).toEqual({ available: false, application_requests: true });
      expect(await json(await send('PUT', emailPreferencesPath, organizer, { application_requests: true }), 503)).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
      expect(await emailPreference(false, organizer)).toEqual({ available: false, application_requests: false });
    }
    finally {
      address.mockRestore();
    }
  }, 20_000);
});

describe('Trip application email delivery', () => {
  const deliver = async (delay = 10) => {
    await intake();
    await server.app.get(ApplicationEmails).run(new Date(Date.now() + delay));
  };
  beforeEach(async () => {
    emailSender.mockReset().mockResolvedValue('accepted');
    await emailPreference(false);
  });

  it('submits one opted-in application email to Mailo Post despite command replay', async () => {
    const origin = 'https://tropio.example.test';
    const apiToken = 'test-mailopost-token';
    const from = 'no-reply@tropio.example.test';
    const endpoint = 'https://api.mailopost.ru/v1/email/messages';
    const submit = vi.fn<typeof fetch>(async () => Response.json({ id: 17, status: 'queued' }));
    const originalFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      return url === endpoint ? submit(input, init) : originalFetch(input, init);
    });
    try {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('TROPIO_MAILOPOST_API_TOKEN', apiToken);
      vi.stubEnv('TROPIO_MAILOPOST_FROM_EMAIL', from);
      let sender: ApplicationEmailSender | undefined;
      try {
        sender = configuredApplicationEmailSender(origin);
      }
      finally {
        vi.unstubAllEnvs();
      }
      expect(sender).toBeDefined();
      emailSender.mockImplementation(sender!);

      const title = 'Заявка на поход по Можжевеловой тропе';
      const request = await prepare(meetingIn(72), title, 'request');
      await join(request.path, visitor, 'pending');
      await emailPreference(true);
      const applicant = await actor();
      await join(request.path, applicant, 'pending');
      await join(request.path, applicant, 'pending');
      await Promise.all([deliver(), deliver()]);
      await deliver();

      expect(submit).toHaveBeenCalledExactlyOnceWith(endpoint, expect.objectContaining({
        method: 'POST',
        headers: { Authorization: `Bearer ${apiToken}` },
        redirect: 'error',
      }));
      const { rows: [organizer] } = await identityPool.query<{ email_normalized: string }>(
        'SELECT email_normalized FROM identity.users WHERE id = $1', [owner.id],
      );
      const form = submit.mock.calls[0]?.[1]?.body as FormData;
      expect(form).toBeInstanceOf(FormData);
      expect(form.get('from_email')).toBe(from);
      expect(form.get('to')).toBe(organizer!.email_normalized);
      expect(form.get('subject')).toBe('Новая заявка на участие');
      expect(form.get('payment')).toBe('subscriber');
      const applications = new URL('/login', origin);
      applications.searchParams.set('returnTo', `${request.path}#requests`);
      const preferences = new URL('/login', origin);
      preferences.searchParams.set('returnTo', '/notifications#email');
      for (const body of [form.get('html'), form.get('text')]) {
        expect(body).toContain(applications.href);
        expect(body).toContain(preferences.href);
        expect(body).not.toContain(title);
        expect(body).not.toContain(applicant.id);
      }
      expect(form.get('html')).toContain('src="cid:trulala.png"');
      expect(form.get('inline_attachments[]')).toMatchObject({ name: 'trulala.png', type: 'image/png' });
      const { rows } = await server.app.get(NotificationDatabase).transaction(client => client.query(
        `SELECT status, attempts FROM notification.application_email_deliveries
         WHERE trip_id = $1`, [request.draft.trip_id],
      ));
      expect(rows).toEqual([{ status: 'sent', attempts: 1 }]);
    }
    finally {
      fetchSpy.mockRestore();
      await emailPreference(false);
    }
  }, 20_000);

  it('sends one email for a new application through parallel workers and command replay', async () => {
    const request = await prepare(meetingIn(72), 'Заявка на пеший поход', 'request');
    const walk = await prepare(meetingIn(72), 'Свободное вступление');
    await join(request.path, visitor, 'pending');
    await emailPreference(true);
    await emailPreference(true);
    const traveler = await actor();
    const { invitation_id } = await json<{ invitation_id: string }>(await send('POST', request.path + '/invitation', owner, {}), 200);
    const accept = async () => expect(await json(
      await send('POST', `/trip-invitations/${invitation_id}/participation`, traveler, { admission_mode: 'request' }), 200,
    )).toEqual({ status: 'pending' });
    await Promise.all([accept(), accept()]);
    await join(walk.path, traveler);
    const { rows: [organizer] } = await identityPool.query<{ email_normalized: string }>(
      'SELECT email_normalized FROM identity.users WHERE id = $1', [owner.id],
    );

    await Promise.all([deliver(), deliver()]);
    await deliver();
    expect(emailSender.mock.calls).toEqual([[{ email: organizer!.email_normalized, tripId: request.draft.trip_id }]]);
    await emailPreference(false);
  }, 20_000);

  it('imports opted-in requests without claiming delivery when the sender is unavailable', async () => {
    const request = await prepare(meetingIn(72), 'Заявка на поход по тропе', 'request');
    const applications = server.app.get(TripApplications);
    const database = server.app.get(NotificationDatabase);
    const unconfigured = new ApplicationEmails(database, server.app.get(IdentityService), applications);
    await emailPreference(false);
    await join(request.path, visitor, 'pending');
    await emailPreference(true);
    await join(request.path, await actor(), 'pending');

    await intake();
    await unconfigured.run();

    expect(await unconfigured.preferences(owner.id)).toEqual({ available: false, application_requests: true });
    expect((await applications.applicationFacts()).filter(fact => fact.trip_id === request.draft.trip_id)).toEqual([]);
    const { rows } = await database.transaction(client => client.query(
      `SELECT status, attempts FROM notification.application_email_deliveries
       WHERE trip_id = $1`, [request.draft.trip_id],
    ));
    expect(rows).toEqual([{ status: 'pending', attempts: 0 }]);
    expect(emailSender).not.toHaveBeenCalled();
    await deliver();
    expect(emailSender).toHaveBeenCalledTimes(1);
    await emailPreference(false);
  }, 20_000);

  it('cancels retries when the category is disabled, including after re-enabling', async () => {
    const request = await prepare(meetingIn(72), 'Заявка на лесной маршрут', 'request');
    await emailPreference(true);
    await join(request.path, visitor, 'pending');
    let releaseProvider!: () => void;
    const outcome = new Promise<'retry'>((resolve) => {
      releaseProvider = () => resolve('retry');
    });
    emailSender.mockImplementationOnce(() => outcome);
    const running = deliver();
    let disable: ReturnType<typeof emailPreference> | undefined;
    try {
      await expect.poll(() => emailSender.mock.calls.length).toBe(1);
      disable = emailPreference(false);
      await expect.poll(() => server.app.get(NotificationDatabase).transaction(async client => (await client.query(
        `SELECT DISTINCT waiting.pid FROM pg_locks waiting
         JOIN pg_locks holding ON holding.pid = ANY(pg_blocking_pids(waiting.pid))
         WHERE NOT waiting.granted AND holding.database = (SELECT oid FROM pg_database WHERE datname = current_database())
           AND holding.relation = 'notification.application_email_preferences'::regclass AND holding.mode = 'RowShareLock'`,
      )).rowCount)).toBe(1);
    }
    finally {
      releaseProvider();
      await Promise.allSettled([running, disable]);
    }
    await running;
    expect(await disable).toEqual({ available: true, application_requests: false });
    expect(emailSender).toHaveBeenCalledTimes(1);
    emailSender.mockClear();
    await join(request.path, await actor(), 'pending');
    await emailPreference(true);
    await deliver(minute);
    expect(emailSender).not.toHaveBeenCalled();

    await join(request.path, await actor(), 'pending');
    await deliver();
    expect(emailSender).toHaveBeenCalledTimes(1);
    await emailPreference(false);
  }, 20_000);

  it('retries known temporary errors and records uncertain submissions without retrying', async () => {
    const request = await prepare(meetingIn(72), 'Заявка на маршрут вдоль реки', 'request');
    await emailPreference(true);
    await join(request.path, visitor, 'pending');
    emailSender.mockResolvedValueOnce('retry').mockResolvedValueOnce('unknown');
    await deliver();
    await deliver();
    expect(emailSender).toHaveBeenCalledTimes(1);
    await deliver(minute);
    expect(emailSender).toHaveBeenCalledTimes(2);
    await deliver(hour);
    expect(emailSender).toHaveBeenCalledTimes(2);
    const { rows } = await server.app.get(NotificationDatabase).transaction(client => client.query(
      `SELECT status, attempts FROM notification.application_email_deliveries
       WHERE trip_id = $1`, [request.draft.trip_id],
    ));
    expect(rows).toEqual([{ status: 'unknown', attempts: 2 }]);
    await emailPreference(false);
  }, 20_000);

  it('skips decided applications and trips withdrawn from publication before another attempt', async () => {
    const request = await prepare(meetingIn(72), 'Заявка на маршрут вдоль озера', 'request');
    await emailPreference(true);
    await join(request.path, visitor, 'pending');
    const { items } = await roster(request.path);
    expect((await send('PUT', request.path + '/roster/' + items[0]!.id, owner, { action: 'decline' })).status).toBe(204);
    await deliver();
    expect(emailSender).not.toHaveBeenCalled();
    await join(request.path, visitor, 'pending');
    emailSender.mockResolvedValueOnce('retry');
    await deliver();
    expect(emailSender).toHaveBeenCalledTimes(1);
    const current = await json<Trip>(await send('GET', request.path + '/draft', owner), 200);
    await json(await send('POST', request.path + '/unpublish', owner, {
      trip_revision_id: current.trip_revision_id,
      publication_id: request.publication.publication_id,
    }), 200);
    await deliver(minute);
    expect(emailSender).toHaveBeenCalledTimes(1);
    await emailPreference(false);
  }, 20_000);
});

describe('Chat notifications', () => {
  async function connect(author: Actor, reader: Actor) {
    await json(await send('PUT', `/me/friend-requests/with/${reader.id}`, author), 200);
    const incoming = await json<{ items: { request_id: string }[] }>(await send('GET', '/me/friends?kind=incoming', reader), 200);
    expect((await send('POST', `/me/friend-requests/${incoming.items[0]!.request_id}/accept`, reader)).status).toBe(204);
    const { id } = await json<{ id: string }>(await send('POST', '/conversations/direct', author, { peer_id: reader.id }), 200);
    return `/conversations/${id}`;
  }

  function message(path: string, author: Actor, body = { client_message_id: randomUUID(), text: 'Текст только для чата' }) {
    return send('POST', `${path}/messages`, author, body).then(response => json<{ id: string; created_at: string }>(response, 200));
  }

  function read(path: string, reader: Actor, id: string) {
    return send('PUT', `${path}/read`, reader, { through_message_id: id }).then(response => json(response, 200));
  }

  function setChatEmail(reader: Actor, enabled: boolean) {
    return send('PUT', chatEmailPreferencesPath, reader, { enabled }).then(response => json(response, 200));
  }

  async function enableChatPush(reader: Actor) {
    const device = pushDevice();
    expect((await send('PUT', `${device.path}?category=chat`, reader, device.subscription)).status).toBe(204);
    return device;
  }

  it('requires an authenticated account to view chat email preferences', async () => {
    expect(await json(await send('GET', chatEmailPreferencesPath), 401))
      .toMatchObject({ code: 'SESSION_REQUIRED' });
  });

  it('keeps chat email off when no current verified address is available', async () => {
    const reader = await actor();
    const contact = vi.spyOn(server.app.get(IdentityService), 'applicationEmailAddress').mockResolvedValue(null);
    try {
      expect(await json(await send('GET', chatEmailPreferencesPath, reader), 200)).toEqual({ available: false, enabled: false });
      expect(await json(await send('PUT', chatEmailPreferencesPath, reader, { enabled: true }), 503))
        .toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
      expect(await setChatEmail(reader, false)).toEqual({ available: false, enabled: false });
    }
    finally {
      contact.mockRestore();
    }
  });

  it('keeps reminder and chat push preferences independent on one device', async () => {
    const receiver = await actor();
    const { path, subscription } = pushDevice();
    const chat = `${path}?category=chat`;
    expect(await json(await send('GET', chat, receiver), 200)).toEqual({ enabled: false });
    expect(await json(await send('GET', `${path}?category=chat&category=chat`, receiver), 400))
      .toMatchObject({ code: 'INVALID_REQUEST' });
    expect((await send('PUT', chat, receiver, subscription)).status).toBe(204);
    expect(await json(await send('GET', chat, receiver), 200)).toEqual({ enabled: true });
    expect(await json(await send('GET', path, receiver), 200)).toEqual({ enabled: false });
    expect((await send('PUT', path, receiver, subscription)).status).toBe(204);
    expect((await send('DELETE', chat, receiver)).status).toBe(204);
    expect(await json(await send('GET', chat, receiver), 200)).toEqual({ enabled: false });
    expect(await json(await send('GET', path, receiver), 200)).toEqual({ enabled: true });
    expect((await send('PUT', chat, receiver, subscription)).status).toBe(204);
    expect((await send('DELETE', path, receiver)).status).toBe(204);
    expect(await json(await send('GET', chat, receiver), 200)).toEqual({ enabled: true });
    expect(await json(await send('GET', path, receiver), 200)).toEqual({ enabled: false });
  });

  it('imports retried messages once and resolves push only for the current unread recipient and device', async () => {
    pushSender.mockClear();
    const reader = await actor();
    const otherDevice = pushDevice();
    expect((await send('PUT', otherDevice.path, reader, otherDevice.subscription)).status).toBe(204);
    const device = await enableChatPush(reader);
    const path = await connect(owner, reader);
    const seen = await message(path, owner);
    const unreadBody = { client_message_id: randomUUID(), text: 'Не попадает в Push' };
    const unread = await message(path, owner, unreadBody);
    expect(await message(path, owner, unreadBody)).toEqual(unread);
    await read(path, reader, seen.id);

    const source = server.app.get(ChatNotificationFacts);
    const intake = server.app.get(ChatNotificationIntake);
    const ack = vi.spyOn(source, 'acknowledge').mockRejectedValueOnce(new Error('Lost acknowledgement'));
    try {
      await expect(intake.run()).rejects.toThrow('Lost acknowledgement');
      const { rows } = await server.app.get(NotificationDatabase).transaction(client => client.query<{ message_id: string }>(
        'SELECT message_id FROM notification.chat_message_facts WHERE recipient_user_id = $1', [reader.id],
      ));
      expect(rows.map(row => row.message_id).sort()).toEqual([seen.id, unread.id].sort());
      await Promise.all([intake.run(), intake.run()]);
    }
    finally {
      ack.mockRestore();
    }

    const tick = server.app.get(ChatPush);
    const at = Date.now();
    pushSender.mockResolvedValueOnce({ statusCode: 429, retryAfter: 60 });
    await Promise.all([tick.run(new Date(at)), tick.run(new Date(at))]);
    expect(pushSender).toHaveBeenCalledTimes(1);
    const payload = pushSender.mock.calls[0]![1];
    expect(payload).toEqual({ kind: 'chat_message', id: expect.any(String), subscription_id: device.id });
    await tick.run(new Date(at + 59_999));
    expect(pushSender).toHaveBeenCalledTimes(1);
    await tick.run(new Date(at + 60_000));
    expect(pushSender).toHaveBeenCalledTimes(2);
    expect(pushSender.mock.calls[1]![1]).toEqual(payload);

    const link = `/notifications/push/chat-messages/${payload.id}/${device.id}`;
    expect(await json(await send('GET', link), 401)).toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await json(await send('GET', link, visitor), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await send('GET', link.replace(device.id, otherDevice.id), reader), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await send('GET', `/notifications/push/chat-messages/invalid/${device.id}`, reader), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await send('GET', link, reader), 200)).toEqual({ conversation_id: path.split('/').at(-1) });
    const mediaDestination = vi.spyOn(source, 'destination')
      .mockResolvedValueOnce({ media_kind: 'voice' })
      .mockResolvedValueOnce({ media_kind: null, attachment_kind: 'location' });
    try {
      expect(await json(await send('GET', link, reader), 200))
        .toEqual({ conversation_id: path.split('/').at(-1), media_kind: 'voice' });
      expect(await json(await send('GET', link, reader), 200))
        .toEqual({ conversation_id: path.split('/').at(-1), attachment_kind: 'location' });
    }
    finally {
      mediaDestination.mockRestore();
    }
    const unavailable = vi.spyOn(source, 'destination').mockRejectedValueOnce(new Error('Messaging unavailable'));
    try {
      expect(await json(await send('GET', link, reader), 503)).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    }
    finally {
      unavailable.mockRestore();
    }
    await read(path, reader, unread.id);
    expect(await json(await send('GET', link, reader), 404)).toMatchObject({ code: 'NOT_FOUND' });
  }, 20_000);

  it('does not send chat push after logout or repeat an uncertain transport attempt', async () => {
    pushSender.mockClear();
    const reader = await actor();
    const device = await enableChatPush(reader);
    const path = await connect(owner, reader);
    await message(path, owner);
    const intake = server.app.get(ChatNotificationIntake);
    const push = server.app.get(ChatPush);
    await intake.run();
    const at = Date.now();
    let providerSaw: unknown;
    pushSender.mockImplementationOnce(async (_subscription, payload) => {
      const { rows } = await server.app.get(NotificationDatabase).transaction(client => client.query(
        'SELECT status, attempts FROM notification.chat_push_deliveries WHERE fact_id = $1 AND subscription_id = $2', [payload.id, device.id],
      ));
      providerSaw = rows;
      throw new Error('Lost provider response');
    });
    await push.run(new Date(at));
    await push.run(new Date(at + 20 * minute));
    expect(pushSender).toHaveBeenCalledTimes(1);
    expect(providerSaw).toEqual([{ status: 'sending', attempts: 1 }]);
    const { id } = pushSender.mock.calls[0]![1];
    const link = `/notifications/push/chat-messages/${id}/${device.id}`;
    expect(await json(await send('GET', link, reader), 200))
      .toEqual({ conversation_id: path.split('/').at(-1) });
    expect((await send('PUT', device.path, reader, device.subscription)).status).toBe(204);
    expect((await send('DELETE', `${device.path}?category=chat`, reader)).status).toBe(204);
    expect((await send('PUT', `${device.path}?category=chat`, reader, device.subscription)).status).toBe(204);
    expect(await json(await send('GET', link, reader), 404)).toMatchObject({ code: 'NOT_FOUND' });
    await message(path, owner);
    await intake.run();
    expect((await send('POST', '/auth/logout', reader)).status).toBe(204);
    await push.run();
    expect(pushSender).toHaveBeenCalledTimes(1);
  }, 20_000);

  it('aggregates only eligible post-opt-in chat messages once, with an hourly cap per recipient', async () => {
    chatEmailSender.mockClear();
    const reader = await actor();
    const first = await connect(owner, reader);
    const second = await connect(visitor, reader);
    await message(first, owner);
    expect(await json(await send('GET', chatEmailPreferencesPath, reader), 200)).toEqual({ available: true, enabled: false });
    expect(await json(await send('PUT', chatEmailPreferencesPath, reader, { enabled: 'true' }), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await setChatEmail(reader, true)).toEqual({ available: true, enabled: true });
    const marked = await message(first, owner);
    await read(first, reader, marked.id);
    const oldest = await message(first, owner);
    await message(second, visitor);
    const intake = server.app.get(ChatNotificationIntake);
    const emails = server.app.get(ChatEmails);
    await intake.run();
    const due = Date.parse(oldest.created_at) + hour + 1;
    await emails.run(new Date(due - 2));
    expect(chatEmailSender).not.toHaveBeenCalled();
    await Promise.all([emails.run(new Date(due)), emails.run(new Date(due))]);
    expect(chatEmailSender).toHaveBeenCalledTimes(1);
    expect(chatEmailSender.mock.calls[0]![0]).toEqual({ id: expect.any(String), unreadCount: 2, email: expect.stringMatching(/@example\.test$/) });
    const newer = await message(second, visitor);
    await intake.run();
    const newerDue = Date.parse(newer.created_at) + hour + 1;
    await emails.run(new Date(newerDue));
    expect(chatEmailSender).toHaveBeenCalledTimes(1);
    await emails.run(new Date(due + hour));
    expect(chatEmailSender).toHaveBeenCalledTimes(2);
    expect(chatEmailSender.mock.calls[1]![0]).toMatchObject({ unreadCount: 1 });
    expect(chatEmailSender.mock.calls[1]![0].id).not.toBe(chatEmailSender.mock.calls[0]![0].id);
  }, 20_000);

  it('keeps an uncertain digest durable and drops deliveries from a previous opt-in', async () => {
    chatEmailSender.mockClear();
    const reader = await actor();
    const path = await connect(owner, reader);
    await setChatEmail(reader, true);
    await message(path, owner);
    const intake = server.app.get(ChatNotificationIntake);
    const emails = server.app.get(ChatEmails);
    await intake.run();
    await setChatEmail(reader, false);
    await setChatEmail(reader, true);
    await emails.run(new Date(Date.now() + hour));
    expect(chatEmailSender).not.toHaveBeenCalled();

    const unread = await message(path, owner);
    await intake.run();
    const due = Date.parse(unread.created_at) + hour + 1;
    let providerSaw: unknown;
    chatEmailSender.mockImplementationOnce(async ({ id }) => {
      const { rows } = await server.app.get(NotificationDatabase).transaction(client => client.query(
        'SELECT status, attempts FROM notification.chat_email_digests WHERE id = $1', [id],
      ));
      providerSaw = rows;
      return 'retry';
    }).mockRejectedValueOnce(new Error('Lost provider response'));
    await emails.run(new Date(due));
    await emails.run(new Date(due + 29_999));
    expect(chatEmailSender).toHaveBeenCalledTimes(1);
    expect(providerSaw).toEqual([{ status: 'sending', attempts: 1 }]);
    await emails.run(new Date(due + 30_000));
    expect(chatEmailSender).toHaveBeenCalledTimes(2);
    expect(chatEmailSender.mock.calls[1]![0]).toEqual(chatEmailSender.mock.calls[0]![0]);
    await emails.run(new Date(due + 3 * hour));
    expect(chatEmailSender).toHaveBeenCalledTimes(2);
    const { rows } = await server.app.get(NotificationDatabase).transaction(client => client.query(
      'SELECT status, attempts FROM notification.chat_email_digests WHERE recipient_user_id = $1', [reader.id],
    ));
    expect(rows).toEqual([{ status: 'unknown', attempts: 2 }]);
  }, 20_000);

  it('starts the digest hour from the earliest message that remains unread', async () => {
    chatEmailSender.mockClear();
    const reader = await actor();
    const path = await connect(owner, reader);
    await setChatEmail(reader, true);
    const oldest = await message(path, owner);
    await expect.poll(() => Date.now(), { interval: 5, timeout: 500 }).toBeGreaterThan(Date.parse(oldest.created_at) + 5);
    const younger = await message(path, owner);
    await server.app.get(ChatNotificationIntake).run();

    const identity = server.app.get(IdentityService);
    const original = identity.applicationEmailAddress.bind(identity);
    const email = vi.spyOn(identity, 'applicationEmailAddress').mockImplementationOnce(async (recipient) => {
      await read(path, reader, oldest.id);
      return original(recipient);
    });
    const emails = server.app.get(ChatEmails);
    const oldestDue = Date.parse(oldest.created_at) + hour + 1;
    const youngerDue = Date.parse(younger.created_at) + hour + 1;
    try {
      await emails.run(new Date(oldestDue));
    }
    finally {
      email.mockRestore();
    }
    expect(chatEmailSender).not.toHaveBeenCalled();
    await emails.run(new Date(youngerDue));
    expect(chatEmailSender).toHaveBeenCalledTimes(1);
    expect(chatEmailSender.mock.calls[0]![0]).toMatchObject({ unreadCount: 1 });
  }, 20_000);

  it('survives repeated Identity verification failures and sends the original digest once', async () => {
    chatEmailSender.mockClear();
    const reader = await actor();
    const path = await connect(owner, reader);
    await setChatEmail(reader, true);
    const unread = await message(path, owner);
    await server.app.get(ChatNotificationIntake).run();

    const db = server.app.get(NotificationDatabase);
    const emails = server.app.get(ChatEmails);
    const due = Date.parse(unread.created_at) + hour + 1;
    const contact = vi.spyOn(server.app.get(IdentityService), 'applicationEmailAddress').mockRejectedValue(new Error('Identity unavailable'));
    let digestId: string;
    try {
      await emails.run(new Date(due));
      const { rows } = await db.transaction(client => client.query<{ id: string }>(
        'SELECT id FROM notification.chat_email_digests WHERE recipient_user_id = $1', [reader.id],
      ));
      digestId = rows[0]!.id;
      for (let i = 1; i < 6; i++) {
        await emails.run(new Date(due + i * 5 * minute));
      }
      expect(contact).toHaveBeenCalledTimes(6);
    }
    finally {
      contact.mockRestore();
    }
    expect(chatEmailSender).not.toHaveBeenCalled();
    const recovered = new Date(due + 30 * minute);
    await Promise.all([emails.run(recovered), emails.run(recovered)]);
    expect(chatEmailSender).toHaveBeenCalledExactlyOnceWith({ id: digestId, email: expect.any(String), unreadCount: 1 });
    const { rows } = await db.transaction(client => client.query(
      'SELECT status, attempts FROM notification.chat_email_digests WHERE id = $1', [digestId],
    ));
    expect(rows).toEqual([{ status: 'sent', attempts: 1 }]);
  }, 20_000);

  it('survives repeated Messaging verification failures and sends push before expiry', async () => {
    pushSender.mockClear();
    const reader = await actor();
    const device = await enableChatPush(reader);
    const path = await connect(owner, reader);
    await message(path, owner);
    await server.app.get(ChatNotificationIntake).run();
    const at = Date.now() + 1;

    const push = server.app.get(ChatPush);
    const access = vi.spyOn(server.app.get(ChatNotificationFacts), 'eligible').mockRejectedValue(new Error('Messaging unavailable'));
    try {
      for (let i = 0; i < 7; i++) {
        await push.run(new Date(at + i * 8 * minute));
      }
      expect(access).toHaveBeenCalledTimes(7);
    }
    finally {
      access.mockRestore();
    }
    expect(pushSender).not.toHaveBeenCalled();
    const recovered = new Date(at + 56 * minute);
    await Promise.all([push.run(recovered), push.run(recovered)]);
    expect(pushSender).toHaveBeenCalledTimes(1);
    const payload = pushSender.mock.calls[0]![1];
    expect(payload).toEqual({ kind: 'chat_message', id: expect.any(String), subscription_id: device.id });
    const { rows } = await server.app.get(NotificationDatabase).transaction(client => client.query(
      'SELECT status, attempts FROM notification.chat_push_deliveries WHERE fact_id = $1 AND subscription_id = $2', [payload.id, device.id],
    ));
    expect(rows).toEqual([{ status: 'sent', attempts: 1 }]);
  }, 20_000);
});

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
    const chatOnly = pushDevice();
    expect((await send('PUT', `${chatOnly.path}?category=chat`, receiver, chatOnly.subscription)).status).toBe(204);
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
    const former = await actor();
    const poi = await createPoi(owner, 'global');
    const linkedVersion = await approve(poi);
    const { draft, path } = await prepare(at, 'Сбор у открытой точки', 'request', poi.poi_id);
    await join(path, receiver, 'pending');
    await join(path, pending, 'pending');
    await join(path, former, 'pending');
    const member = (await roster(path)).items.find(item => item.user_id === receiver.id)!;
    expect((await send('PUT', path + '/roster/' + member.id, owner, { action: 'accept' })).status).toBe(204);
    const refused = (await roster(path)).items.find(item => item.user_id === pending.id)!;
    expect((await send('PUT', path + '/roster/' + refused.id, owner, { action: 'decline' })).status).toBe(204);
    const formerApplication = (await roster(path)).items.find(item => item.user_id === former.id)!;
    expect((await send('PUT', path + '/roster/' + formerApplication.id, owner, { action: 'accept' })).status).toBe(204);
    const formerParticipant = (await roster(path)).items.find(item => item.user_id === former.id)!;
    expect((await send('PUT', path + '/roster/' + formerParticipant.id, owner, { action: 'remove' })).status).toBe(204);
    await tick(at, 24);
    expect(await list(receiver)).toMatchObject({ items: [], unread_count: 0 });
    await tick(at, 5);
    expect((await list(receiver)).items.map(item => item.lead_hours)).toEqual([5]);
    expect(await list(pending)).toMatchObject({ items: [], unread_count: 0 });
    await intake();
    const confirmations = '?include_confirmations=true';
    const confirmation = (await list(receiver, confirmations)).items.find(item => item.kind === 'trip_participant_confirmed');
    expect(confirmation?.trip_id).toBe(draft.trip_id);
    const declines = '?include_declines=true';
    const decline = (await list(pending, declines)).items[0]!;
    expect(decline).toMatchObject({ kind: 'trip_application_declined', trip_id: draft.trip_id });
    const removals = '?include_removals=true';
    const removal = (await list(former, removals)).items[0]!;
    expect(removal).toMatchObject({ kind: 'trip_participant_removed', trip_id: draft.trip_id });
    const database = server.app.get(NotificationDatabase);
    const transaction = database.transaction.bind(database);
    const revokeAfterPage = vi.spyOn(database, 'transaction')
      .mockImplementationOnce(transaction)
      .mockImplementationOnce(async (execute) => {
        const page = await transaction(execute);
        await json(await send('PATCH', `/pois/${poi.poi_id}/visibility`, owner, {
          poi_revision_id: linkedVersion.poi_revision_id,
          visibility: 'private',
        }), 200);
        return page;
      });
    try {
      expect(await list(receiver, confirmations)).toMatchObject({ items: [], unread_count: 0 });
    }
    finally {
      revokeAfterPage.mockRestore();
    }
    await json(await send('GET', '/catalog/trips/' + draft.trip_id, receiver), 404);
    await json(await send('PATCH', `${notificationsPath}/${confirmation!.id}/read${confirmations}`, receiver, {}), 404);
    expect(await list(pending, declines)).toMatchObject({ items: [], unread_count: 0 });
    await json(await send('PATCH', `${notificationsPath}/${decline.id}/read${declines}`, pending, {}), 404);
    expect(await list(former, removals)).toMatchObject({ items: [], unread_count: 0 });
    await json(await send('PATCH', `${notificationsPath}/${removal.id}/read${removals}`, former, {}), 404);
  }, 20_000);
});
