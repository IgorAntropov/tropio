import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import type {
  LonLat,
  TransportMode,
} from '../providers/index.js';
import { routeBounds } from '../publication/viewport-geometry.js';
import type {
  PublicPoint,
  PublicTrack,
  RouteBounds,
} from '../publication/viewport-geometry.js';
import {
  largeRouteThreshold,
  longitudeExtentJoin,
  longitudeIntersection,
  overviewLines,
  pointCoordinates,
  routeOverviews,
  unwrappedExtent,
} from '../viewport-projection.js';
import type { BuildMode } from './route-input.js';
import { lineGeoJsonSql } from './route-store.js';
import { trackAttributesPayload } from './route-track-attributes.js';
import { vehicleFerryPayload } from './vehicle-ferry.js';
import type {
  RouteTransportMode,
  VehicleFerry,
} from './vehicle-ferry.js';

const pointsAtRevision = 'p.route_id = $1 AND p.route_version = $2';
const tracksAtRevision = 't.route_id = $1 AND t.route_version = $2';
const pointFields = `p.point_id, p.name, ${pointCoordinates('p.geom')} AS position`;

function waypointKey(id: string, position: string) {
  return `jsonb_build_array(${id}, ${pointCoordinates(position)})`;
}

export async function draftOverviewMode(client: PoolClient, routeId: string, version: string) {
  const { rows: [result] } = await client.query<{ viewport: boolean; transport_mode: TransportMode | null }>(
    `WITH endpoints AS (
       SELECT t.position, t.status, t.transport_mode, t.geom,
         ${waypointKey('t.start_point_id', 'public.ST_StartPoint(t.geom)')} AS start,
         ${waypointKey('t.end_point_id', 'public.ST_EndPoint(t.geom)')} AS finish
       FROM geo.tracks t WHERE ${tracksAtRevision}
     ), chain AS (
       SELECT *, lag(finish) OVER (ORDER BY position) AS previous_finish FROM endpoints
     )
     SELECT (${largeRouteThreshold})
       AND COALESCE(bool_and(t.status = 'ready'
          AND (t.previous_finish IS NULL OR t.previous_finish = t.start)), false)
       AND (array_agg(t.start ORDER BY t.position) || (array_agg(t.finish ORDER BY t.position DESC))[1])
         = (SELECT array_agg(${waypointKey('p.point_id', 'p.geom')} ORDER BY p.position)
            FROM geo.route_points p WHERE ${pointsAtRevision}) AS viewport,
       CASE WHEN min(t.transport_mode) = max(t.transport_mode) AND min(t.transport_mode) <> 'ferry' THEN min(t.transport_mode) END AS transport_mode
     FROM chain t`,
    [routeId, version],
  );
  return result!;
}

export async function draftOverview(client: PoolClient, routeId: string, version: string) {
  const [overview] = await routeOverviews(client, 'FROM geo.tracks t WHERE t.route_id = $2 AND t.route_version = $3', [routeId, version]);
  const { rows: [start, finish] } = await client.query<PublicPoint>(
    `(SELECT ${pointFields} FROM geo.route_points p WHERE ${pointsAtRevision} ORDER BY p.position ASC LIMIT 1)
     UNION ALL
     (SELECT ${pointFields} FROM geo.route_points p WHERE ${pointsAtRevision} ORDER BY p.position DESC LIMIT 1)`,
    [routeId, version],
  );
  if (!overview || !start || !finish || overview.coordinates.length < 2) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return {
    bounds: routeBounds(overview.bounds),
    overview: overviewLines(overview.coordinates),
    start,
    finish,
  };
}

type DraftSchemePoint = { point_id: string; position: LonLat; name: string | null };
type DraftTrack = Omit<PublicTrack, 'transport_mode'> & { transport_mode: RouteTransportMode };
type DraftSchemeTrack = Omit<DraftTrack, 'geometry'> & {
  start_point_id: string;
  end_point_id: string;
  name: string | null;
  build_mode: BuildMode | 'verified';
  ferry: VehicleFerry | null;
  geometry_preserved: boolean;
  status: 'ready' | 'needs_rebuild';
  bounds: RouteBounds;
  difficulty: string | null;
  surface_override: string | null;
};

export async function draftRouteScheme(client: PoolClient, routeId: string, version: string) {
  const params = [routeId, version];
  const { rows: points } = await client.query<DraftSchemePoint>(
    `SELECT p.point_id, p.name, jsonb_build_object('lon', public.ST_X(p.geom), 'lat', public.ST_Y(p.geom)) AS position
     FROM geo.route_points p WHERE ${pointsAtRevision} ORDER BY p.position`,
    params,
  );
  const { rows: tracks } = await client.query<DraftSchemeTrack>(
    `SELECT t.track_id, t.name, t.start_point_id, t.end_point_id, t.build_mode, t.transport_mode, t.status, t.distance_m, t.geometry_preserved, t.ferry,
       t.difficulty, t.surface_override,
       ${unwrappedExtent('t.geom')} AS bounds
     FROM geo.tracks t ${longitudeExtentJoin('t.geom')}
     WHERE ${tracksAtRevision} ORDER BY t.position`,
    params,
  );
  return {
    points: points.map(({ name, ...point }) => ({ ...point, ...(name ? { name } : {}) })),
    tracks: tracks.map(({ name, bounds, geometry_preserved, ferry, difficulty, surface_override, ...track }) => ({
      ...track,
      ...trackAttributesPayload(difficulty, surface_override),
      ...(name ? { name } : {}),
      ...(geometry_preserved ? { geometry_preserved: true } : {}),
      ...(ferry ? { ferry: vehicleFerryPayload(ferry) } : {}),
      bounds: routeBounds(bounds),
    })),
  };
}

export async function draftViewportRows(client: PoolClient, routeId: string, version: string, coverage: RouteBounds, trackId?: string) {
  const params = [routeId, version, ...coverage];
  const points = trackId
    ? []
    : (await client.query<PublicPoint>(
        `SELECT ${pointFields} FROM geo.route_points p
         WHERE ${pointsAtRevision} AND public.ST_Y(p.geom) BETWEEN $4 AND $6
           AND ${longitudeIntersection('public.ST_X(p.geom)', 'public.ST_X(p.geom)')} ORDER BY p.position`,
        params,
      )).rows;
  const { rows: tracks } = await client.query<DraftTrack & { dashed: boolean }>(
    `SELECT t.track_id, t.transport_mode, t.distance_m, ${lineGeoJsonSql('t.geom')} AS geometry,
       (t.status = 'needs_rebuild' OR (t.build_mode = 'straight' AND NOT t.geometry_preserved)) AS dashed
     FROM geo.tracks t WHERE ${tracksAtRevision}
       ${trackId ? 'AND t.track_id = $7' : ''}
       AND public.ST_YMin(t.geom) <= $6 AND public.ST_YMax(t.geom) >= $4
       AND (public.ST_XMax(t.geom) - public.ST_XMin(t.geom) > 180
         OR ${longitudeIntersection('public.ST_XMin(t.geom)', 'public.ST_XMax(t.geom)')})
     ORDER BY t.position`,
    trackId ? [...params, trackId] : params,
  );
  return { points, tracks };
}
