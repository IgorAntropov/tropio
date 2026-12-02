import type { IdentityProfile } from '@fsd/shared/api';
import {
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  shallowRef,
} from 'vue';
import { useOpenConversation } from './use-open-conversation';

const api = vi.hoisted(() => ({
  session: undefined as ReturnType<typeof sessionStore> | undefined,
  openDirect: vi.fn(),
  openTrip: vi.fn(),
}));
vi.mock('@fsd/shared/api', async () => ({
  ...(await import('../../shared/api/read-failure')),
  get browserSession() {
    return api.session;
  },
  conversationsApi: { openDirect: api.openDirect, openTrip: api.openTrip },
}));

function sessionStore() {
  const profile = shallowRef<IdentityProfile>();
  let revision = 0;
  return {
    profile,
    revision: () => revision,
    replace(value: IdentityProfile) {
      revision++;
      profile.value = value;
    },
  };
}

const viewer = { id: 'viewer', csrf_token: 'csrf' } as IdentityProfile;

it('opens an existing read-only conversation with the current session CSRF and navigates to it', async () => {
  api.session = sessionStore();
  api.session.replace(viewer);
  api.openDirect.mockResolvedValue({ id: 'conversation', can_send: false });
  const navigate = vi.fn();
  const scope = effectScope();
  try {
    const action = scope.run(() => useOpenConversation(() => ({ kind: 'direct', targetId: 'target', viewerId: viewer.id }), navigate))!;
    await action.open();
    expect(api.openDirect).toHaveBeenLastCalledWith('target', 'csrf', expect.any(AbortSignal));
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('/chats/conversation');
  }
  finally {
    scope.stop();
  }
});

it('aborts on target change and ignores a subsequent result from a replaced session', async () => {
  api.session = sessionStore();
  api.session.replace(viewer);
  const targetId = shallowRef('first-trip');
  const navigate = vi.fn();
  const scope = effectScope();
  try {
    const action = scope.run(() => useOpenConversation(() => ({ kind: 'trip', targetId: targetId.value, viewerId: viewer.id }), navigate))!;
    const first = Promise.withResolvers<{ id: string }>();
    api.openTrip.mockReturnValueOnce(first.promise);
    const openingFirst = action.open();
    const signal = api.openTrip.mock.lastCall?.[2] as AbortSignal;
    targetId.value = 'second-trip';
    expect(signal.aborted).toBe(true);
    first.resolve({ id: 'first-chat' });
    await openingFirst;
    const second = Promise.withResolvers<{ id: string }>();
    api.openTrip.mockReturnValueOnce(second.promise);
    const openingSecond = action.open();
    const secondSignal = api.openTrip.mock.lastCall?.[2] as AbortSignal;
    await action.open();
    expect(api.openTrip).toHaveBeenCalledTimes(2);
    api.session.replace({ ...viewer, csrf_token: 'new' });
    expect(secondSignal.aborted).toBe(true);
    second.resolve({ id: 'second-chat' });
    await openingSecond;
    expect(navigate).not.toHaveBeenCalled();
    expect(action.pending.value).toBe(false);
    expect(action.issue.value).toBeUndefined();
  }
  finally {
    scope.stop();
  }
});

it('shows unavailable for a denied chat and allows retry after a transient failure', async () => {
  api.session = sessionStore();
  api.session.replace(viewer);
  api.openTrip.mockRejectedValueOnce({ status: 404 }).mockRejectedValueOnce({ status: 503 }).mockResolvedValueOnce({ id: 'chat' });
  const navigate = vi.fn();
  const scope = effectScope();
  try {
    const action = scope.run(() => useOpenConversation(() => ({ kind: 'trip', targetId: 'trip', viewerId: viewer.id }), navigate))!;
    await action.open();
    expect(action.issue.value).toBe('chats.openUnavailable');
    await action.open();
    expect(action.issue.value).toBe('chats.openError');
    await action.open();
    expect(action.issue.value).toBeUndefined();
    expect(navigate).toHaveBeenCalledWith('/chats/chat');
  }
  finally {
    scope.stop();
  }
});
