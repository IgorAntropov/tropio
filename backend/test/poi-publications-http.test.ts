import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { GeoAccess } from '../src/geo/geo-access.js';
import { GeoDatabase } from '../src/geo/geo-database.js';
import { PoiAuthorWithdrawals } from '../src/geo/pois/poi-author-withdrawals.js';
import {
  actor,
  approve,
  categoryId,
  geoPool,
  identityPool,
  json,
  moderator,
  owner,
  routePath,
  send,
  server,
  trip,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
  Position,
  Route,
} from './geo-http-fixture.js';
import { tripCover } from './trip-cover-fixture.js';

type Publication = {
  poi_id: string;
  workflow_revision_id: string;
  state: string;
  draft: {
    name: string;
    description: string | null;
    position: Position;
    media: { media_id: string; href: string }[];
  };
  has_publication: boolean;
  reason: string | null;
  duplicate_reason: string | null;
};
type Showcase = {
  items: (Poi & { category_label: string; cover?: { media_id: string; href: string } })[];
  next_cursor: string | null;
  total: number;
};

const position = { lon: 74.4, lat: 54.2 };
const path = (poiId: string) => `/pois/${poiId}/publication`;
const composeSqlPath = '../migrations/compose-sql.mjs';
const fixtureUuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u;

function deferredSignal() {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function draftBody(name: string, point = position) {
  return {
    name,
    category_id: categoryId,
    description: 'Проверенная достопримечательность на природе',
    position: point,
  };
}

async function newDraft(name: string, point = position, as = owner) {
  const body = draftBody(name, point);
  const poi = await json<Poi>(await send('POST', '/pois', as, { ...body, visibility: 'private' }), 201);
  const draft = await save(poi.poi_id, name, null, point, as);
  return { poi, draft };
}

async function save(poiId: string, name: string, revision: string | null, point = position, as = owner) {
  return json<Publication>(await send('PUT', path(poiId), as, {
    ...draftBody(name, point),
    workflow_revision_id: revision,
  }), 200);
}

async function submit(item: Publication, confirmation?: { review_token: string; reason?: string }) {
  return json<Publication>(await send('POST', `${path(item.poi_id)}/submit`, owner, {
    workflow_revision_id: item.workflow_revision_id,
    ...(confirmation ? { duplicate_confirmation: confirmation } : {}),
  }), 200);
}

async function decide(item: Publication, decision: 'approved' | 'rejected' = 'approved', as: Actor = moderator, reason?: string) {
  return json<Publication>(await send('POST', `${path(item.poi_id)}/decide`, as, {
    workflow_revision_id: item.workflow_revision_id,
    decision,
    ...(reason ? { reason } : {}),
  }), 200);
}

async function readPublicPoi(poiId: string, status = 200) {
  return json<Poi & { position: Position; author_user_id?: string }>(await send('GET', `/pois/${poiId}?scope=global`), status);
}

it('keeps draft content private and exposes only the approved card with its author in global search and author listing', async () => {
  const { poi, draft } = await newDraft('Путевая башня');
  await readPublicPoi(poi.poi_id, 404);
  expect((await send('GET', path(poi.poi_id), visitor)).status).toBe(404);
  expect((await send('GET', `${path(poi.poi_id)}?scope=moderation`, moderator)).status).toBe(404);
  expect((await send('GET', '/poi-publications?scope=moderation', visitor)).status).toBe(404);
  const pending = await submit(draft);
  expect(pending).toMatchObject({ state: 'pending', has_publication: false });
  const queue = await json<{ items: Publication[] }>(await send('GET', '/poi-publications?scope=moderation', moderator), 200);
  expect(queue.items).toContainEqual(expect.objectContaining({ poi_id: poi.poi_id, state: 'pending' }));
  expect((await send('POST', `${path(poi.poi_id)}/decide`, visitor, {
    workflow_revision_id: pending.workflow_revision_id,
    decision: 'approved',
  })).status).toBe(404);
  const published = await decide(pending);
  expect(published).toMatchObject({ state: 'published', has_publication: true });
  expect(await readPublicPoi(poi.poi_id)).toMatchObject({ name: 'Путевая башня', author_user_id: owner.id });
  const profile = await json<{ items: Poi[] }>(await send('GET', `/poi-publications/author/${owner.id}`), 200);
  expect(profile.items).toContainEqual(expect.objectContaining({ poi_id: poi.poi_id, author_user_id: owner.id }));
});

it('pages public author places in publication order and checks the public profile even on continuation', async () => {
  const author = await actor();
  const url = `/poi-publications/author/${author.id}?limit=1`;
  const read = (suffix = '', viewer?: Actor) => send('GET', url + suffix, viewer).then(response => json<Showcase>(response, 200));
  expect(await read()).toEqual({ items: [], next_cursor: null, total: 0 });

  async function publish(name: string, lon: number) {
    const point = { ...position, lon };
    const { poi, draft } = await newDraft(name, point, author);
    const pending = await json<Publication>(await send('POST', `${path(poi.poi_id)}/submit`, author, {
      workflow_revision_id: draft.workflow_revision_id,
    }), 200);
    return { point, entry: await decide(pending) };
  }

  const earlier = await publish('Старый каменный мост', 72.1);
  const later = await publish('Новая лесная башня', 72.2);
  await newDraft('Черновик у берега', { ...position, lon: 72.3 }, author);
  const first = await read();
  expect(first).toMatchObject({
    items: [{ poi_id: later.entry.poi_id, category_label: expect.stringMatching(/\S/u) }],
    total: 2,
    next_cursor: expect.any(String),
  });
  expect(await read('', author)).toEqual(first);
  expect(await read('', visitor)).toEqual(first);

  const next = '&cursor=' + first.next_cursor;
  const revised = await save(earlier.entry.poi_id, 'Проверенное название моста', earlier.entry.workflow_revision_id, earlier.point, author);
  const pending = await json<Publication>(await send('POST', `${path(revised.poi_id)}/submit`, author, {
    workflow_revision_id: revised.workflow_revision_id,
  }), 200);
  await decide(pending);
  expect(await read()).toEqual(first);
  expect(await read(next)).toMatchObject({
    items: [{ poi_id: earlier.entry.poi_id, name: 'Проверенное название моста' }],
    total: 2,
    next_cursor: null,
  });
  const previous = Buffer.from(`author:${author.id}:${later.entry.poi_id}`).toString('base64url');
  expect((await send('GET', url + '&cursor=' + previous)).status).toBe(400);
  expect((await send('GET', `/poi-publications/author/${owner.id}?limit=1${next}`)).status).toBe(400);
  await json(await send('POST', `${path(later.entry.poi_id)}/withdraw`, author, {
    workflow_revision_id: later.entry.workflow_revision_id,
  }), 200);
  expect(await read(next)).toMatchObject({ items: [{ poi_id: earlier.entry.poi_id }], total: 1, next_cursor: null });
  expect(await read()).toMatchObject({ items: [{ poi_id: earlier.entry.poi_id }], total: 1, next_cursor: null });
  await identityPool.query('UPDATE identity.users SET status = \'blocked\' WHERE id = $1', [author.id]);
  expect((await send('GET', url)).status).toBe(404);
  expect((await send('GET', url + next, visitor)).status).toBe(404);
  expect((await send('GET', `/poi-publications/author/${randomUUID()}`)).status).toBe(404);
  await readPublicPoi(earlier.entry.poi_id);
}, 20_000);

it('preserves tied dates and the historical fallback across showcase cursors', async () => {
  const author = await actor();
  const { rows: [database] } = await geoPool.query<{ name: string }>('SELECT current_database() AS name');
  if (!database || !/^tropio_poi_publications_test_[0-9a-f]{16}$/u.test(database.name)
    || !fixtureUuid.test(author.id) || !fixtureUuid.test(categoryId)) {
    throw new Error('Showcase fixture requires the temporary POI publications database and valid UUIDs');
  }
  const { composeSql } = await import(composeSqlPath) as {
    composeSql(sql: string, options: { database: string; transaction: boolean }): string;
  };
  composeSql(`
DO $fixture$
DECLARE
    item record;
    revision uuid;
    point uuid;
BEGIN
    FOR item IN SELECT * FROM (VALUES
      ('b1400000-0000-4000-8000-000000000001'::uuid, 'Янтарная тропа', 1),
      ('b1400000-0000-4000-8000-000000000002', 'Алая тропа', 1),
      ('b1400000-0000-4000-8000-000000000003', 'Дубовая тропа', 1),
      ('b1400000-0000-4000-8000-000000000004', 'Ёлочная тропа', 2),
      ('b1400000-0000-4000-8000-000000000005', 'Берёзовая тропа', 2)
    ) AS places(id, label, version) LOOP
      revision := gen_random_uuid();
      point := gen_random_uuid();
      INSERT INTO geo.pois (id, author_user_id, head_revision_id) VALUES (item.id, '${author.id}', revision);
      INSERT INTO geo.poi_position_revisions (poi_id, id, geom)
      VALUES (item.id, point, public.ST_SetSRID(public.ST_MakePoint(74.4, 54.2), 4326));
      INSERT INTO geo.poi_revisions (poi_id, id, version, position_revision_id, approved_position_revision_id,
         category_id, name, source, visibility, moderation_status, created_at)
      VALUES (item.id, revision, item.version, point, point, '${categoryId}', item.label, 'test', 'global', 'approved', '2025-03-01 11:00:00+00');
      IF item.id >= 'b1400000-0000-4000-8000-000000000003'::uuid THEN
        INSERT INTO geo.poi_author_publication_facts (poi_id, author_id) VALUES (item.id, '${author.id}');
      END IF;
    END LOOP;
END;
$fixture$;
SET CONSTRAINTS ALL IMMEDIATE;
UPDATE geo.poi_author_publication_facts SET first_published_at = '2026-03-01 11:00:00.123456+00'
WHERE author_id = '${author.id}' AND poi_id IN (
  'b1400000-0000-4000-8000-000000000001', 'b1400000-0000-4000-8000-000000000002');
`, { database: database.name, transaction: true });

  const url = `/poi-publications/author/${author.id}?limit=1`;
  const expected = ['Янтарная тропа', 'Алая тропа', 'Дубовая тропа', 'Берёзовая тропа', 'Ёлочная тропа'];
  let cursor: string | null = null;
  for (const name of expected) {
    const response = await send('GET', cursor ? url + '&cursor=' + cursor : url);
    const page = await json<Showcase>(response, 200);
    expect(page.total).toBe(expected.length);
    expect(page.items.map(item => item.name)).toEqual([name]);
    cursor = page.next_cursor;
  }
  expect(cursor).toBeNull();
}, 20_000);

it('keeps the previous approved version through text moderation and supersedes only on approval', async () => {
  const { poi, draft } = await newDraft('Историческая арка', { ...position, lon: 75.1 });
  const published = await decide(await submit(draft));
  const point = draft.draft.position;
  const edited = await save(poi.poi_id, 'Переименованная арка', published.workflow_revision_id, point);
  const pending = await submit(edited);
  expect(pending.has_publication).toBe(true);
  expect(await readPublicPoi(poi.poi_id)).toMatchObject({ name: 'Историческая арка' });
  expect((await send('PATCH', `/pois/${poi.poi_id}`, owner, { poi_revision_id: poi.poi_revision_id, name: 'Обход черновика' })).status).toBe(409);
  expect((await send('POST', `${path(poi.poi_id)}/decide`, moderator, {
    workflow_revision_id: pending.workflow_revision_id,
    decision: 'rejected',
  })).status).toBe(400);
  const rejected = await decide(pending, 'rejected', moderator, 'Уточни название по надписи на арке');
  expect(rejected).toMatchObject({ reason: 'Уточни название по надписи на арке', has_publication: true });
  expect(await readPublicPoi(poi.poi_id)).toMatchObject({ name: 'Историческая арка' });
  const corrected = await save(poi.poi_id, 'Арка северного сквера', rejected.workflow_revision_id, point);
  const approved = await decide(await submit(corrected));
  expect(await readPublicPoi(poi.poi_id)).toMatchObject({ name: 'Арка северного сквера', position: point });
  const key = randomUUID();
  const request = { workflow_revision_id: approved.workflow_revision_id };
  const withdrawn = await json<Publication>(await send('POST', `${path(poi.poi_id)}/withdraw`, owner, request, { key }), 200);
  expect(withdrawn).toMatchObject({ state: 'draft', has_publication: false });
  expect(await json<Publication>(await send('POST', `${path(poi.poi_id)}/withdraw`, owner, request, { key }), 200)).toEqual(withdrawn);
  await readPublicPoi(poi.poi_id, 404);
});

it('retires the exact position revision on submission and does not restore dependent Geo routes after approval', async () => {
  const point = { ...position, lon: 76.2 };
  const { poi, draft } = await newDraft('Опора у лесного входа', point);
  const published = await decide(await submit(draft));
  const dependentTrip = await trip(owner);
  const route = routePath(dependentTrip);
  await json<Route>(await send('PUT', route, owner, {
    route_revision_id: null,
    points: [{ position: point, poi_id: poi.poi_id }, { position: { ...point, lon: point.lon + 0.02 } }],
    tracks: [{ build_mode: 'straight', transport_mode: 'foot' }],
  }), 200);
  const moved = { ...point, lon: point.lon + 0.03 };
  const edited = await save(poi.poi_id, draft.draft.name, published.workflow_revision_id, moved);
  expect(await readPublicPoi(poi.poi_id)).toMatchObject({ position: point });
  const pending = await submit(edited);
  const { rows: [head] } = await geoPool.query<{ lon: number; status: string }>(
    `SELECT public.ST_X(pos.geom) AS lon, r.moderation_status AS status
       FROM geo.pois p JOIN geo.poi_revisions r ON r.id = p.head_revision_id
       JOIN geo.poi_position_revisions pos ON pos.id = r.position_revision_id WHERE p.id = $1`, [poi.poi_id],
  );
  expect(head).toEqual({ lon: point.lon, status: 'pending' });
  await readPublicPoi(poi.poi_id, 404);
  expect(await json<Route>(await send('GET', route, owner), 200)).toMatchObject({ availability: 'geometry_restricted' });
  await decide(pending);
  expect(await readPublicPoi(poi.poi_id)).toMatchObject({ position: moved });
  expect(await json<Route>(await send('GET', route, owner), 200)).toMatchObject({ availability: 'geometry_restricted' });
});

it('checks new global duplicates during submission and preserves the explanation for the moderator', async () => {
  const name = 'Опора северного входа';
  const point = { ...position, lon: 77.3 };
  const { draft } = await newDraft(name, point);
  const matching = await json<Poi>(await send('POST', '/pois', visitor, { ...draftBody(name, point), visibility: 'global' }), 201);
  await approve(matching);
  const url = `${path(draft.poi_id)}/submit`;
  expect((await send('POST', url, owner, { workflow_revision_id: draft.workflow_revision_id })).status).toBe(409);
  const duplicates = await json<{ items: { kind: string; poi: Poi }[]; review_token: string }>(
    await send('POST', `${path(draft.poi_id)}/duplicate-check`, owner), 200,
  );
  expect(duplicates.items).toEqual([expect.objectContaining({ kind: 'likely', poi: expect.objectContaining({ poi_id: matching.poi_id }) })]);
  const pending = await submit(draft, { review_token: duplicates.review_token, reason: 'Разные опоры по сторонам входа' });
  expect(pending.duplicate_reason).toBe('Разные опоры по сторонам входа');
  expect(await json<Publication>(await send('GET', `${path(draft.poi_id)}?scope=moderation`, moderator), 200)).toEqual(pending);
});

it('reveals only approved photos, scopes pending previews and withdraws a published photo immediately', async () => {
  const point = { ...position, lon: 78.4 };
  const { poi, draft } = await newDraft('Поляна у каменного столба', point);
  const uploadPath = `${path(poi.poi_id)}/draft-media`;
  const body = await tripCover('png');
  const unsaved = await json<{ media_id: string; href: string }>(await send('POST', uploadPath, owner, body), 201);
  expect(await json(await send('GET', path(poi.poi_id), owner), 200)).toMatchObject({
    draft: { media: [] },
    unattached_media: [unsaved],
  });
  const removedUnsaved = await json(await send('DELETE', `${uploadPath}/${unsaved.media_id}`, owner, {
    workflow_revision_id: draft.workflow_revision_id,
  }), 200);
  expect(removedUnsaved).not.toHaveProperty('unattached_media');
  const { media_id: mediaId } = await json<{ media_id: string }>(await send('POST', uploadPath, owner, body), 201);
  const original = `/pois/${poi.poi_id}/media/${mediaId}`;
  const privatePhoto = `${uploadPath}/${mediaId}`;
  const review = `${privatePhoto}?scope=moderation`;
  expect((await send('GET', original)).status).toBe(404);
  expect((await send('GET', privatePhoto, owner)).status).toBe(200);
  expect((await send('GET', privatePhoto, visitor)).status).toBe(404);
  expect((await send('GET', review, moderator)).status).toBe(404);
  const withMedia = await json<Publication>(await send('PUT', path(poi.poi_id), owner, {
    ...draftBody(draft.draft.name, point),
    workflow_revision_id: draft.workflow_revision_id,
    media_ids: [mediaId],
  }), 200);
  const pending = await submit(withMedia);
  expect((await send('GET', original)).status).toBe(404);
  expect((await send('GET', review, moderator)).status).toBe(200);
  const published = await decide(pending);
  expect((await send('GET', review, moderator)).status).toBe(404);
  const mediaResponse = await send('GET', original);
  expect(mediaResponse.status).toBe(200);
  expect(mediaResponse.headers.get('content-type')).toBe('image/webp');
  expect((await readPublicPoi(poi.poi_id)).media).toEqual([{ media_id: mediaId, href: `/api/v1${original}` }]);
  const authorPlaces = async () => json<Showcase>(await send('GET', `/poi-publications/author/${owner.id}?limit=100`), 200);
  expect((await authorPlaces()).items.find(item => item.poi_id === poi.poi_id)?.cover)
    .toEqual({ media_id: mediaId, href: `/api/v1${original}` });
  const replacement = await json<{ media_id: string }>(await send('POST', uploadPath, owner, body), 201);
  const replacementPath = `/pois/${poi.poi_id}/media/${replacement.media_id}`;
  const revised = await json<Publication>(await send('PUT', path(poi.poi_id), owner, {
    ...draftBody(draft.draft.name, point),
    workflow_revision_id: published.workflow_revision_id,
    media_ids: [replacement.media_id],
  }), 200);
  const replacementPending = await submit(revised);
  expect((await send('GET', original)).status).toBe(200);
  expect((await send('GET', replacementPath)).status).toBe(404);
  const replaced = await decide(replacementPending);
  expect((await send('GET', original)).status).toBe(404);
  expect((await send('GET', replacementPath)).status).toBe(200);
  const withdrawn = await json<Publication>(await send('DELETE', `${uploadPath}/${replacement.media_id}`, owner, {
    workflow_revision_id: replaced.workflow_revision_id,
  }), 200);
  expect(withdrawn).toMatchObject({ has_publication: true, draft: { media: [] } });
  expect((await send('GET', original)).status).toBe(404);
  expect((await readPublicPoi(poi.poi_id)).media).toEqual([]);
  expect((await authorPlaces()).items.find(item => item.poi_id === poi.poi_id)).not.toHaveProperty('cover');
}, 20_000);

it('AT-54 closes public POI links, media, search and showcase when Geo withdraws an author', async () => {
  const author = await actor();
  const point = { ...position, lon: 61.1 };
  const name = 'Западная арка в камне';
  const { poi, draft } = await newDraft(name, point, author);
  const uploadPath = `${path(poi.poi_id)}/draft-media`;
  const { media_id: mediaId } = await json<{ media_id: string }>(
    await send('POST', uploadPath, author, await tripCover('png')), 201,
  );
  const mediaPath = `/pois/${poi.poi_id}/media/${mediaId}`;
  const withMedia = await json<Publication>(await send('PUT', path(poi.poi_id), author, {
    ...draftBody(name, point),
    workflow_revision_id: draft.workflow_revision_id,
    media_ids: [mediaId],
  }), 200);
  async function publish(item: Publication, as: Actor) {
    const pending = await json<Publication>(await send('POST', `${path(item.poi_id)}/submit`, as, {
      workflow_revision_id: item.workflow_revision_id,
    }), 200);
    await decide(pending);
  }
  await publish(withMedia, author);
  const second = await newDraft('Лестница возле соснового бора', { ...point, lon: 61.2 }, author);
  await publish(second.draft, author);
  const duplicate = await newDraft('Каменная переправа с аркой', { ...point, lon: 61.3 }, visitor);
  await publish(duplicate.draft, visitor);

  await json(await send('POST', '/poi-duplicate-reports', owner, {
    poi_ids: [duplicate.poi.poi_id, poi.poi_id],
    reason: 'Обе карточки описывают один переход',
  }), 201);
  const { items } = await json<{ items: { case_id: string }[] }>(
    await send('GET', '/poi-duplicate-cases?state=pending', moderator), 200,
  );
  expect(items).toHaveLength(1);
  const casePath = `/poi-duplicate-cases/${items[0]!.case_id}`;
  const details = await json<{ case_revision_id: string; pois: Pick<Poi, 'poi_id' | 'poi_revision_id'>[] }>(
    await send('GET', casePath, moderator), 200,
  );
  await json(await send('POST', `${casePath}/decisions`, moderator, {
    action: 'confirm',
    case_revision_id: details.case_revision_id,
    reason: 'Сверены координаты и описание перехода',
    primary_poi_id: poi.poi_id,
    poi_revisions: details.pois.map(({ poi_id, poi_revision_id }) => ({ poi_id, poi_revision_id })),
  }), 201);

  const showcase = `/poi-publications/author/${author.id}?limit=1`;
  const { next_cursor: cursor, total } = await json<Showcase>(await send('GET', showcase), 200);
  expect(total).toBe(2);
  expect(cursor).toEqual(expect.any(String));
  const oldShowcase = showcase + '&cursor=' + encodeURIComponent(cursor!);
  expect((await json<Showcase>(await send('GET', oldShowcase, visitor), 200)).items[0]?.cover?.media_id).toBe(mediaId);
  const card = `/pois/${poi.poi_id}?scope=global`;
  const duplicatePath = `/pois/${duplicate.poi.poi_id}?scope=global`;
  const list = '/pois?scope=global&bbox=61,54,61.25,54.4';
  const search = '/pois/search?scope=global&q=' + encodeURIComponent(name);
  const head = () => fetch(`${server.origin}/api/v1${mediaPath}`, { method: 'HEAD' });
  expect(await json(await send('GET', duplicatePath), 200)).toMatchObject({ primary_poi_id: poi.poi_id });
  expect((await send('GET', card)).status).toBe(200);
  expect((await send('GET', mediaPath)).status).toBe(200);
  expect((await head()).status).toBe(200);
  expect((await json<{ items: Poi[] }>(await send('GET', list), 200)).items.map(item => item.poi_id)).toContain(poi.poi_id);
  expect((await json<{ items: { poi: Poi }[] }>(await send('GET', search), 200)).items.map(item => item.poi.poi_id)).toContain(poi.poi_id);

  const gate = server.app.get(PoiAuthorWithdrawals);
  const operationId = randomUUID();
  const preview = await gate.preview(author.id);
  expect(preview.map(item => item.poi_id)).toEqual([poi.poi_id, second.poi.poi_id].sort());
  expect(await gate.preview(visitor.id)).toContainEqual(expect.objectContaining({ poi_id: duplicate.poi.poi_id }));
  const results = await Promise.all([
    gate.withdrawAuthorPublications(operationId, author.id, preview),
    gate.withdrawAuthorPublications(operationId, author.id, preview),
  ]);
  expect(results).toEqual(['committed', 'committed']);
  await expect(gate.withdrawAuthorPublications(operationId, visitor.id, preview)).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  await expect(gate.withdrawAuthorPublications(operationId, author.id, [])).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  expect((await send('GET', '/me', author)).status).toBe(200);

  for (const as of [undefined, visitor, author]) {
    for (const endpoint of [card, mediaPath, showcase, oldShowcase]) {
      const error = await json(await send('GET', endpoint, as), 404);
      expect(JSON.stringify(error)).not.toContain(author.id);
      expect(JSON.stringify(error)).not.toContain(poi.poi_id);
    }
  }
  expect((await head()).status).toBe(404);
  expect((await json<{ items: Poi[] }>(await send('GET', list), 200)).items).toEqual([]);
  expect((await json<{ items: { poi: Poi }[] }>(await send('GET', search), 200)).items).toEqual([]);
  const otherCard = await json<Poi>(await send('GET', duplicatePath, visitor), 200);
  expect(otherCard.poi_id).toBe(duplicate.poi.poi_id);
  expect(otherCard).not.toHaveProperty('primary_poi_id');
}, 25_000);

it('requires a new confirmation when the public revision or the place changes without changing the count', async () => {
  const author = await actor();
  const gate = server.app.get(PoiAuthorWithdrawals);
  const point = { ...position, lon: 63.1 };
  const first = await newDraft('Каменная обсерватория', point, author);
  const requestApproval = async (item: Publication) => json<Publication>(
    await send('POST', `${path(item.poi_id)}/submit`, author, { workflow_revision_id: item.workflow_revision_id }), 200,
  );
  const published = await decide(await requestApproval(first.draft));
  const revisionPreview = await gate.preview(author.id);
  expect(revisionPreview).toEqual([{ poi_id: first.poi.poi_id, public_revision_id: expect.any(String) }]);

  const edited = await save(first.poi.poi_id, 'Каменная обсерватория на холме', published.workflow_revision_id, point, author);
  const pending = await requestApproval(edited);
  expect(await gate.preview(author.id)).toEqual(revisionPreview);
  const access = server.app.get(GeoAccess);
  const canModerate = access.canModerate.bind(access);
  const approvalStarted = deferredSignal();
  const resumeApproval = deferredSignal();
  const pause = vi.spyOn(access, 'canModerate').mockImplementationOnce(async (actorId) => {
    approvalStarted.resolve();
    await resumeApproval.promise;
    return canModerate(actorId);
  });
  const approval = decide(pending);
  const staleRevisionId = randomUUID();
  let withdrawal: ReturnType<PoiAuthorWithdrawals['withdrawAuthorPublications']> | undefined;
  let waiting: Promise<void> | undefined;
  try {
    await Promise.race([approvalStarted.promise, approval]);
    withdrawal = gate.withdrawAuthorPublications(staleRevisionId, author.id, revisionPreview);
    waiting = vi.waitFor(async () => {
      const { rows } = await geoPool.query(
        `SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND mode = 'ExclusiveLock' AND NOT granted
         AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
      );
      expect(rows).toHaveLength(1);
    });
    await Promise.race([waiting, withdrawal.then(() => {
      throw new Error('Withdrawal finished before waiting for the publication lock');
    })]);
  }
  finally {
    resumeApproval.resolve();
    pause.mockRestore();
    await Promise.allSettled([approval, withdrawal, waiting]);
  }
  const revised = await approval;
  expect(await withdrawal).toBe('stale');
  const placePreview = await gate.preview(author.id);
  expect(placePreview).toHaveLength(1);
  expect(placePreview[0]?.public_revision_id).not.toBe(revisionPreview[0]?.public_revision_id);
  await readPublicPoi(first.poi.poi_id);

  const second = await newDraft('Беседка у старой насыпи', { ...point, lon: 63.2 }, author);
  const secondPending = await requestApproval(second.draft);
  expect(await gate.preview(author.id)).toEqual(placePreview);
  await json(await send('POST', `${path(first.poi.poi_id)}/withdraw`, author, { workflow_revision_id: revised.workflow_revision_id }), 200);
  await decide(secondPending);
  const current = await gate.preview(author.id);
  expect(current).toEqual([{ poi_id: second.poi.poi_id, public_revision_id: expect.any(String) }]);
  const stalePlaceId = randomUUID();
  expect(await gate.withdrawAuthorPublications(stalePlaceId, author.id, placePreview)).toBe('stale');
  await expect(gate.withdrawAuthorPublications(stalePlaceId, author.id, current)).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  await readPublicPoi(second.poi.poi_id);

  expect(await gate.withdrawAuthorPublications(randomUUID(), author.id, current)).toBe('committed');
  expect(await gate.withdrawAuthorPublications(staleRevisionId, author.id, revisionPreview)).toBe('stale');
  expect(await gate.withdrawAuthorPublications(stalePlaceId, author.id, placePreview)).toBe('stale');
  await readPublicPoi(second.poi.poi_id, 404);
}, 25_000);

it('repeats a public read after a committed withdrawal and gives up when the retry also races', async () => {
  const database = server.app.get(GeoDatabase);
  const gate = server.app.get(PoiAuthorWithdrawals);
  const author = await actor();
  const available = () => database.transaction(async (client) => {
    const { rows } = await client.query<{ available: boolean }>('SELECT geo.poi_author_publicly_available($1) AS available', [author.id]);
    return rows[0]!.available;
  });
  const readResults: boolean[] = [];
  const read = () => database.withStablePoiAuthorVisibility(async () => {
    const result = await available();
    readResults.push(result);
    if (readResults.length === 1) {
      expect(await gate.withdrawAuthorPublications(randomUUID(), author.id, [])).toBe('committed');
    }
    return result;
  });
  expect(await read()).toBe(false);
  expect(readResults).toEqual([true, false]);

  const otherAuthors = [await actor(), await actor()];
  let attempts = 0;
  await expect(database.withStablePoiAuthorVisibility(async () => {
    expect(await gate.withdrawAuthorPublications(randomUUID(), otherAuthors[attempts++]!.id, [])).toBe('committed');
    return 'older snapshot';
  })).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  expect(attempts).toBe(2);
});
