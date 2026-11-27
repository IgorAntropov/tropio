import type { components } from '../../src/shared/api/openapi';
import type { OfflineTrip } from './offline-trip-document';

type PublicTrip = components['schemas']['PublicTrip'];
type PublicPoi = components['schemas']['PublicPoi'];
type Poi = components['schemas']['Poi'];
const publicImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const maxImageBytes = 512 * 1024;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export class OfflineTripUnavailable extends Error {
  constructor(readonly statusCode: number) {
    super('Offline trip unavailable');
  }
}

export function isPublicationId(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}

function samePoi(first: PublicPoi, second: PublicPoi) {
  return first.poi_id === second.poi_id && first.name === second.name
    && first.position.lon === second.position.lon && first.position.lat === second.position.lat;
}

export async function loadOfflineTrip(base: string, tripId: string, publicationId: string, request: typeof fetch = fetch): Promise<OfflineTrip> {
  const signal = AbortSignal.timeout(12_000);
  async function read(path: string) {
    const response = await request(new URL(`/api/v1/${path}`, base), {
      signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
    });
    if (!response.ok) {
      throw new OfflineTripUnavailable(response.status === 404 ? 404 : 502);
    }
    return response;
  }
  async function published() {
    const trip = await (await read(`catalog/trips/${tripId}`)).json() as PublicTrip;
    if (trip.lifecycle === 'completed') {
      throw new OfflineTripUnavailable(404);
    }
    if (trip.trip_id !== tripId || trip.publication_id !== publicationId) {
      throw new OfflineTripUnavailable(409);
    }
    return trip;
  }
  async function image(poiId: string, mediaId: string | undefined) {
    if (!isPublicationId(mediaId)) {
      return;
    }
    try {
      const response = await read(`pois/${poiId}/media/${mediaId}`);
      const type = response.headers.get('content-type')?.split(';')[0];
      if (!type || !publicImageTypes.has(type) || Number(response.headers.get('content-length')) > maxImageBytes) {
        return;
      }
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > 0 && bytes.byteLength <= maxImageBytes) {
        return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
      }
    }
    catch (error) {
      if (!(error instanceof OfflineTripUnavailable) || error.statusCode !== 404) {
        throw error;
      }
    }
  }

  const trip = await published();
  const pois = await Promise.all(trip.pois.map(async (point) => {
    if (!isPublicationId(point.poi_id)) {
      throw new OfflineTripUnavailable(502);
    }
    const detail = await (await read(`pois/${point.poi_id}`)).json() as Poi;
    if (!samePoi(point, detail)) {
      throw new OfflineTripUnavailable(409);
    }
    const mediaId = detail.media[0]?.media_id;
    const photo = await image(point.poi_id, mediaId);
    if (photo) {
      const current = await (await read(`pois/${point.poi_id}`)).json() as Poi;
      if (!samePoi(point, current) || current.description !== detail.description || !current.media.some(media => media.media_id === mediaId)) {
        throw new OfflineTripUnavailable(409);
      }
    }
    return {
      name: point.name,
      position: point.position,
      description: detail.description,
      image: photo,
    };
  }));
  const current = await published();
  const currentPois = new Map(current.pois.map(point => [point.poi_id, point]));
  if (currentPois.size !== trip.pois.length || trip.pois.some(point => !currentPois.has(point.poi_id) || !samePoi(point, currentPois.get(point.poi_id)!))) {
    throw new OfflineTripUnavailable(409);
  }
  return {
    title: current.title,
    description: current.description,
    days: current.days,
    total_distance_m: current.total_distance_m,
    pois,
  };
}
