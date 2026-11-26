import {
  createHash,
  randomUUID,
} from 'node:crypto';
import {
  expect,
  it,
} from 'vitest';
import { FeedEngagement } from '../src/social/feed-engagement.js';
import { FeedMediaRetention } from '../src/social/feed-media-retention.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import type { Actor } from './geo-http-fixture.js';
import {
  actor,
  json,
  moderator,
  owner,
  send,
  server,
  visitor,
} from './geo-http-fixture.js';
import { tripCover } from './trip-cover-fixture.js';

type Media = { id: string; url: string };
type Photo = Media & { focus_x: number; focus_y: number };
type Post = { id: string; photos: Photo[]; text: string };
type Comment = {
  id: string;
  author: { id: string };
  text: string;
  parent_id: string | null;
  reply_to_id: string | null;
  reply_to_author?: { id: string };
};
type Story = { id: string; media: Media; seen: boolean; published_at: string; expires_at: string };
type StoryPage = { viewer_id: string; items: { organizer: { id: string }; frames: Story[] }[] };

async function upload(publisher: Actor, format: 'jpeg' | 'png' | 'webp', key = randomUUID()) {
  const body = await tripCover(format);
  const media = await json<Media>(await send('POST', '/feed/media', publisher, body, { key }), 201);
  expect(media.url).toBe('/api/v1/feed/media/' + media.id);
  return { ...media, body, key };
}

async function connect(publisher: Actor, friend: Actor) {
  await json(await send('PUT', '/me/friend-requests/with/' + friend.id, publisher), 200);
  const requests = await json<{ items: { request_id: string }[] }>(await send('GET', '/me/friends?kind=incoming', friend), 200);
  expect((await send('POST', '/me/friend-requests/' + requests.items[0]!.request_id + '/accept', friend)).status).toBe(204);
}

async function verifyMedia(media: Media & { body: { content_type: string; data_base64: string } }, viewer: Actor) {
  const response = await send('GET', '/feed/media/' + media.id, viewer);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')).toContain('Cookie');
  expect(response.headers.get('content-type')).toBe(media.body.content_type);
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  expect(Buffer.from(await response.arrayBuffer()).toString('base64')).toBe(media.body.data_base64);
}

it('uploads exact originals and revalidates private post media and engagement after friendship and visibility changes', async () => {
  const publisher = await actor();
  const friend = await actor();
  const first = await upload(publisher, 'webp');
  const second = await upload(publisher, 'png');
  const firstPath = '/feed/media/' + first.id;
  expect((await send('GET', firstPath, visitor)).status).toBe(404);
  expect((await send('GET', firstPath)).status).toBe(401);
  await verifyMedia(first, publisher);
  const repeatUpload = await json<Media>(await send('POST', '/feed/media', publisher, first.body, { key: first.key }), 201);
  expect(repeatUpload.id).toBe(first.id);
  const body = { text: '', audience: 'friends', photos: [{ media_id: first.id }, { media_id: second.id }] };
  const key = randomUUID();
  const post = await json<Post>(await send('POST', '/feed/posts', publisher, body, { key }), 201);
  expect(post.photos.map(photo => photo.id)).toEqual([first.id, second.id]);
  expect((await json<Post>(await send('POST', '/feed/posts', publisher, body, { key }), 201)).id).toBe(post.id);
  const postPath = '/feed/posts/' + post.id;
  const likePath = '/feed/entries/post/' + post.id + '/like';
  expect((await send('GET', firstPath, friend)).status).toBe(404);
  expect((await send('PUT', likePath, friend)).status).toBe(404);
  await connect(publisher, friend);
  await verifyMedia(first, friend);
  expect((await send('PUT', likePath, friend)).status).toBe(200);
  expect((await send('GET', firstPath, visitor)).status).toBe(404);
  expect((await send('PATCH', postPath, friend, body)).status).toBe(404);
  await server.app.get(SocialDatabase).transaction(client => client.query(
    `UPDATE social.friendships SET ended_at = clock_timestamp()
     WHERE (first_user_id, second_user_id) = (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid))`,
    [publisher.id, friend.id],
  ));
  expect((await send('GET', firstPath, friend)).status).toBe(404);
  expect((await send('PUT', likePath, friend)).status).toBe(404);
  await connect(friend, publisher);
  const foreign = await upload(visitor, 'jpeg');
  expect((await send('PATCH', postPath, publisher, { ...body, photos: [{ media_id: foreign.id }] })).status).toBe(404);
  await verifyMedia(first, friend);
  const publicBody = { text: 'Утро у реки', audience: 'world', photos: [
    { media_id: second.id, focus_x: 20, focus_y: 80 },
    { media_id: first.id },
  ] };
  const publicPost = await json<Post>(await send('PATCH', postPath, publisher, publicBody), 200);
  expect(publicPost.photos).toMatchObject([{ id: second.id, focus_x: 20, focus_y: 80 }, { id: first.id }]);
  await verifyMedia(first, visitor);
  const revised = await json<Post>(await send('PATCH', postPath, publisher, {
    ...publicBody,
    photos: [{ media_id: second.id }],
  }), 200);
  expect(revised.photos.map(photo => photo.id)).toEqual([second.id]);
  expect((await send('GET', firstPath, publisher)).status).toBe(404);
  expect((await send('DELETE', postPath, publisher)).status).toBe(204);
  expect((await send('GET', '/feed/media/' + second.id, visitor)).status).toBe(404);
  expect((await send('PUT', likePath, friend)).status).toBe(404);
});

