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

async function setup(items: NotificationItem[]) {
  const write = vi.fn<(id: string) => Promise<Response>>().mockImplementation(async (id) => {
    items = items.map(item => item.id === id ? { ...item, read_at: item.created_at } : item);
    return new Response(null, { status: 204 });
  });
  const navigate = vi.fn();
  vi.stubGlobal('navigateTo', navigate);
  vi.stubGlobal('useRoute', () => ({ fullPath: '/notifications' }));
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
  return { center, navigate, write };
}

afterEach(() => {
  unmount?.();
  unmount = undefined;
  vi.unstubAllGlobals();
});

it('requests the mixed notification contract for list, read and read all', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ items: [application] }))
    .mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', request);
  const { signal } = new AbortController();

  await notificationsApi.list({ unreadOnly: true, cursor: 'next', limit: 20 }, signal);
  await notificationsApi.read(application.id, 'csrf', signal);
  await notificationsApi.read(undefined, 'csrf', signal);

  expect(request.mock.calls.map(([url, options]) => [url, options?.method])).toEqual([
    ['/api/v1/notifications?include_applications=true&unread_only=true&cursor=next&limit=20', 'GET'],
    [`/api/v1/notifications/${application.id}/read?include_applications=true`, 'PATCH'],
    ['/api/v1/notifications/read?include_applications=true', 'PATCH'],
  ]);
});

it('rechecks access when opening a previously read application', async () => {
  const readApplication = { ...application, read_at: application.created_at };
  const { center, navigate, write } = await setup([readApplication, reminder]);
  write.mockResolvedValueOnce(Response.json({ code: 'NOT_FOUND' }, { status: 404 }));

  await center.open(readApplication);
  expect(write).toHaveBeenCalledExactlyOnceWith(application.id);
  expect(center.writeError.value).toBe('outdated');
  expect(center.count.value).toBe(1);
  expect(navigate).not.toHaveBeenCalled();
});

it('opens the requests tab only after the application is marked read in a mixed inbox', async () => {
  const { center, navigate, write } = await setup([application, reminder]);
  const pending = Promise.withResolvers<undefined>();
  const writeApplication = write.getMockImplementation()!;
  write.mockImplementationOnce(async (id) => {
    await pending.promise;
    return writeApplication(id);
  });
  const opening = center.open(application);

  await vi.waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith(application.id));
  expect(navigate).not.toHaveBeenCalled();
  expect(center.count.value).toBe(2);

  pending.resolve(undefined);
  await opening;
  expect(navigate).toHaveBeenCalledExactlyOnceWith({ path: '/trips/' + application.trip_id, hash: '#requests' });
  expect(center.count.value).toBe(1);
  expect(center.items.value).toEqual([{ ...application, read_at: expect.any(String) }, reminder]);
});

it('continues to open reminders in the catalog', async () => {
  const { center, navigate } = await setup([application, reminder]);

  await center.open(reminder);

  expect(navigate).toHaveBeenCalledExactlyOnceWith('/catalog/' + reminder.trip_id);
});

it('keeps the unread reminder count when reopening an already read application', async () => {
  const readApplication = { ...application, read_at: application.created_at };
  const { center, navigate, write } = await setup([readApplication, reminder]);

  await center.open(readApplication);

  expect(write).toHaveBeenCalledExactlyOnceWith(application.id);
  expect(navigate).toHaveBeenCalledExactlyOnceWith({ path: '/trips/' + application.trip_id, hash: '#requests' });
  expect(center.count.value).toBe(1);
});

it('ignores a late response to an application opened by the previous account', async () => {
  const { center, navigate, write } = await setup([application]);
  const pending = Promise.withResolvers<Response>();
  write.mockReturnValueOnce(pending.promise);
  const opening = center.open(application);
  await vi.waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith(application.id));

  browserSession?.replace({ ...viewer, id: '36a29208-5727-4a47-a6fd-1ae6425f5390' });
  pending.resolve(new Response(null, { status: 204 }));
  await opening;

  expect(navigate).not.toHaveBeenCalled();
});
