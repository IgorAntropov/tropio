import type { NotificationItem } from '@fsd/shared/api';
import {
  browserSession,
  notificationsApi,
} from '@fsd/shared/api';
import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  createRenderer,
  defineComponent,
  h,
  ref,
} from 'vue';
import {
  provideNotificationCenter,
  useNotificationCenter,
} from '../src/features/notification-center/model/notification-center';

vi.mock('@fsd/entities/traveler', () => ({ useAccountSessionRecovery: () => vi.fn() }));
vi.mock('@fsd/shared/api', async () => ({
  ...(await import('../src/shared/api/identity')),
  ...(await import('../src/shared/api/notifications')),
  ...(await import('../src/shared/api/resource-id')),
  browserSession: (await import('../src/shared/api/session-store')).createSessionStore(),
}));
vi.mock('@fsd/shared/navigation', () => ({ readListDepth: () => 1, writeListDepth: vi.fn() }));
vi.mock('@fsd/shared/session', () => import('../src/shared/session'));

const viewer = {
  id: '49794653-e2a7-4147-8fa5-c48c79cbb41a',
  csrf_token: 'csrf',
  display_name: 'Организатор',
  avatar: null,
  bio: null,
};
const application = {
  id: 'b98ac081-4faf-49d2-b072-11c62ae6a292',
  kind: 'trip_application_created',
  trip_id: '621702bf-4740-48b2-a0be-95982cc6a50c',
  trip_title: 'Вечерняя прогулка',
  applicant_name: 'Мария Белова',
  created_at: '2026-12-01T10:00:00Z',
  read_at: null,
} satisfies NotificationItem;
const confirmation = {
  id: 'fe156218-e382-4f37-9ca3-c05251bb59b3',
  kind: 'trip_participant_confirmed',
  trip_id: '055d67e4-7e7b-4dd9-9aa4-c517209e836d',
  trip_title: 'К вершине',
  created_at: '2026-12-01T10:30:00Z',
  read_at: null,
} satisfies NotificationItem;
const decline = {
  id: '60c4cd52-4310-4d58-a740-a9299518ab4b',
  kind: 'trip_application_declined',
  trip_id: 'fc3cf471-b723-4af4-987f-7c51057d986c',
  trip_title: 'На озеро',
  created_at: '2026-12-01T10:45:00Z',
  read_at: null,
} satisfies NotificationItem;
const removal = {
  id: 'a0a4ad21-2001-49f6-bdcc-4cfd67059abf',
  kind: 'trip_participant_removed',
  trip_id: '055923ca-a387-42a8-9320-3fc54ad213aa',
  trip_title: 'Из Томска к скалам',
  created_at: '2026-12-01T11:00:00Z',
  read_at: null,
} satisfies NotificationItem;
const cancellation = {
  id: '00b1c01e-9223-4996-95bf-067855ea6e7c',
  kind: 'trip_departure_cancelled',
  trip_id: '055923ca-a387-42a8-9320-3fc54ad213aa',
  trip_title: 'Из Томска к скалам',
  start_date: '2027-06-05',
  end_date: '2027-06-06',
  explanation: 'Изменился уровень воды',
  created_at: '2026-12-01T11:10:00Z',
  read_at: null,
} satisfies NotificationItem;
const reschedule = {
  ...cancellation,
  id: '054f1f88-bff7-4185-8eec-a6cdd46fdce8',
  kind: 'trip_departure_rescheduled',
  new_start_date: '2027-06-08',
  new_end_date: '2027-06-09',
} satisfies NotificationItem;
const reminder = {
  id: 'd2a61105-e07d-4c89-87e3-f1dbb30151d3',
  kind: 'trip_meeting_reminder',
  trip_id: '8ef6f549-1767-41e7-b540-30ae4c871481',
  trip_title: 'Вдоль реки',
  created_at: '2026-12-01T09:00:00Z',
  read_at: null,
  meeting: { at: '2026-12-02T09:00:00Z', timezone: 'Asia/Tomsk' },
  lead_hours: 24,
} satisfies NotificationItem;
const invitation = {
  id: '36a29208-5727-4a47-a6fd-1ae6425f5390',
  kind: 'trip_friend_invitation',
  invitation_id: 'dfa44e21-dd34-4c96-89f4-2b3c50bdd428',
  trip_id: '055923ca-a387-42a8-9320-3fc54ad213aa',
  trip_title: 'Из Томска к скалам',
  organizer_name: 'Мария Белова',
  created_at: '2026-12-01T11:15:00Z',
  read_at: null,
} satisfies NotificationItem;
const place = {
  poi_id: '0e5fadfb-e907-4f34-9919-84452a74cd37',
  poi_name: 'Терраса над Ушайкой',
  created_at: '2026-12-01T11:30:00Z',
  read_at: null,
};
const poiComment = {
  ...place,
  id: '36a5f540-3e98-423a-b9ae-c6f89d19e412',
  kind: 'poi_comment',
  comment_id: 'fcad0059-d93c-49f2-adb3-27bb9137878f',
} satisfies NotificationItem;
const poiLikes = {
  ...place,
  id: '3d6b3b26-eef8-4d7a-90a0-958654e9c32e',
  kind: 'poi_likes',
} satisfies NotificationItem;
const poiTripAdditions = {
  ...place,
  id: '25db52a3-dab5-4e51-95ed-88481a4cdf2e',
  kind: 'poi_trip_additions',
} satisfies NotificationItem;
const poiAuthorPublication = {
  ...place,
  id: '357f56c4-7a41-4702-b239-d36ba0292bc6',
  kind: 'poi_author_first_publication',
  author_name: 'Анна Лебедева',
} satisfies NotificationItem;
const poiNotifications = [poiComment, poiLikes, poiTripAdditions, poiAuthorPublication];
const decisions = [confirmation, decline, removal, cancellation, reschedule];
const mixedInbox = [...poiNotifications, reschedule, cancellation, removal, decline, confirmation, application, reminder];