it('deduplicates views and likes and supports threaded, paginated comments with current metrics', async () => {
  const post = await json<Post>(await send('POST', '/feed/posts', owner, { text: 'Тропа у берега', audience: 'world', photos: [] }), 201);
  const path = '/feed/entries/post/' + post.id;
  const duplicateViews = await Promise.all([
    send('POST', path + '/views', visitor),
    send('POST', path + '/views', visitor),
  ]);
  for (const response of duplicateViews) {
    expect(await json(response, 200)).toMatchObject({ views: 1 });
  }
  expect(await json(await send('POST', path + '/views', moderator), 200)).toMatchObject({ views: 2 });
  expect(await json(await send('PUT', path + '/like', visitor), 200)).toMatchObject({ likes: 1, liked: true });
  expect(await json(await send('PUT', path + '/like', visitor), 200)).toMatchObject({ likes: 1, liked: true });
  expect(await json(await send('DELETE', path + '/like', visitor), 200)).toMatchObject({ likes: 0, liked: false });
  expect(await json(await send('PUT', path + '/like', owner), 200)).toMatchObject({ likes: 1, liked: true });
  const key = randomUUID();
  const comment = await json<Comment>(await send('POST', path + '/comments', visitor, { text: 'Можно пройти пешком?' }, { key }), 201);
  expect(comment).toMatchObject({ parent_id: null, reply_to_id: null, author: { id: visitor.id } });
  const duplicate = await json<Comment>(await send('POST', path + '/comments', visitor, { text: 'Можно пройти пешком?' }, { key }), 201);
  expect(duplicate.id).toBe(comment.id);
  const reply = await json<Comment>(await send('POST', path + '/comments', owner, { text: 'Да, тропа есть.', parent_id: comment.id }), 201);
  const nested = await json<Comment>(await send('POST', path + '/comments', moderator, { text: 'Проверено.', parent_id: reply.id }), 201);
  expect(nested).toMatchObject({ parent_id: comment.id, reply_to_id: reply.id, reply_to_author: { id: owner.id } });
  const first = await json<{ items: Comment[]; next_cursor: string }>(await send('GET', path + '/comments?limit=1', owner), 200);
  expect(first.items.map(item => item.id)).toEqual([comment.id]);
  expect((await send('GET', path + '/comments?cursor=' + first.next_cursor, visitor)).status).toBe(400);
  const next = await json<{ items: Comment[]; next_cursor: null }>(await send('GET', path + '/comments?cursor=' + first.next_cursor, owner), 200);
  expect(next.items.map(item => item.id)).toEqual([reply.id, nested.id]);
  expect(next.next_cursor).toBeNull();
  const commentPath = path + '/comments/' + reply.id;
  expect(await json(await send('PUT', commentPath + '/like', visitor), 200)).toEqual({ likes: 1, liked: true });
  expect(await json(await send('PUT', commentPath + '/like', visitor), 200)).toEqual({ likes: 1, liked: true });
  expect(await json(await send('DELETE', commentPath + '/like', visitor), 200)).toEqual({ likes: 0, liked: false });
  expect((await send('PATCH', commentPath, moderator, { text: 'Чужая правка.' })).status).toBe(404);
  expect(await json(await send('PATCH', commentPath, owner, { text: 'Да, вдоль воды.' }), 200)).toMatchObject({ text: 'Да, вдоль воды.' });
  expect((await send('DELETE', commentPath, owner)).status).toBe(204);
  expect((await send('POST', path + '/reports', visitor, { reason: 'На проверку' })).status).toBe(204);
  expect((await send('POST', path + '/reports', visitor, { reason: 'На проверку' })).status).toBe(204);
  const reaction = await json(await send('POST', path + '/views', visitor), 200);
  expect(reaction).toEqual({
    views: 2,
    likes: 1,
    comments: 2,
    liked: false,
  });
  const engagement = server.app.get(FeedEngagement);
  const scores = await engagement.rankedTargets();
  expect(scores).toContainEqual({ kind: 'post', id: post.id, score: 27 });
});

