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
import { useApplicationEmailSetting } from '../src/features/notification-center/model/application-email';

vi.mock('@fsd/shared/api', async () => ({
  applicationEmailApi: (await import('../src/shared/api/application-email')).applicationEmailApi,
  browserSession: (await import('../src/shared/api/session-store')).createSessionStore(),
}));

const path = '/api/v1/notifications/email/preferences';
const viewer = (id: string) => ({ id, csrf_token: id + '-csrf' }) as IdentityProfile;
const response = (application_requests: boolean, available = true) => Response.json({ available, application_requests });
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
  return scope.run(useApplicationEmailSetting)!;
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

it('keeps the previous choice until the account write succeeds and serializes repeated clicks', async () => {
  const write = Promise.withResolvers<Response>();
  fetchRequest.mockResolvedValueOnce(response(false)).mockReturnValueOnce(write.promise);
  const setting = openSetting();

  await vi.waitFor(() => expect(setting.status.value).toBe('off'));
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
    body: '{"application_requests":true}',
    credentials: 'same-origin',
  }));
  expect(new Headers(fetchRequest.mock.lastCall?.[1]?.headers).get('x-csrf-token')).toBe('first-csrf');
});

it('retries a failed read and then preserves the checked value when a write fails', async () => {
  fetchRequest.mockResolvedValueOnce(failed()).mockResolvedValueOnce(response(true))
    .mockResolvedValueOnce(failed()).mockResolvedValueOnce(response(false));
  const setting = openSetting();

  await vi.waitFor(() => expect(setting.status.value).toBe('loadError'));
  await setting.change();
  expect(setting.status.value).toBe('on');
  await setting.change();
  expect(setting.status.value).toBe('on');
  expect(setting.saveError.value).toBe(true);
  await setting.change();
  expect(setting.status.value).toBe('off');
  expect(setting.saveError.value).toBe(false);
  expect(fetchRequest.mock.calls.map(([, options]) => options?.method)).toEqual(['GET', 'GET', 'PUT', 'PUT']);
});

it('aborts a write on account switch and ignores its late response', async () => {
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

it('lets the account turn off a saved preference when mail is unavailable', async () => {
  fetchRequest.mockResolvedValueOnce(response(true, false)).mockResolvedValueOnce(response(false, false));
  const setting = openSetting();
  await vi.waitFor(() => expect(setting.status.value).toBe('unavailableOn'));
  await setting.change();
  expect(setting.status.value).toBe('unavailable');
  await setting.change();
  expect(fetchRequest.mock.calls).toHaveLength(2);
  expect(fetchRequest.mock.lastCall?.[1]?.body).toBe('{"application_requests":false}');
});
