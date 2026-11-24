import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import { friendshipApi } from '../src/shared/api/friendship';
import { IdentityResponseError } from '../src/shared/api/identity';

afterEach(() => vi.unstubAllGlobals());

it('reads pending requests by direction and cursor with the current session', async () => {
  const page = { viewer_id: '549502be-2927-4a52-a1f8-272836a0413a', items: [], next_cursor: null };
  const fetch = vi.fn().mockResolvedValue(Response.json(page));
  vi.stubGlobal('fetch', fetch);
  const { signal } = new AbortController();
  const cursor = 'dfa44e21-dd34-4c96-89f4-2b3c50bdd428';
  await expect(friendshipApi.list('incoming', cursor, signal)).resolves.toEqual(page);
  expect(fetch).toHaveBeenCalledWith('/api/v1/me/friends?kind=incoming&cursor=' + cursor, expect.objectContaining({
    method: 'GET',
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
  }));
});

it('sends a friendship command with a stable key and returns the current relationship', async () => {
  const state = { viewer_id: '549502be-2927-4a52-a1f8-272836a0413a', state: 'incoming' };
  const fetch = vi.fn().mockResolvedValue(Response.json(state));
  vi.stubGlobal('fetch', fetch);
  const { signal } = new AbortController();
  const targetId = 'dfa44e21-dd34-4c96-89f4-2b3c50bdd428';
  const key = '227c3468-c503-4eb8-93d2-136a9576f95a';
  await expect(friendshipApi.send(targetId, 'csrf', key, signal)).resolves.toEqual(state);
  expect(fetch).toHaveBeenCalledWith('/api/v1/me/friend-requests/with/' + targetId, expect.objectContaining({
    method: 'PUT',
    signal,
  }));
  expect(fetch.mock.calls[0]![1].headers.get('x-csrf-token')).toBe('csrf');
  expect(fetch.mock.calls[0]![1].headers.get('idempotency-key')).toBe(key);
});

it('distinguishes a handled request from a successful empty mutation response', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ code: 'FRIEND_REQUEST_ALREADY_HANDLED' }, { status: 409 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetch);
  const { signal } = new AbortController();
  const requestId = 'dfa44e21-dd34-4c96-89f4-2b3c50bdd428';
  await expect(friendshipApi.respond(requestId, 'revoke', 'csrf', signal)).rejects.toEqual(
    new IdentityResponseError(409, 'FRIEND_REQUEST_ALREADY_HANDLED'),
  );
  await expect(friendshipApi.respond(requestId, 'revoke', 'csrf', signal)).resolves.toBeUndefined();
  expect(fetch).toHaveBeenLastCalledWith('/api/v1/me/friend-requests/' + requestId + '/revoke', expect.objectContaining({
    method: 'POST',
    signal,
  }));
});
