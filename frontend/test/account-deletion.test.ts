import assert from 'node:assert/strict';
import { it } from 'vitest';
import { effectScope } from 'vue';
import type { IdentityProfile } from '../src/shared/api/identity';

const traveler: IdentityProfile = {
  id: '98cb7cde-86ee-4069-aa31-c4f20bc0b65a',
  display_name: 'Путешественник',
  avatar: null,
  bio: null,
  csrf_token: 'csrf-owner',
};
const otherTraveler = { ...traveler, id: '234d6e5f-851d-41ff-88e3-a49621f02548', csrf_token: 'csrf-new' };
const operationId = '4017c462-7eb1-44a7-a3bc-60ae14a84d14';
const statusToken = 'a'.repeat(43);
const password = 'test-password-only';

function preview() {
  return {
    operation_id: operationId,
    published_place_count: 2,
    expires_at: new Date(Date.now() + 60_000).toISOString(),
    status_token: statusToken,
  };
}

function problem(status: number, code: string) {
  return Response.json({ code }, { status });
}

type Reply = Response | (() => Response | Promise<Response>);

async function exercise(replies: Reply[], run: (fixture: {
  calls: { url: string; init?: RequestInit }[];
  storage: Map<string, string>;
}) => Promise<void>) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousFetch = globalThis.fetch;
  const storage = new Map<string, string>();
  const calls: { url: string; init?: RequestInit }[] = [];
  const window = {
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: window });
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    const reply = replies.shift();
    assert.ok(reply, 'Неожиданный запрос к BFF');
    return typeof reply === 'function' ? reply() : reply;
  };
  try {
    await run({ calls, storage });
    assert.equal(replies.length, 0);
  }
  finally {
    const { discardDeletionReceipt } = await import('../src/shared/session/account-deletion-receipt');
    discardDeletionReceipt(operationId);
    globalThis.fetch = previousFetch;
    if (previousWindow) {
      Object.defineProperty(globalThis, 'window', previousWindow);
    }
    else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
}

it('keeps the active profile on invalid password and asks for a fresh preview on a stale composition', async () => {
  await exercise([
    Response.json(preview()),
    problem(401, 'INVALID_CREDENTIALS'),
    problem(409, 'ACCOUNT_DELETION_PREVIEW_STALE'),
    Response.json({ ...preview(), published_place_count: 3 }),
  ], async ({ calls, storage }) => {
    const { useAccountDeletion } = await import('../src/pages/personal-profile/model/use-account-deletion');
    const { browserSession } = await import('../src/shared/api/session-store');
    browserSession!.replace(traveler);
    const scope = effectScope();
    let navigations = 0;
    const dialog = scope.run(() => useAccountDeletion({
      profile: () => browserSession?.profile.value ?? undefined,
      showReceipt: () => navigations++,
    }))!;
    try {
      await dialog.start();
      assert.equal(dialog.step.value, 'confirm');
      assert.equal(dialog.count.value, 2);
      dialog.password.value = 'wrong-password';
      await dialog.confirm();
      assert.match(dialog.passwordError.value ?? '', /Пароль не подошёл/);
      assert.equal(browserSession?.profile.value?.id, traveler.id);
      assert.equal(storage.size, 0);
      dialog.password.value = password;
      await dialog.confirm();
      assert.equal(dialog.step.value, 'refresh');
      assert.equal(dialog.password.value, '');
      await dialog.start();
      assert.equal(dialog.count.value, 3);
      assert.equal(navigations, 0);
      assert.deepEqual(calls.map(call => call.url), [
        '/api/v1/me/deletion-preview',
        '/api/v1/me/deletion',
        '/api/v1/me/deletion',
        '/api/v1/me/deletion-preview',
      ]);
    }
    finally {
      scope.stop();
    }
  });
});

it('recovers a lost confirmation using the same operation and idempotency key and reads the 202 response', async () => {
  await exercise([
    Response.json(preview()),
    () => {
      throw new TypeError('Connection lost');
    },
    Response.json({ operation_id: operationId, state: 'awaiting_confirmation' }),
    Response.json({ operation_id: operationId, state: 'processing' }, { status: 202 }),
  ], async ({ calls, storage }) => {
    const { readDeletionReceipt } = await import('../src/shared/session/account-deletion-receipt');
    const { useAccountDeletion } = await import('../src/pages/personal-profile/model/use-account-deletion');
    const { useAccountDeletionReceipt } = await import('../src/pages/personal-profile/model/use-account-deletion-receipt');
    const scope = effectScope();
    let navigations = 0;
    const dialog = scope.run(() => useAccountDeletion({ profile: () => traveler, showReceipt: () => navigations++ }))!;
    const receipt = scope.run(useAccountDeletionReceipt)!;
    try {
      const unicodePassword = '🧭'.repeat(65);
      await dialog.start();
      dialog.password.value = unicodePassword;
      assert.equal(dialog.validPassword.value, true);
      await dialog.confirm();
      assert.equal(navigations, 1);
      await receipt.refresh();
      assert.equal(receipt.state.value, 'awaiting-confirmation');
      await dialog.start();
      assert.equal(dialog.password.value, '');
      dialog.password.value = unicodePassword;
      await dialog.confirm();
      assert.equal(navigations, 2);
      assert.equal(readDeletionReceipt()?.phase, 'processing');
      const first = calls[1]!.init;
      const second = calls[3]!.init;
      assert.equal(first?.body, second?.body);
      assert.equal(new Headers(first?.headers).get('idempotency-key'), new Headers(second?.headers).get('idempotency-key'));
      assert.equal(new Headers(first?.headers).get('x-csrf-token'), traveler.csrf_token);
      assert.equal([...storage.values()].some(value => value.includes(unicodePassword)), false);
    }
    finally {
      scope.stop();
    }
  });
});

