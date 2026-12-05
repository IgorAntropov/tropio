import { BffProblem } from '../../http/bff-problem.js';
import type { GeoProviders } from '../providers/index.js';
import { buildFixedRouteTrack } from './route-geometry.js';
import type {
  RouteReorderConnection,
  RouteReorderInput,
} from './route-input.js';
import type {
  RouteMediaLink,
  TrackMediaSelection,
} from './route-media-store.js';
import type {
  RoutePoint,
  RouteTrack,
  Snapshot,
} from './route-store.js';

type OrderedTrack = { track: RouteTrack; position: number };
type NewConnection = {
  first: RoutePoint;
  last: RoutePoint;
  settings: Pick<RouteReorderConnection, 'build_mode' | 'transport_mode' | 'name' | 'description'>;
  mediaIds: string[];
};

function directedPair(first: string, last: string) {
  return first + ':' + last;
}

function reorderPoints(points: readonly RoutePoint[], pointIds: readonly string[]) {
  if (pointIds.length !== points.length || new Set(pointIds).size !== points.length
    || pointIds.every((id, index) => id === points[index]?.point_id)) {
    throw new BffProblem('INVALID_ROUTE_REORDER');
  }
  const byId = new Map(points.map(point => [point.point_id, point]));
  return pointIds.map((id) => {
    const point = byId.get(id);
    if (!point) {
      throw new BffProblem('INVALID_ROUTE_REORDER');
    }
    return point;
  });
}

function photosByTrack(media: readonly RouteMediaLink[]) {
  const albums = new Map<string, string[]>();
  for (const link of media) {
    if (link.source === 'track') {
      const album = albums.get(link.object_id);
      if (album) {
        album.push(link.id);
      }
      else {
        albums.set(link.object_id, [link.id]);
      }
    }
  }
  return albums;
}

function selectPhotos(available: string[], selected: readonly string[] | undefined) {
  if (!selected) {
    if (available.length > 20) {
      throw new BffProblem('INVALID_ROUTE_REORDER');
    }
    return available;
  }
  const wanted = new Set(selected);
  const result = available.filter(id => wanted.has(id));
  if (result.length !== selected.length || result.length > 20 || (available.length <= 20 && result.length !== available.length)) {
    throw new BffProblem('INVALID_ROUTE_REORDER');
  }
  return result;
}

function isRetained(leg: RouteTrack | NewConnection): leg is RouteTrack {
  return 'track_id' in leg;
}

export async function reorderSnapshot(
  providers: Pick<GeoProviders, 'preview' | 'elevation'>, source: Snapshot,
  input: RouteReorderInput, media: readonly RouteMediaLink[], signal?: AbortSignal,
): Promise<{ snapshot: Snapshot; mediaTransfers: TrackMediaSelection[] }> {
  const points = reorderPoints(source.points, input.point_ids);
  const byPair = new Map(source.tracks.map(track => [directedPair(track.start_point_id, track.end_point_id), track]));
  const pairs = points.slice(1).map((last, index) => {
    const first = points[index]!;
    const key = directedPair(first.point_id, last.point_id);
    return {
      first,
      last,
      key,
      retained: byPair.get(key),
    };
  });
  const retainedIds = new Set(pairs.flatMap(pair => pair.retained ? [pair.retained.track_id] : []));
  const oldTracks = new Map<string, OrderedTrack>(source.tracks.map((track, position) => [track.track_id, { track, position }]));
  const transferred = new Set<string>();
  const albums = photosByTrack(media);
  const connections = new Map(input.connections.map(input => [directedPair(input.start_point_id, input.end_point_id), input]));
  if (connections.size !== input.connections.length || connections.size !== pairs.length - retainedIds.size) {
    throw new BffProblem('INVALID_ROUTE_REORDER');
  }

  const legs = pairs.map(({ first, last, key, retained }): RouteTrack | NewConnection => {
    if (retained) {
      return retained;
    }
    const connection = connections.get(key);
    if (!connection) {
      throw new BffProblem('INVALID_ROUTE_REORDER');
    }
    const sources = (connection.source_track_ids ?? []).map((id) => {
      const entry = oldTracks.get(id);
      if (!entry || retainedIds.has(id) || transferred.has(id)) {
        throw new BffProblem('INVALID_ROUTE_REORDER');
      }
      transferred.add(id);
      return entry;
    });
    const inherited = sources.length === 1 ? sources[0]?.track : undefined;
    const available = sources.toSorted((left, right) => left.position - right.position)
      .flatMap(({ track }) => albums.get(track.track_id) ?? []);
    return {
      first,
      last,
      settings: {
        build_mode: connection.build_mode,
        transport_mode: connection.transport_mode,
        name: (connection.name ?? inherited?.name) || undefined,
        description: (connection.description ?? inherited?.description) || undefined,
      },
      mediaIds: selectPhotos(available, connection.media_ids),
    };
  });

  const tracks: RouteTrack[] = [];
  const mediaTransfers: TrackMediaSelection[] = [];
  for (const leg of legs) {
    signal?.throwIfAborted();
    if (isRetained(leg)) {
      tracks.push(leg);
      continue;
    }
    const track = await buildFixedRouteTrack(providers, leg.first, leg.last, leg.settings, signal);
    tracks.push(track);
    if (leg.mediaIds.length) {
      mediaTransfers.push({ to: track.track_id, mediaIds: leg.mediaIds });
    }
  }
  return { snapshot: {
    ...source,
    points,
    tracks,
    surfaces: source.surfaces.filter(surface => retainedIds.has(surface.track_id)),
  }, mediaTransfers };
}
