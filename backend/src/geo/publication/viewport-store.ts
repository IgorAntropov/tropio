import type { PoolClient } from 'pg';
import { BffProblem } from '../../http/bff-problem.js';
import type {
  GeoLine,
  TransportMode,
} from '../providers/index.js';
import { lineGeoJsonSql } from '../routes/route-store.js';
import type { GeoManifest } from './publication-store.js';
import {
  clipRouteLine,
  routeBounds,
} from './viewport-geometry.js';
import type {
  PublicLine,
  PublicPoint,
  PublicTrack,
  RouteBounds,
  RouteCoordinate,
} from './viewport-geometry.js';

const overviewVertices = 96;

const heldTracks = `FROM geo.route_geometry_holds h JOIN geo.tracks t
  ON (t.route_id, t.route_version) = (h.route_id, h.route_version)`;

const routeFilter = 'h.travel_operation_id = $1 AND h.route_id = $2';
const wholeWorld = [-180, -90, 180, 90] as const;

function pointCoordinates(point: string) {
  return `jsonb_build_array(public.ST_X(${point}), public.ST_Y(${point}))`;
}

function unwrappedExtent(geom: string) {
  return `ARRAY[COALESCE(w.west, public.ST_XMin(${geom})), public.ST_YMin(${geom}),
    COALESCE(w.east, public.ST_XMax(${geom})), public.ST_YMax(${geom})]`;
}

function longitudeExtentJoin(geom: string) {
  return `LEFT JOIN LATERAL (
    SELECT min(lon + world_offset) AS west, max(lon + world_offset) AS east
    FROM (
      SELECT lon, sum(CASE WHEN lon - prior > 180 THEN -360 WHEN lon - prior < -180 THEN 360 ELSE 0 END)
        OVER (ORDER BY position) AS world_offset
      FROM (
        SELECT vertex.path[1] AS position, public.ST_X(vertex.geom) AS lon,
          lag(public.ST_X(vertex.geom)) OVER (ORDER BY vertex.path) AS prior
        FROM public.ST_DumpPoints(${geom}) vertex
        WHERE public.ST_XMax(${geom}) - public.ST_XMin(${geom}) > 180
      ) positions
    ) unwrapped
  ) w ON true`;
}

export async function needsViewport(client: PoolClient, operationId: string): Promise<boolean> {
  const { rows: [row] } = await client.query<{ viewport: boolean }>(
    `SELECT count(*) >= 500 OR COALESCE(sum(public.ST_NPoints(t.geom)), 0) >= 4096 AS viewport
     ${heldTracks} WHERE h.travel_operation_id = $1`,
    [operationId],
  );
  return row!.viewport;
}

interface RouteOverview {
  route_id: string;
  bounds: RouteBounds;
  coordinates: GeoLine;
  start: RouteCoordinate;
  finish: RouteCoordinate;
}

export async function overviewDays(client: PoolClient, manifest: GeoManifest) {
  const { rows } = await client.query<RouteOverview>(
    `WITH assembled AS MATERIALIZED (
       SELECT t.route_id, public.ST_MakeLine(t.geom ORDER BY t.position) AS geom
       ${heldTracks} WHERE h.travel_operation_id = $1 GROUP BY t.route_id
     ), preview AS MATERIALIZED (
       SELECT route_id, geom,
         CASE WHEN public.ST_XMax(geom) - public.ST_XMin(geom) > 180 THEN geom
           ELSE public.ST_Simplify(geom, greatest(public.ST_XMax(geom) - public.ST_XMin(geom),
             public.ST_YMax(geom) - public.ST_YMin(geom)) / 800, true) END AS simplified
       FROM assembled
     )
     SELECT route_id, ${unwrappedExtent('preview.geom')} AS bounds,
       ${pointCoordinates('public.ST_StartPoint(preview.geom)')} AS start,
       ${pointCoordinates('public.ST_EndPoint(preview.geom)')} AS finish,
       sample.coordinates
     FROM preview
     ${longitudeExtentJoin('preview.geom')}
     CROSS JOIN LATERAL (
       SELECT jsonb_agg(${pointCoordinates('public.ST_PointN(simplified, (1 + (size.points - 1)::bigint * vertex / steps.count)::int)')} ORDER BY vertex) AS coordinates
       FROM (SELECT public.ST_NPoints(simplified) AS points) size
       CROSS JOIN LATERAL (SELECT greatest(1, least($2::int - 1, size.points - 1)) AS count) steps
       CROSS JOIN LATERAL generate_series(0, steps.count) vertices(vertex)
     ) sample`,
    [manifest.operationId, overviewVertices],
  );
  const days = new Map(rows.map(row => [row.route_id, row]));
  return manifest.routes.map(({ route_id, route_revision_id }) => {
    const day = days.get(route_id);
    if (!day || day.coordinates.length < 2) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    const overview: PublicLine[] = [...clipRouteLine(day.coordinates, wholeWorld)].map(coordinates => ({ type: 'LineString', coordinates }));
    return {
      route_id,
      route_revision_id,
      bounds: routeBounds(day.bounds),
      start: day.start,
      finish: day.finish,
      overview,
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

function longitudeIntersection(west: string, east: string) {
  return `(CASE WHEN $3::double precision <= $5::double precision THEN ${west} <= $5 AND ${east} >= $3
    ELSE ${east} >= $3 OR ${west} <= $5 END
    OR ((${west} = -180 OR ${east} = 180) AND ($3 = -180 OR $5 = 180)))`;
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