const renderer = createRenderer<object, object>({
  createElement: () => ({}),
  createText: () => ({}),
  createComment: () => ({}),
  patchProp() {},
  setText() {},
  setElementText() {},
  insert() {},
  remove() {},
  parentNode: () => null,
  nextSibling: () => null,
});
let unmount: (() => void) | undefined;

async function setup(items: NotificationItem[], fullPath = '/notifications', tripId?: string) {
  const write = vi.fn<(id: string) => Promise<Response>>().mockImplementation(async (id) => {
    items = items.map(item => item.id === id ? { ...item, read_at: item.created_at } : item);
    return new Response(null, { status: 204 });
  });
  const navigate = vi.fn();
  const refreshParticipation = vi.fn();
  const origin = ref<unknown>(null);
  const hooks = new Map<string, (id: string) => void | Promise<void>>();
  vi.stubGlobal('navigateTo', navigate);
  vi.stubGlobal('useRoute', () => ({
    fullPath,
    path: fullPath.split(/[?#]/, 1)[0],
    params: tripId ? { tripId } : {},
  }));
  vi.stubGlobal('useNuxtApp', () => ({ hooks: { callHook: refreshParticipation } }));
  vi.stubGlobal('useState', () => origin);
  vi.stubGlobal('useRuntimeHook', (name: string, handler: (id: string) => void | Promise<void>) => hooks.set(name, handler));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, options) => {
    if (input === '/api/v1/me') {
      return Response.json(viewer);
    }
    if (options?.method === 'PATCH') {
      return write(String(input).split('/')[4]!);
    }
    return Response.json({
      viewer_id: viewer.id,
      items,
      next_cursor: null,
      unread_count: items.filter(item => !item.read_at).length,
    });
  }));
  browserSession?.replace(viewer);
  let center!: ReturnType<typeof useNotificationCenter>;
  const Panel = defineComponent({ setup() {
    center = useNotificationCenter();
    center.activate();
    return () => h('div');
  } });
  const app = renderer.createApp(defineComponent({ setup() {
    provideNotificationCenter();
    return () => h(Panel);
  } }));
  app.mount({});
  unmount = () => app.unmount();
  await vi.waitFor(() => expect(center.items.value).toEqual(items));
  return {
    center,
    navigate,
    write,
    origin,
    hooks,
    refreshParticipation,
  };
}

