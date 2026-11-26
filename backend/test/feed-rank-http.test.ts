import { randomUUID } from 'node:crypto';
import process from 'node:process';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { FeedContent } from '../src/social/feed-content.js';
import { FeedEngagement } from '../src/social/feed-engagement.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import { feedInput } from '../src/publication/feed-input.js';
import {
  json,
  moderator,
  owner,
  send,
  server,
  start,
  visitor,
} from './geo-http-fixture.js';

type Post = { id: string; text: string };
type Page = { items: Post[]; next_cursor: string | null };

function world(text: string) {
  return { audience: 'world', photos: [], text };
}

async function post(text: string) {
  return json<Post>(await send('POST', '/feed/posts', owner, world(text)), 201);
}

async function score(id: string, comments: number) {
  for (let index = 0; index < comments; index++) {
    await json(await send('POST', '/feed/entries/post/' + id + '/comments', moderator, { text: 'Отклик ' + index }), 201);
  }
}

it('uses the same ranked order on another BFF until a fresh read and skips newly private posts', async () => {
  const first = await post('Поездка с большим обсуждением');
  const second = await post('Обсуждение на втором месте');
  const third = await post('Свежая запись друзей у озера');
  await Promise.all([score(first.id, 7), score(second.id, 6), score(third.id, 5)]);
  const path = '/feed?audience=world&limit=1';
  const initial = await json<Page>(await send('GET', path, visitor), 200);
  expect(initial.items[0]?.id).toBe(first.id);
  expect(initial.next_cursor).toBeTruthy();

  const replica = await start(process.env.TROPIO_GEO_TEST_DATABASE_URL!, process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
    process.env.TROPIO_TRAVEL_TEST_DATABASE_URL!);
  await score(third.id, 3);
  const fresh = await json<Page>(await send('GET', path, visitor, undefined, { server: replica }), 200);
  expect(fresh.items[0]?.id).toBe(third.id);
  const continuation = path + '&cursor=' + initial.next_cursor;
  const frozen = await json<Page>(await send('GET', continuation, visitor, undefined, { server: replica }), 200);
  expect(frozen.items[0]?.id).toBe(second.id);
  await json(await send('PATCH', '/feed/posts/' + second.id, owner, { ...world(second.text), audience: 'friends' }), 200);
  const limited = await json<Page>(await send('GET', continuation, visitor, undefined, { server: replica }), 200);
  expect(limited.items[0]?.id).toBe(third.id);
  expect((await send('GET', continuation, moderator, undefined, { server: replica })).status).toBe(400);
});

it('uses current post visibility and text after enrichment starts', async () => {
  const hidden = await post('Черновик, который уберут из общей ленты');
  const revised = await post('Старый текст записи');
  const content = server.app.get(FeedContent);
  const engagement = server.app.get(FeedEngagement);
  const metrics = engagement.metrics.bind(engagement);
  const enrich = vi.spyOn(engagement, 'metrics').mockImplementationOnce(async (viewerId, targets) => {
    const result = await metrics(viewerId, targets);
    expect(targets.map(target => target.id)).toEqual(expect.arrayContaining([hidden.id, revised.id]));
    await Promise.all([
      content.updatePost(owner.id, hidden.id, { ...world(hidden.text), audience: 'friends' }),
      content.updatePost(owner.id, revised.id, { ...world('Обновлённый текст записи'), audience: 'world' }),
    ]);
    return result;
  });
  try {
    const result = await json<Page>(await send('GET', '/feed?audience=world&limit=50', visitor), 200);
    expect(result.items.some(item => item.id === hidden.id)).toBe(false);
    expect(result.items.find(item => item.id === revised.id)?.text).toBe('Обновлённый текст записи');
  }
  finally {
    enrich.mockRestore();
  }
});

it('rejects a cursor once its database expiration has passed', async () => {
  const time = '2026-01-01T00:00:00.000001Z';
  const snapshotId = await server.app.get(SocialDatabase).transaction(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO social.feed_rank_snapshots (viewer_id, as_of, expires_at, refs)
       VALUES ($1, $2, statement_timestamp() - interval '1 second', '[]') RETURNING id`,
      [visitor.id, time],
    );
    return rows[0]!.id;
  });
  const input = feedInput({ audience: 'world' }, visitor.id);
  const cursor = input.encode({ id: randomUUID(), published_at: time }, snapshotId, time);
  const response = await json<{ code: string }>(await send('GET', '/feed?audience=world&cursor=' + cursor, visitor), 400);
  expect(response.code).toBe('INVALID_REQUEST');
});
