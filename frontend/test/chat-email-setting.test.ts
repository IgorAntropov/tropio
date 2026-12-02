import { browserSession } from '@fsd/shared/api';
import type { IdentityProfile } from '@fsd/shared/api';
import {
  afterEach,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import { effectScope } from 'vue';
import { useChatEmailSetting } from '../src/features/notification-center/model/chat-email';

vi.mock('@fsd/shared/api', async () => ({
  chatEmailApi: (await import('../src/shared/api/chat-email')).chatEmailApi,
  browserSession: (await import('../src/shared/api/session-store')).createSessionStore(),
}));

const path = '/api/v1/notifications/chat-email/preferences';
const viewer = (id: string) => ({ id, csrf_token: id + '-csrf' }) as IdentityProfile;
const response = (enabled: boolean, available = true) => Response.json({ available, enabled });
const failed = () => Response.json({ code: 'DEPENDENCY_UNAVAILABLE' }, { status: 503 });
const fetchRequest = vi.fn<typeof fetch>();
let cleanup: (() => void) | undefined;

function openSetting() {
  const scope = effectScope();
  vi.stubGlobal('onMounted', (mount: () => void) => mount());
  vi.stubGlobal('onBeforeUnmount', (unmount: () => void) => {
    cleanup = () => {
      unmount();
      scope.stop();
    };
  });
  return scope.run(useChatEmailSetting)!;
}

beforeEach(() => {
  fetchRequest.mockReset();
  vi.stubGlobal('fetch', fetchRequest);
  browserSession?.replace(viewer('first'));
});

afterEach(() => {
  cleanup?.();
  vi.unstubAllGlobals();
});

it('loads chat email separately and waits for opt-in to be confirmed', async () => {
  const write = Promise.withResolvers<Response>();
  fetchRequest.mockResolvedValueOnce(response(false)).mockReturnValueOnce(write.promise);
  const setting = openSetting();

  await vi.waitFor(() => expect(setting.status.value).toBe('off'));
  expect(fetchRequest).toHaveBeenLastCalledWith(path, expect.objectContaining({ method: 'GET' }));
  const save = setting.change();
  await setting.change();
  expect(setting.status.value).toBe('off');
  expect(setting.saving.value).toBe(true);

  write.resolve(response(true));
  await save;
  expect(setting.status.value).toBe('on');
  expect(fetchRequest.mock.calls).toHaveLength(2);
  expect(fetchRequest).toHaveBeenLastCalledWith(path, expect.objectContaining({
    method: 'PUT',
    body: '{"enabled":true}',
    credentials: 'same-origin',
  }));
  expect(new Headers(fetchRequest.mock.lastCall?.[1]?.headers).get('x-csrf-token')).toBe('first-csrf');
});

it('handles chat email read and write failures without changing the saved choice', async () => {
  fetchRequest.mockResolvedValueOnce(failed()).mockResolvedValueOnce(response(true, false))
    .mockResolvedValueOnce(failed()).mockResolvedValueOnce(response(false, false));
  const setting = openSetting();
  await vi.waitFor(() => expect(setting.status.value).toBe('loadError'));
  await setting.change();
  expect(setting.status.value).toBe('unavailableOn');
  await setting.change();
  expect(setting.status.value).toBe('unavailableOn');
  expect(setting.saveError.value).toBe(true);
  await setting.change();
  expect(setting.status.value).toBe('unavailable');
  expect(setting.saveError.value).toBe(false);
  expect(fetchRequest.mock.lastCall?.[1]?.body).toBe('{"enabled":false}');
});

it('aborts a pending chat email write when the session changes', async () => {
  const oldWrite = Promise.withResolvers<Response>();
  fetchRequest.mockResolvedValueOnce(response(false)).mockReturnValueOnce(oldWrite.promise)
    .mockResolvedValueOnce(response(false));
  const setting = openSetting();
  await vi.waitFor(() => expect(setting.status.value).toBe('off'));
  const save = setting.change();

  browserSession?.replace(viewer('second'));
  expect(setting.status.value).toBe('loading');
  expect(fetchRequest.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
  oldWrite.resolve(response(true));
  await save;

  await vi.waitFor(() => expect(setting.status.value).toBe('off'));
  expect(setting.saving.value).toBe(false);
  expect(setting.saveError.value).toBe(false);
});