afterEach(() => {
  unmount?.();
  unmount = undefined;
  vi.unstubAllGlobals();
});

it('requests the mixed notification contract for list, read and read all', async () => {
  const kinds = 'include_applications=true&include_confirmations=true&include_declines=true&include_removals=true&include_friend_invitations=true&include_poi_activity=true&include_poi_author_subscriptions=true&include_departure_cancellations=true&include_departure_reschedules=true';
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ items: [invitation, ...mixedInbox] }))
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', request);
  const { signal } = new AbortController();

  expect((await notificationsApi.list({ unreadOnly: true, cursor: 'next', limit: 20 }, signal)).items[0]).toEqual(invitation);
  await notificationsApi.read(removal.id, 'csrf', signal);
  await notificationsApi.read(undefined, 'csrf', signal);

  expect(request.mock.calls.map(([url, options]) => [url, options?.method])).toEqual([
    [`/api/v1/notifications?${kinds}&unread_only=true&cursor=next&limit=20`, 'GET'],
    [`/api/v1/notifications/${removal.id}/read?${kinds}`, 'PATCH'],
    [`/api/v1/notifications/read?${kinds}`, 'PATCH'],
  ]);
});

it('sends both notification and invitation UUIDs for the paired read', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', request);
  const { signal } = new AbortController();

  await notificationsApi.readInvitation(invitation.id, invitation.invitation_id, viewer.csrf_token, signal);

  expect(request).toHaveBeenCalledTimes(1);
  const [address, options] = request.mock.calls[0]!;
  const { pathname, searchParams } = new URL(String(address), 'https://tropio.invalid');
  expect(pathname).toBe(`/api/v1/notifications/${invitation.id}/read`);
  expect(searchParams.get('include_friend_invitations')).toBe('true');
  expect(searchParams.has('include_poi_activity')).toBe(false);
  expect(searchParams.has('include_poi_author_subscriptions')).toBe(false);
  expect(searchParams.getAll('expected_invitation_id')).toEqual([invitation.invitation_id]);
  expect(options).toMatchObject({
    method: 'PATCH',
    body: '{}',
    signal,
    credentials: 'same-origin',
  });
  expect(new Headers(options?.headers).get('x-csrf-token')).toBe(viewer.csrf_token);
});

it.each([
  {
    name: 'poi-activity',
    get: notificationsApi.poiActivityPreferences,
    set: notificationsApi.updatePoiActivityPreferences,
  },
  {
    name: 'poi-author-subscriptions',
    get: notificationsApi.poiAuthorSubscriptionPreferences,
    set: notificationsApi.updatePoiAuthorSubscriptionPreferences,
  },
])('reads and saves the $name preference with the current session', async ({ name, get, set }) => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ enabled: true }))
    .mockResolvedValueOnce(Response.json({ enabled: false }));
  vi.stubGlobal('fetch', request);
  const path = `/api/v1/notifications/${name}/preferences`;
  const { signal } = new AbortController();

  await expect(get(signal)).resolves.toEqual({ enabled: true });
  await expect(set(false, viewer.csrf_token, signal)).resolves.toEqual({ enabled: false });

  expect(request).toHaveBeenNthCalledWith(1, path, expect.objectContaining({ method: 'GET', signal }));
  expect(request).toHaveBeenNthCalledWith(2, path, expect.objectContaining({
    method: 'PUT',
    body: '{"enabled":false}',
    credentials: 'same-origin',
    signal,
  }));
  expect(new Headers(request.mock.lastCall?.[1]?.headers).get('x-csrf-token')).toBe(viewer.csrf_token);
});