it('keeps one lifetime view for the same account across dates and feed tabs', async () => {
  const publisher = await actor();
  const follower = await actor();
  await connect(publisher, follower);
  const post = await json<Post>(await send('POST', '/feed/posts', publisher, { text: 'Хроника дороги', audience: 'world', photos: [] }), 201);
  const viewerKey = createHash('sha256').update(['feed-viewer', 'post', post.id, follower.id].join(':')).digest('hex');
  await server.app.get(SocialDatabase).transaction(client => client.query(
    `INSERT INTO social.feed_entry_unique_views (entry_kind, entry_id, viewer_key, first_viewed_at)
     VALUES ('post', $1, $2, clock_timestamp() - interval '2 days')`, [post.id, viewerKey],
  ));
  const path = '/feed/entries/post/' + post.id + '/views';
  expect(await json(await send('POST', path, follower), 200)).toMatchObject({ views: 1 });
  for (const audience of ['friends', 'world']) {
    const feed = await json<{ items: { id: string; metrics: { views: number } }[] }>(
      await send('GET', '/feed?audience=' + audience + '&limit=50', follower), 200,
    );
    expect(feed.items.find(item => item.id === post.id)?.metrics.views).toBe(1);
  }
  expect(await json(await send('POST', path, publisher), 200)).toMatchObject({ views: 2 });
  expect(await json(await send('POST', path, follower), 200)).toMatchObject({ views: 2 });
});

