import type {
  GeoBuildMode,
  GeoTransportMode,
  Track,
} from '@fsd/shared/api';

type ExistingTrack = Pick<Track, 'track_id' | 'start_point_id' | 'end_point_id' | 'transport_mode' | 'build_mode'>;
type Settings = { transportMode: GeoTransportMode; buildMode: GeoBuildMode };

export const routePair = (start: string, end: string) => `${start}:${end}`;

function suggested<T>(values: readonly (T | undefined)[], fallback: T): T | undefined {
  const available = values.filter(value => value !== undefined);
  return available.length ? available.every(value => value === available[0]) ? available[0] : undefined : fallback;
}

export function planRouteReorder<T extends ExistingTrack>(pointIds: readonly string[], tracks: readonly T[], defaults: Settings) {
  const byPair = new Map(tracks.map(track => [routePair(track.start_point_id, track.end_point_id), track]));
  const outgoing = new Map(tracks.map(track => [track.start_point_id, track]));
  const incoming = new Map(tracks.map(track => [track.end_point_id, track]));
  const retained = new Set<string>();
  const connections = pointIds.slice(1).flatMap((end, index) => {
    const start = pointIds[index]!;
    const id = routePair(start, end);
    const existing = byPair.get(id);
    if (existing) {
      retained.add(existing.track_id);
      return [];
    }
    const reverse = byPair.get(routePair(end, start));
    const sources = reverse ? [reverse] : [outgoing.get(start), incoming.get(end)];
    return [{
      id,
      start,
      end,
      buildMode: suggested(sources.map(source => source?.build_mode === 'verified' ? undefined : source?.build_mode), defaults.buildMode),
      transportMode: suggested(sources.map(source => source?.transport_mode === 'ferry' ? undefined : source?.transport_mode), defaults.transportMode),
    }];
  });
  return { connections, disappearing: tracks.filter(track => !retained.has(track.track_id)) };
}
