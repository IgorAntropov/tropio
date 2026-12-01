import { gunzipSync } from 'node:zlib';
import {
  offlineTripFormatVersion,
  offlineTripId,
  offlineTripMaxBytes,
} from '#shared/offline-trip';
import { pwaScope } from '#shared/pwa';
import type { OfflineMap } from '../../../utils/offline-trip-document';
import {
  createOfflineTripDocument,
  fitsOfflineMap,
} from '../../../utils/offline-trip-document';
import {
  isPublicationId,
  loadOfflineTrip,
  OfflineTripUnavailable,
} from '../../../utils/offline-trip-snapshot';

export default defineEventHandler(async (event) => {
  setResponseHeaders(event, {
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex',
  });
  const config = useRuntimeConfig(event);
  const tripId = getRouterParam(event, 'tripId');
  if (config.public.siteMode === 'landing' || tripId !== offlineTripId) {
    throw createError({ statusCode: 404 });
  }
  const detailsPath = `${pwaScope(config.app.baseURL)}trips/${tripId}`;
  const query = getQuery(event);
  if (Object.keys(query).length === 0) {
    return sendRedirect(event, detailsPath, 302);
  }
  if (Object.keys(query).length !== 1 || !isPublicationId(query.publication_id)) {
    throw createError({ statusCode: 400 });
  }
  let trip;
  try {
    trip = await loadOfflineTrip(config.bffBaseUrl, tripId, query.publication_id);
  }
  catch (error) {
    throw createError({ statusCode: error instanceof OfflineTripUnavailable ? error.statusCode : 502 });
  }
  const data = await useStorage('assets:server').getItemRaw<Uint8Array>('offline-map/tomsk.geojson.gz');
  const map = data && JSON.parse(gunzipSync(data).toString('utf8')) as OfflineMap;
  if (!map || !Array.isArray(map.features) || !map.features.length) {
    throw createError({ statusCode: 503 });
  }
  if (!fitsOfflineMap(map, trip)) {
    throw createError({ statusCode: 422 });
  }
  const { html, integrity, scriptHash } = createOfflineTripDocument(trip, map, detailsPath);
  const bytes = Buffer.byteLength(html);
  if (bytes > offlineTripMaxBytes) {
    throw createError({ statusCode: 413 });
  }
  const etag = `"${integrity}"`;
  const ifMatch = getRequestHeader(event, 'if-match');
  if (ifMatch && !ifMatch.split(',').some(tag => [etag, '*'].includes(tag.trim()))) {
    throw createError({ statusCode: 412 });
  }
  setResponseHeaders(event, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${scriptHash}'; img-src data:; base-uri 'none'; frame-ancestors 'none'`,
    etag,
    'x-tropio-offline-publication': query.publication_id,
    'x-tropio-offline-sha256': integrity,
    'x-tropio-offline-bytes': String(bytes),
    'x-tropio-offline-format': String(offlineTripFormatVersion),
  });
  return event.method === 'HEAD' ? '' : html;
});
