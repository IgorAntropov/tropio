import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import type { TransportMode } from '../providers/index.js';
import { lineGeoJsonSql } from '../routes/route-store.js';
import {
  largeRouteThreshold,
  longitudeExtentJoin,
  longitudeIntersection,
  overviewLines,
  pointCoordinates,
  routeOverviews,
  unwrappedExtent,
} from '../viewport-projection.js';
import type { GeoManifest } from './publication-store.js';
import { routeBounds } from './viewport-geometry.js';
import type {
  PublicPoint,
  PublicTrack,
  RouteBounds,
} from './viewport-geometry.js';

const heldTracks = `FROM geo.route_geometry_holds h JOIN geo.tracks t
  ON (t.route_id, t.route_version) = (h.route_id, h.route_version)`;

const routeFilter = 'h.travel_operation_id = $1 AND h.route_id = $2';
export async function needsViewport(client: PoolClient, operationId: string): Promise<boolean> {
  const { rows: [row] } = await client.query<{ viewport: boolean }>(
    `SELECT ${largeRouteThreshold} AS viewport
     ${heldTracks} WHERE h.travel_operation_id = $1`,
    [operationId],
  );
  return row!.viewport;
}

export async function overviewDays(client: PoolClient, manifest: GeoManifest) {
  const rows = await routeOverviews(client, `${heldTracks} WHERE h.travel_operation_id = $2`, [manifest.operationId]);
  const days = new Map(rows.map(row => [row.route_id, row]));
  return manifest.routes.map(({ route_id, route_revision_id }) => {
    const day = days.get(route_id);
    if (!day || day.coordinates.length < 2) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    return {
      route_id,
      route_revision_id,
      bounds: routeBounds(day.bounds),
      start: day.start,
      finish: day.finish,
      overview: overviewLines(day.coordinates),
    };
  });
}

const pointSource = `SELECT p.point_id, p.name, ${pointCoordinates('p.geom')} AS position
  FROM geo.route_geometry_holds h JOIN geo.route_points p
    ON (p.route_id, p.route_version) = (h.route_id, h.route_version)`;

interface SchemeTrack {
  track_id: string;
  name: string | null;
  start_point_id: string;
  end_point_id: string;
  transport_mode: TransportMode;
  distance_m: number;
  bounds: RouteBounds;
}

export async function routeScheme(client: PoolClient, operationId: string, routeId: string) {
  const params = [operationId, routeId];
  const { rows: points } = await client.query<PublicPoint>(
    `${pointSource} WHERE ${routeFilter} ORDER BY p.position`,
    params,
  );
  const { rows: tracks } = await client.query<SchemeTrack>(
    `SELECT t.track_id, t.name, t.start_point_id, t.end_point_id, t.transport_mode, t.distance_m,
       ${unwrappedExtent('t.geom')} AS bounds
     ${heldTracks} ${longitudeExtentJoin('t.geom')}
     WHERE ${routeFilter} ORDER BY t.position`,
    params,
  );
  return { points, tracks: tracks.map(track => ({ ...track, bounds: routeBounds(track.bounds) })) };
}

const trackFields = `t.track_id, t.transport_mode, t.distance_m, ${lineGeoJsonSql('t.geom')} AS geometry`;

export async function routeViewportRows(client: PoolClient, operationId: string, routeId: string, coverage: RouteBounds) {
  const params = [operationId, routeId, ...coverage];
  const { rows: points } = await client.query<PublicPoint>(
    `${pointSource} WHERE ${routeFilter} AND public.ST_Y(p.geom) BETWEEN $4 AND $6
       AND ${longitudeIntersection('public.ST_X(p.geom)', 'public.ST_X(p.geom)')} ORDER BY p.position`,
    params,
  );
  const { rows: tracks } = await client.query<PublicTrack>(
    `SELECT ${trackFields} ${heldTracks} WHERE ${routeFilter}
       AND public.ST_YMin(t.geom) <= $6 AND public.ST_YMax(t.geom) >= $4
       AND (public.ST_XMax(t.geom) - public.ST_XMin(t.geom) > 180
         OR ${longitudeIntersection('public.ST_XMin(t.geom)', 'public.ST_XMax(t.geom)')})
     ORDER BY t.position`,
    params,
  );
  return { points, tracks };
}

export async function exactRouteTrack(client: PoolClient, operationId: string, routeId: string, trackId: string) {
  const { rows: [track] } = await client.query<PublicTrack>(
    `SELECT ${trackFields} ${heldTracks} WHERE ${routeFilter} AND t.track_id = $3`,
    [operationId, routeId, trackId],
  );
  return track ?? null;
}