it('keeps the submitted receipt available when a concurrent workspace request reports session revocation', async () => {
  const delayed = Promise.withResolvers<Response>();
  const result = { operation_id: operationId, state: 'completed' };
  await exercise([
    Response.json(preview()),
    () => delayed.promise,
    problem(401, 'SESSION_REQUIRED'),
    Response.json(result),
  ], async () => {
    const { identityApi } = await import('../src/shared/api/identity');
    const { browserSession, sessionEvents } = await import('../src/shared/api/session-store');
    const { hasDeletionReceiptFor } = await import('../src/shared/session/account-deletion-receipt');
    const { useAccountDeletion } = await import('../src/pages/personal-profile/model/use-account-deletion');
    const { useAccountDeletionReceipt } = await import('../src/pages/personal-profile/model/use-account-deletion-receipt');
    const profileScope = effectScope();
    const receiptScope = effectScope();
    browserSession!.replace(traveler);
    const dialog = profileScope.run(() => useAccountDeletion({
      profile: () => browserSession?.profile.value ?? undefined,
      showReceipt: () => assert.fail('The profile has been unmounted'),
    }))!;
    const expired = Promise.withResolvers<string>();
    function onExpired(event: Event) {
      assert.ok(event instanceof CustomEvent);
      expired.resolve(event.detail);
      profileScope.stop();
    }
    sessionEvents.addEventListener('expired', onExpired);
    try {
      await dialog.start();
      dialog.password.value = password;
      const confirmation = dialog.confirm();
      await assert.rejects(identityApi.overview(new AbortController().signal), { code: 'SESSION_REQUIRED' });
      assert.equal(await expired.promise, traveler.id);
      assert.ok(hasDeletionReceiptFor(traveler.id));
      assert.equal(hasDeletionReceiptFor(otherTraveler.id), false);
      delayed.resolve(Response.json(result));
      await confirmation;
      const receipt = receiptScope.run(useAccountDeletionReceipt)!;
      await receipt.refresh();
      assert.equal(receipt.state.value, 'completed');
    }
    finally {
      sessionEvents.removeEventListener('expired', onExpired);
      profileScope.stop();
      receiptScope.stop();
    }
  });
});

it('reads the private receipt without cookies and leaves a newer account intact', async () => {
  await exercise([
    Response.json({ operation_id: operationId, state: 'processing' }),
    Response.json({ operation_id: operationId, state: 'completed' }),
  ], async ({ calls }) => {
    const { browserSession } = await import('../src/shared/api/session-store');
    const { storeDeletionReceipt } = await import('../src/shared/session/account-deletion-receipt');
    const { useAccountDeletionReceipt } = await import('../src/pages/personal-profile/model/use-account-deletion-receipt');
    browserSession!.replace(traveler);
    storeDeletionReceipt({
      ownerId: traveler.id,
      key: crypto.randomUUID(),
      preview: preview(),
      phase: 'submitted',
    });
    const scope = effectScope();
    const receipt = scope.run(useAccountDeletionReceipt)!;
    try {
      await receipt.refresh();
      assert.equal(receipt.state.value, 'processing');
      assert.equal(browserSession?.profile.value?.id, traveler.id);
      browserSession!.replace(otherTraveler);
      await receipt.refresh();
      assert.equal(receipt.state.value, 'completed');
      assert.equal(receipt.count.value, 2);
      assert.equal(browserSession?.profile.value?.id, otherTraveler.id);
      for (const { url, init } of calls) {
        assert.equal(url, '/api/v1/account-deletion/status');
        assert.equal(init?.credentials, 'omit');
        assert.equal(init?.cache, 'no-store');
        assert.equal(new Headers(init?.headers).has('x-csrf-token'), false);
        assert.equal(init?.body, JSON.stringify({ operation_id: operationId, status_token: statusToken }));
      }
    }
    finally {
      scope.stop();
    }
  });
});