it.each([null, '2026-12-01T11:30:00Z'])('opens a friend invitation for paired validation without marking it read in the center (%s)', async (read_at) => {
  const item = { ...invitation, read_at };
  const { center, navigate, write, origin } = await setup([item, reminder]);

  await center.open(item);

  expect(navigate).toHaveBeenCalledExactlyOnceWith(`/trip-friend-invitations/${invitation.invitation_id}?notificationId=${invitation.id}`);
  expect(origin.value).toEqual({
    viewerId: viewer.id,
    invitationId: invitation.invitation_id,
    notificationId: invitation.id,
    path: '/notifications',
  });
  expect(write).not.toHaveBeenCalled();
  expect(center.count.value).toBe(read_at ? 1 : 2);
});

it('keeps the other unread notification when the invitation page confirms the same read twice', async () => {
  const { center, hooks, write } = await setup([invitation, reminder]);
  const confirmRead = hooks.get('notifications:invitation:read');
  expect(confirmRead).toBeTypeOf('function');
  await write(invitation.id);

  await confirmRead!(invitation.id);
  await vi.waitFor(() => expect(center.count.value).toBe(1));
  await confirmRead!(invitation.id);

  expect(center.count.value).toBe(1);
  await vi.waitFor(() => expect(center.items.value).toMatchObject([{ id: invitation.id, read_at: expect.any(String) }, reminder]));
});

it.each(['id', 'invitation_id'] as const)('rejects a friend invitation with an invalid %s before touching the API or router', async (field) => {
  const item = { ...invitation, [field]: 'not-a-uuid' };
  const { center, navigate, write } = await setup([item, reminder]);

  await center.open(item);

  expect(write).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
  expect(center.count.value).toBe(2);
});

it.each([application, ...decisions, ...poiNotifications])('rechecks access when opening a previously read $kind', async (item) => {
  const readItem = { ...item, read_at: item.created_at };
  const { center, navigate, write } = await setup([readItem, reminder]);
  write.mockResolvedValueOnce(Response.json({ code: 'NOT_FOUND' }, { status: 404 }));

  await center.open(readItem);
  expect(write).toHaveBeenCalledExactlyOnceWith(item.id);
  expect(center.writeError.value).toBe('outdated');
  expect(center.count.value).toBe(1);
  expect(navigate).not.toHaveBeenCalled();
});

const destinations = [
  { item: application, target: { path: '/trips/' + application.trip_id, hash: '#requests' } },
  ...decisions.map(item => ({ item, target: '/catalog/' + item.trip_id })),
  { item: poiComment, target: { path: '/pois/' + place.poi_id, query: { comment: poiComment.comment_id } } },
  { item: poiLikes, target: '/pois/' + place.poi_id },
  { item: poiTripAdditions, target: '/pois/' + place.poi_id },
  { item: poiAuthorPublication, target: '/pois/' + place.poi_id },
];

it.each(destinations)('opens the destination only after marking $item.kind read in a mixed inbox', async ({ item, target }) => {
  const { center, navigate, write } = await setup(mixedInbox);
  const pending = Promise.withResolvers<undefined>();
  const writeItem = write.getMockImplementation()!;
  write.mockImplementationOnce(async (id) => {
    await pending.promise;
    return writeItem(id);
  });
  const opening = center.open(item);

  await vi.waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith(item.id));
  expect(navigate).not.toHaveBeenCalled();
  expect(center.count.value).toBe(mixedInbox.length);

  pending.resolve(undefined);
  await opening;
  expect(navigate).toHaveBeenCalledExactlyOnceWith(target);
  expect(center.count.value).toBe(mixedInbox.length - 1);
  expect(center.items.value).toEqual(mixedInbox.map(row => row.id === item.id ? { ...row, read_at: expect.any(String) } : row));
});

it('continues to open reminders in the catalog', async () => {
  const { center, navigate } = await setup([application, reminder]);

  await center.open(reminder);

  expect(navigate).toHaveBeenCalledExactlyOnceWith('/catalog/' + reminder.trip_id);
});

