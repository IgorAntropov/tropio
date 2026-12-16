import {
  expect,
  it,
  vi,
} from 'vitest';
import { loadOfflineTrip } from '../server/utils/offline-trip-snapshot';

const base = 'http://127.0.0.1:3101';
const id = '487ae99b-9194-464b-bd75-5df3fc315188';
const publication = '71da8601-0e83-4bf1-8de5-4d6830d0c837';
const point = { poi_id: 'acb93175-a351-4519-bd65-41d1e1e3d300', name: 'Лагерный сад', position: { lon: 84.948, lat: 56.448 } };
const detail = { ...point, description: 'Парк над Томью', media: [{ media_id: 'be51194b-9e91-4a09-8399-047981ebbfb7' }] };
const mergedDetail = { ...detail, primary_poi_id: '3441ef85-11ed-41c9-b50c-b461e41373d0' };
const trip = {
  trip_id: id,
  publication_id: publication,
  lifecycle: 'planned',
  title: 'Томь',
  description: 'Прогулка',
  total_distance_m: 4500,
  pois: [point],
  days: [],
};

it('prepares a package only while the public trip is available and unfinished', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ ...trip, lifecycle: 'completed' }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(loadOfflineTrip(base, id, publication, request)).rejects.toMatchObject({ statusCode: 404 });
  expect(request).toHaveBeenCalledTimes(1);
  await expect(loadOfflineTrip(base, id, publication, request)).rejects.toMatchObject({ statusCode: 404 });
  expect(request).toHaveBeenCalledTimes(2);
});

it('uses guest reads and embeds the original POI details and validated media after merging', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(trip))
    .mockResolvedValueOnce(Response.json(mergedDetail))
    .mockResolvedValueOnce(new Response('file', { headers: { 'content-type': 'image/webp' } }))
    .mockResolvedValueOnce(Response.json(mergedDetail))
    .mockResolvedValueOnce(Response.json(trip));
  const snapshot = await loadOfflineTrip(base, id, publication, request);
  expect(snapshot.pois).toEqual([{
    name: point.name,
    position: point.position,
    description: detail.description,
    image: 'data:image/webp;base64,ZmlsZQ==',
  }]);
  expect(request.mock.calls.map(([url]) => new URL(url as URL).pathname)).toEqual([
    '/api/v1/catalog/trips/' + id,
    '/api/v1/pois/' + point.poi_id,
    '/api/v1/pois/' + point.poi_id + '/media/' + detail.media[0]!.media_id,
    '/api/v1/pois/' + point.poi_id,
    '/api/v1/catalog/trips/' + id,
  ]);
  for (const [, options] of request.mock.calls) {
    expect(options).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-store' });
    expect(options?.headers).toBeUndefined();
  }
});

it('rejects a withdrawn original POI without substituting the primary after merging', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(trip))
    .mockResolvedValueOnce(Response.json(mergedDetail))
    .mockResolvedValueOnce(new Response('file', { headers: { 'content-type': 'image/webp' } }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(loadOfflineTrip(base, id, publication, request)).rejects.toMatchObject({ statusCode: 404 });
  expect(request.mock.calls.map(([url]) => new URL(url as URL).pathname)).toEqual([
    `/api/v1/catalog/trips/${id}`,
    `/api/v1/pois/${point.poi_id}`,
    `/api/v1/pois/${point.poi_id}/media/${detail.media[0]!.media_id}`,
    `/api/v1/pois/${point.poi_id}`,
  ]);
});

it('fails if a POI or the pinned publication is withdrawn while the copy is generated', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(trip))
    .mockResolvedValueOnce(Response.json({ ...detail, media: [] }))
    .mockResolvedValueOnce(Response.json({ ...trip, pois: [] }));
  await expect(loadOfflineTrip(base, id, publication, request)).rejects.toMatchObject({ statusCode: 409 });
  request.mockResolvedValueOnce(Response.json({ ...trip, publication_id: id }));
  await expect(loadOfflineTrip(base, id, publication, request)).rejects.toMatchObject({ statusCode: 409 });
});

it('rejects an image that is withdrawn while the copy is generated', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(trip))
    .mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(new Response('file', { headers: { 'content-type': 'image/webp' } }))
    .mockResolvedValueOnce(Response.json({ ...detail, media: [] }));
  await expect(loadOfflineTrip(base, id, publication, request)).rejects.toMatchObject({ statusCode: 409 });
});

it('embeds a remaining public photo in a fresh copy after moderation hides the previous cover', async () => {
  const mediaId = 'c198fe53-1377-41e7-9c02-43dc818376a7';
  const currentDetail = { ...detail, media: [{ media_id: mediaId }] };
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(trip))
    .mockResolvedValueOnce(Response.json(currentDetail))
    .mockResolvedValueOnce(new Response('remaining', { headers: { 'content-type': 'image/webp' } }))
    .mockResolvedValueOnce(Response.json(currentDetail))
    .mockResolvedValueOnce(Response.json(trip));
  const snapshot = await loadOfflineTrip(base, id, publication, request);
  expect(snapshot.pois[0]?.image).toBe('data:image/webp;base64,cmVtYWluaW5n');
  expect(request.mock.calls.map(([url]) => new URL(url as URL).pathname).filter(path => path.includes('/media/')))
    .toEqual([`/api/v1/pois/${point.poi_id}/media/${mediaId}`]);
});
