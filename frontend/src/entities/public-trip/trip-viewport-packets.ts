import type {
  PublicRouteRequest,
  PublicTripRouteGeometry,
} from '@fsd/shared/api';
import type { MapViewport } from '@fsd/shared/map';

export function invalidRouteRead(): never {
  throw Object.assign(new Error('Invalid public route response'), { status: 503 });
}

export function acceptRouteContext(request: PublicRouteRequest, response: Omit<PublicRouteRequest, 'trip_id'>) {
  if (response.publication_id !== request.publication_id || response.route_id !== request.route_id
    || response.route_revision_id !== request.route_revision_id) {
    invalidRouteRead();
  }
}

type Reader = (request: PublicRouteRequest, viewport: MapViewport, cursor: string | undefined, signal: AbortSignal) => Promise<PublicTripRouteGeometry>;

export async function readViewportGeometry(request: PublicRouteRequest, viewport: MapViewport, signal: AbortSignal, read: Reader) {
  const first = await read(request, viewport, undefined, signal);
  signal.throwIfAborted();
  acceptRouteContext(request, first);
  const points = first.points.slice();
  const tracks = first.tracks.slice();
  const cursors = new Set<string>();
  let cursor = first.next_cursor;
  while (cursor !== null) {
    if (!cursor || cursors.has(cursor)) {
      invalidRouteRead();
    }
    cursors.add(cursor);
    const page = await read(request, viewport, cursor, signal);
    signal.throwIfAborted();
    acceptRouteContext(request, page);
    if (page.coverage.some((position, index) => position !== first.coverage[index])) {
      invalidRouteRead();
    }
    points.push(...page.points);
    tracks.push(...page.tracks);
    cursor = page.next_cursor;
  }
  return {
    ...first,
    points,
    tracks,
    next_cursor: null,
  };
}
