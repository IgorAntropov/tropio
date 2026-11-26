import {
  afterEach,
  expect,
  it,
  vi,
} from 'vitest';
import { feedApi } from '../src/shared/api/feed';
import { IdentityResponseError } from '../src/shared/api/identity';

afterEach(() => vi.unstubAllGlobals());

it('reads the selected audience and cursor with the current session', async () => {
  const page = { viewer_id: '549502be-2927-4a52-a1f8-272836a0413a', items: [], next_cursor: null };
  const fetch = vi.fn().mockResolvedValue(Response.json(page));
  vi.stubGlobal('fetch', fetch);
  const { signal } = new AbortController();
  await expect(feedApi.list('world', 'example-cursor', signal)).resolves.toEqual(page);
  expect(fetch).toHaveBeenCalledWith('/api/v1/feed?audience=world&cursor=example-cursor', expect.objectContaining({
    method: 'GET',
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
  }));
});

it('preserves the BFF reason for a feed request failure', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ code: 'DEPENDENCY_UNAVAILABLE' }, { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  const { signal } = new AbortController();
  await expect(feedApi.list('friends', undefined, signal)).rejects.toEqual(new IdentityResponseError(503, 'DEPENDENCY_UNAVAILABLE'));
  expect(fetch).toHaveBeenCalledWith('/api/v1/feed?audience=friends', expect.objectContaining({ signal }));
});
