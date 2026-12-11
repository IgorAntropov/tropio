import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
} from 'vitest';
import {
  approve,
  categoryId,
  geoPool,
  json,
  moderator,
  owner,
  routePath,
  send,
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

const position = { lon: 74.4, lat: 54.2 };
const path = (poiId: string) => `/pois/${poiId}/publication`;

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
}, 20_000);
