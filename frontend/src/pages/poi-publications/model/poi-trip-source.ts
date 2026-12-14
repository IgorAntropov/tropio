import {
  editorApi,
  isResourceId,
} from '@fsd/shared/api';

type TripSource = { trip: string; day: string; point: string };

export type TripSourceStatus = 'loading' | 'ready' | 'unavailable' | 'failed';

export function parsePoiTripSource({ trip, day, point }: Record<string, unknown>): TripSource | undefined {
  if (isResourceId(trip) && isResourceId(day) && isResourceId(point)) {
    return { trip: trip.toLowerCase(), day: day.toLowerCase(), point: point.toLowerCase() };
  }
}

export async function readPoiTripSource(source: TripSource, signal: AbortSignal) {
  const trip = await editorApi.getTrip(source.trip, signal);
  signal.throwIfAborted();
  if (trip.trip_id !== source.trip || trip.organization_id) {
    return;
  }
  const routeId = trip.days.find(day => day.day_id === source.day)?.route_id;
  if (!routeId) {
    return;
  }
  const route = await editorApi.getRoute(routeId, signal);
  signal.throwIfAborted();
  if (route.route_id !== routeId || route.availability !== 'available' || !route.route_revision_id) {
    return;
  }
  const point = route.points.find(point => point.point_id === source.point);
  if (point && !point.poi_id) {
    return { name: point.name ?? '', position: point.requested_position ?? point.position };
  }
}