it('groups batches by author in publish order and protects originals and seen state', async () => {
  const publisher = await actor();
  const friend = await actor();
  await connect(publisher, friend);
  const photos = await Promise.all([upload(publisher, 'png'), upload(publisher, 'jpeg'), upload(publisher, 'webp')]);
  const key = randomUUID();
  const body = { audience: 'friends', caption: 'Утро в лесу', media_ids: photos.slice(0, 2).map(photo => photo.id) };
  const batch = await json<{ items: Story[] }>(await send('POST', '/feed/stories', publisher, body, { key }), 201);
  expect(batch.items.map(frame => frame.media.id)).toEqual(body.media_ids);
  expect(await json(await send('POST', '/feed/stories', publisher, body, { key }), 201)).toEqual(batch);
  const second = await json<{ items: Story[] }>(await send('POST', '/feed/stories', publisher, {
    ...body,
    caption: 'У реки',
    media_ids: [photos[2]!.id],
  }), 201);
  const [firstFrame, secondFrame] = batch.items;
  expect(Date.parse(firstFrame!.expires_at) - Date.parse(firstFrame!.published_at)).toBe(86_400_000);
  const stories = await json<StoryPage>(await send('GET', '/feed/stories?audience=friends', friend), 200);
  expect(stories.viewer_id).toBe(friend.id);
  expect(stories.items.find(group => group.organizer.id === publisher.id)?.frames.map(frame => frame.id))
    .toEqual([firstFrame!.id, secondFrame!.id, second.items[0]!.id]);
  const world = await json<StoryPage>(await send('GET', '/feed/stories?audience=world', friend), 200);
  expect(world.items.some(group => group.organizer.id === publisher.id)).toBe(false);
  await verifyMedia(photos[0]!, friend);
  expect((await send('GET', '/feed/media/' + photos[0]!.id, visitor)).status).toBe(404);
  const seen = '/feed/stories/' + firstFrame!.id + '/seen';
  expect((await send('PUT', seen, visitor)).status).toBe(404);
  expect((await send('PUT', seen, friend)).status).toBe(204);
  expect((await send('PUT', seen, friend)).status).toBe(204);
  const recorded = await server.app.get(SocialDatabase).transaction(client =>
    client.query('SELECT frame_id FROM social.feed_story_seen WHERE frame_id = $1 AND viewer_id = $2', [firstFrame!.id, friend.id]));
  expect(recorded.rowCount).toBe(1);
  const viewed = await json<StoryPage>(await send('GET', '/feed/stories?audience=friends', friend), 200);
  expect(viewed.items.find(group => group.organizer.id === publisher.id)?.frames.map(frame => frame.seen)).toEqual([true, false, false]);
  expect((await send('DELETE', '/feed/stories/' + firstFrame!.id, friend)).status).toBe(404);
  expect((await send('DELETE', '/feed/stories/' + firstFrame!.id, publisher)).status).toBe(204);
  expect((await send('GET', '/feed/media/' + photos[0]!.id, friend)).status).toBe(404);
  expect((await send('PUT', seen, friend)).status).toBe(404);
});

it('rejects expired story access and removes expired originals and abandoned uploads', async () => {
  const image = await tripCover('png');
  const database = server.app.get(SocialDatabase);
  const [expired] = await database.transaction(async (client) => {
    const { rows } = await client.query<{ id: string; story_id: string }>(
      `WITH instant AS (SELECT clock_timestamp() - interval '25 hours' AS ts),
       batch AS (
         INSERT INTO social.feed_story_batches (author_id, audience, caption, published_at, expires_at)
         SELECT $1, 'world', 'Вчера у озера', ts, ts + interval '24 hours' FROM instant RETURNING id
       ), frame AS (
         INSERT INTO social.feed_story_frames (batch_id, position) SELECT id, 1 FROM batch RETURNING id
       )
       INSERT INTO social.feed_media (owner_id, content_type, bytes, story_id, fingerprint)
       SELECT $1, $2, $3, frame.id, 'expired-fixture' FROM frame RETURNING id, story_id`,
      [owner.id, image.content_type, Buffer.from(image.data_base64, 'base64')],
    );
    return rows;
  });
  const pending = await database.transaction(async client => (await client.query<{ id: string }>(
    `INSERT INTO social.feed_media (owner_id, content_type, bytes, uploaded_at, fingerprint)
     SELECT $1, $2, $3, statement_timestamp() - interval '2 hours', 'pending-fixture' RETURNING id`,
    [owner.id, image.content_type, Buffer.from(image.data_base64, 'base64')],
  )).rows[0]!.id);
  const page = await json<StoryPage>(await send('GET', '/feed/stories?audience=world', owner), 200);
  expect(page.items.flatMap(group => group.frames).some(frame => frame.id === expired!.story_id)).toBe(false);
  expect((await send('GET', '/feed/media/' + expired!.id, owner)).status).toBe(404);
  expect((await send('PUT', '/feed/stories/' + expired!.story_id + '/seen', owner)).status).toBe(404);
  expect(await server.app.get(FeedMediaRetention).prune()).toBeGreaterThanOrEqual(2);
  const remaining = await database.transaction(client =>
    client.query('SELECT id FROM social.feed_media WHERE id = ANY($1::uuid[])', [[pending, expired!.id]]));
  expect(remaining.rowCount).toBe(0);
});