it.each(decisions.flatMap(item => [
  { item, tripId: item.trip_id, suffix: '' },
  { item: { ...item, read_at: item.created_at }, tripId: item.trip_id, suffix: '' },
  { item, tripId: item.trip_id, suffix: '?view=list#participation' },
  { item, tripId: item.trip_id, suffix: '/' },
  { item, tripId: item.trip_id.toUpperCase(), suffix: '/?view=list#participation' },
]))('refreshes participation and keeps the address on the open trip ($item.kind, $item.read_at, $tripId, "$suffix")', async ({ item, tripId, suffix }) => {
  const { center, navigate, write, refreshParticipation } = await setup([item, reminder], '/catalog/' + tripId + suffix, tripId);
  const pending = Promise.withResolvers<Response>();
  write.mockReturnValueOnce(pending.promise);
  const opening = center.open(item);

  await vi.waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith(item.id));
  expect(refreshParticipation).not.toHaveBeenCalled();

  pending.resolve(new Response(null, { status: 204 }));
  expect(await opening).toBe(true);
  expect(refreshParticipation).toHaveBeenCalledExactlyOnceWith('catalog:participation:refresh', item.trip_id);
  expect(navigate).not.toHaveBeenCalled();
});

it.each(decisions)('opens the catalog card from the workspace for $kind with the same trip identifier', async (item) => {
  const { center, navigate, write, refreshParticipation } = await setup([item], '/trips/' + item.trip_id, item.trip_id);

  expect(await center.open(item)).toBeFalsy();
  expect(write).toHaveBeenCalledExactlyOnceWith(item.id);
  expect(refreshParticipation).not.toHaveBeenCalled();
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/catalog/' + item.trip_id);
});

it.each(decisions)('keeps the popover open when access to the current trip is revoked for $kind', async (item) => {
  const { center, navigate, write, refreshParticipation } = await setup([item], '/catalog/' + item.trip_id, item.trip_id);
  write.mockResolvedValueOnce(Response.json({ code: 'NOT_FOUND' }, { status: 404 }));

  expect(await center.open(item)).toBeFalsy();
  expect(center.writeError.value).toBe('outdated');
  expect(refreshParticipation).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
});

it('retries opening a removal after a temporary read failure on the current trip', async () => {
  const { center, navigate, write, refreshParticipation } = await setup([removal, reminder], '/catalog/' + removal.trip_id, removal.trip_id);
  write.mockResolvedValueOnce(Response.json({ code: 'DEPENDENCY_UNAVAILABLE' }, { status: 503 }));

  expect(await center.open(removal)).toBeFalsy();
  expect(center.writeError.value).toBe('unavailable');
  expect(center.count.value).toBe(2);
  expect(refreshParticipation).not.toHaveBeenCalled();

  expect(await center.open(removal)).toBe(true);
  expect(center.writeError.value).toBeUndefined();
  expect(center.count.value).toBe(1);
  expect(write.mock.calls).toEqual([[removal.id], [removal.id]]);
  expect(refreshParticipation).toHaveBeenCalledExactlyOnceWith('catalog:participation:refresh', removal.trip_id);
  expect(navigate).not.toHaveBeenCalled();
});

it.each(destinations)('keeps the unread reminder count when reopening an already read $item.kind', async ({ item, target }) => {
  const readItem = { ...item, read_at: item.created_at };
  const { center, navigate, write } = await setup([readItem, reminder]);

  await center.open(readItem);

  expect(write).toHaveBeenCalledExactlyOnceWith(item.id);
  expect(navigate).toHaveBeenCalledExactlyOnceWith(target);
  expect(center.count.value).toBe(1);
});

it.each([application, ...decisions, poiComment])('ignores a late response to $kind opened by the previous account', async (item) => {
  const { center, navigate, write } = await setup([item]);
  const pending = Promise.withResolvers<Response>();
  write.mockReturnValueOnce(pending.promise);
  const opening = center.open(item);
  await vi.waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith(item.id));

  browserSession?.replace({ ...viewer, id: '36a29208-5727-4a47-a6fd-1ae6425f5390' });
  pending.resolve(new Response(null, { status: 204 }));
  await opening;

  expect(navigate).not.toHaveBeenCalled();
});
