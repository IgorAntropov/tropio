import type { PoolClient } from 'pg';
import type { GeoLine } from './providers/index.js';
import { clipRouteLine } from './publication/viewport-geometry.js';
import type {
  PublicLine,
  RouteBounds,
  RouteCoordinate,
} from './publication/viewport-geometry.js';

const overviewVertices = 96;

export const largeRouteThreshold = 'count(*) >= 500 OR COALESCE(sum(public.ST_NPoints(t.geom)), 0) >= 4096';

const wholeWorld = [-180, -90, 180, 90] as const;

export function pointCoordinates(point: string) {
  return `jsonb_build_array(public.ST_X(${point}), public.ST_Y(${point}))`;
}

export function unwrappedExtent(geom: string) {
  return `ARRAY[COALESCE(w.west, public.ST_XMin(${geom})), public.ST_YMin(${geom}),
    COALESCE(w.east, public.ST_XMax(${geom})), public.ST_YMax(${geom})]`;
}

export function longitudeExtentJoin(geom: string) {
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

interface RouteOverview {
  route_id: string;
  bounds: RouteBounds;
  coordinates: GeoLine;
  start: RouteCoordinate;
  finish: RouteCoordinate;
}

export async function routeOverviews(client: PoolClient, trackSource: string, scope: readonly string[]) {
  const { rows } = await client.query<RouteOverview>(
    `WITH assembled AS MATERIALIZED (
       SELECT t.route_id, public.ST_MakeLine(t.geom ORDER BY t.position) AS geom
       ${trackSource} GROUP BY t.route_id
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
       CROSS JOIN LATERAL (SELECT greatest(1, least($1::int - 1, size.points - 1)) AS count) steps
       CROSS JOIN LATERAL generate_series(0, steps.count) vertices(vertex)
     ) sample`,
    [overviewVertices, ...scope],
  );
  return rows;
}

export function overviewLines(coordinates: GeoLine): PublicLine[] {
  return [...clipRouteLine(coordinates, wholeWorld)].map(vertices => ({ type: 'LineString', coordinates: vertices }));
}

export function longitudeIntersection(west: string, east: string) {
  return `(CASE WHEN $3::double precision <= $5::double precision THEN ${west} <= $5 AND ${east} >= $3
    ELSE ${east} >= $3 OR ${west} <= $5 END
    OR ((${west} = -180 OR ${east} = 180) AND ($3 = -180 OR $5 = 180)))`;
}
