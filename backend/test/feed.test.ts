import type { NestNodeApplication } from '@nestjs/platform-node';
import {
  afterAll,
  afterEach,
  beforeAll,
  expect,
  it,
  vi,
} from 'vitest';
import { createApplication } from '../src/create-application.js';
import { BffProblem } from '../src/http/bff-problem.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { FeedTimeline } from '../src/profile/feed-timeline.js';
import { CatalogService } from '../src/publication/catalog.service.js';
import { feedInput } from '../src/publication/feed-input.js';
import { FeedEntryReports } from '../src/social/feed-entry-reports.js';
import { SocialFriendships } from '../src/social/friendships.js';

let app: NestNodeApplication | undefined;
let endpoint: string;
const viewerId = '11111111-1111-4111-8111-111111111111';
const friendId = '22222222-2222-4222-8222-222222222222';
const tripId = '33333333-3333-4333-8333-333333333333';
const publicationId = '44444444-4444-4444-8444-444444444444';
const publicationTime = '2026-11-26T13:00:00.123456Z';
const cookie = 'tropio_session=' + 'a'.repeat(43);

beforeAll(async () => {
  app = await createApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  endpoint = await app.getUrl();
});

afterAll(async () => {
  await app?.close();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function request(query: string) {
  return fetch(`${endpoint}/api/v1/feed?${query}`, { headers: { cookie } });
}

it('requires a session even for the world feed', async () => {
  const response = await fetch(`${endpoint}/api/v1/feed?audience=world`);
  expect(response.status).toBe(401);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(response.headers.get('content-type')).toMatch(/^application\/problem\+json/);
  expect(await response.json()).toMatchObject({ code: 'SESSION_REQUIRED' });
});

it('preserves microseconds and ties a feed cursor to the viewer and audience', () => {
  const position = { id: tripId, published_at: publicationTime };
  const cursor = feedInput({ audience: 'friends' }, viewerId).encode(position);
  expect(feedInput({ audience: 'friends', cursor, limit: '1' }, viewerId).after).toEqual(position);
  expect(() => feedInput({ audience: 'world', cursor }, viewerId)).toThrow('INVALID_REQUEST');
  expect(() => feedInput({ audience: 'friends', cursor }, friendId)).toThrow('INVALID_REQUEST');
});

it('does not return an author when the friendship ends during the request', async () => {
  vi.spyOn(app!.get(CatalogService), 'withStableAuthorVisibility').mockImplementation(read => read());
  const identity = vi.spyOn(app!.get(IdentityService), 'authenticate').mockResolvedValue(viewerId);
  vi.spyOn(app!.get(SocialFriendships), 'activeFriendIds').mockResolvedValueOnce([friendId]).mockResolvedValue([]);
  vi.spyOn(app!.get(IdentityService), 'markSessionActive').mockResolvedValue();
  vi.spyOn(app!.get(IdentityService), 'activeTravelers').mockResolvedValue(new Set());
  const catalog = vi.spyOn(app!.get(FeedTimeline), 'list').mockResolvedValueOnce({
    items: [{
      id: tripId,
      kind: 'trip',
      audience: 'world',
      text: '',
      photos: [],
      published_at: publicationTime,
      organizer: { id: friendId, display_name: 'Путешественник', avatar: null },
      metrics: {
        views: 0,
        likes: 0,
        comments: 0,
        liked: false,
      },
      trip: {
        trip_id: tripId,
        publication_id: publicationId,
        title: 'Томь',
        start_date: null,
        end_date: null,
        difficulty: null,
        trip_type: 'foot',
        cover_id: null,
        confirmed_participants: 0,
        completed: false,
      },
    }],
    next_cursor: null,
  }).mockResolvedValue({ items: [], next_cursor: null });

  const response = await request('audience=friends');
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toBe('Cookie');
  expect(await response.json()).toEqual({ viewer_id: viewerId, items: [], next_cursor: null });
  expect(catalog).toHaveBeenNthCalledWith(1, expect.objectContaining({ audience: 'friends' }), viewerId, [viewerId, friendId]);
  expect(catalog).toHaveBeenNthCalledWith(2, expect.objectContaining({ audience: 'friends' }), viewerId, [viewerId]);
  expect(identity).toHaveBeenCalledTimes(2);
});

it('rejects malformed input and maps an unavailable catalogue to a BFF problem', async () => {
  vi.spyOn(app!.get(CatalogService), 'withStableAuthorVisibility').mockImplementation(read => read());
  vi.spyOn(app!.get(IdentityService), 'authenticate').mockResolvedValue(viewerId);
  vi.spyOn(app!.get(IdentityService), 'markSessionActive').mockResolvedValue();
  vi.spyOn(app!.get(FeedTimeline), 'list').mockRejectedValue(new BffProblem('DEPENDENCY_UNAVAILABLE'));
  const malformed = await request('audience=world&cursor=invalid!');
  expect(malformed.status).toBe(400);
  expect(await malformed.json()).toMatchObject({ code: 'INVALID_REQUEST' });
  const unavailable = await request('audience=world');
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
});

it('drops travel media when the visibility check repeats after the original bytes were loaded', async () => {
  const catalog = app!.get(CatalogService);
  vi.spyOn(app!.get(IdentityService), 'authenticate').mockResolvedValue(viewerId);
  vi.spyOn(app!.get(FeedEntryReports), 'hidden').mockResolvedValue(false);
  vi.spyOn(catalog, 'withStableAuthorVisibility').mockImplementation(async (read) => {
    await read();
    return read();
  });
  const image = vi.spyOn(catalog, 'feedImage')
    .mockResolvedValueOnce({ bytes: Buffer.from('initial photo'), contentType: 'image/png' })
    .mockRejectedValueOnce(new BffProblem('NOT_FOUND'));

  const response = await fetch(`${endpoint}/api/v1/feed/travel-media/${tripId}/${publicationId}`, { headers: { cookie } });
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ code: 'NOT_FOUND' });
  expect(image).toHaveBeenCalledTimes(2);
});
