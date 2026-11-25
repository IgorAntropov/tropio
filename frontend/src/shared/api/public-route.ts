import type { operations } from './openapi';

export type PublicTripRouteView = operations['getPublicTripRouteView']['responses'][200]['content']['application/json'];
export type PublicTripDetail = PublicTripRouteView['trip'];
export type PublicTripRouteOverview = Extract<PublicTripRouteView, { mode: 'viewport' }>['trip'];
export type PublicTripRouteScheme = operations['getPublicTripRouteScheme']['responses'][200]['content']['application/json'];
export type PublicTripRouteGeometry = operations['getPublicTripRouteGeometry']['responses'][200]['content']['application/json'];
export type PublicTripRouteTrack = operations['getPublicTripRouteTrack']['responses'][200]['content']['application/json'];
export type PublicRouteRequest = Pick<PublicTripRouteGeometry, 'publication_id' | 'route_id' | 'route_revision_id'> & { trip_id: string };

function tripPath(id: string) {
  return '/api/v1/catalog/trips/' + encodeURIComponent(id);
}

function read<T>(path: string, signal: AbortSignal, query?: Record<string, string | number | undefined>) {
  return $fetch<T>(path, {
    signal,
    query,
    cache: 'no-store',
    credentials: 'omit',
    retry: 0,
  });
}

function readRoute<T>(context: PublicRouteRequest, part: string, signal: AbortSignal, query?: Record<string, string | number | undefined>) {
  return read<T>(tripPath(context.trip_id) + '/routes/' + encodeURIComponent(context.route_id) + part, signal, {
    publication_id: context.publication_id,
    route_revision_id: context.route_revision_id,
    ...query,
  });
}

export const publicRouteApi = {
  view: (tripId: string, signal: AbortSignal) => read<PublicTripRouteView>(tripPath(tripId) + '/route-view', signal),
  scheme: (context: PublicRouteRequest, signal: AbortSignal) => readRoute<PublicTripRouteScheme>(context, '/scheme', signal),
  geometry: (context: PublicRouteRequest, view: { bounds: readonly number[]; zoom: number }, cursor: string | undefined, signal: AbortSignal) =>
    readRoute<PublicTripRouteGeometry>(context, '/geometry', signal, { bbox: view.bounds.join(','), zoom: view.zoom, cursor }),
  track: (context: PublicRouteRequest, trackId: string, signal: AbortSignal) =>
    readRoute<PublicTripRouteTrack>(context, '/tracks/' + encodeURIComponent(trackId), signal),
};
