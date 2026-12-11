import { BffProblem } from '../../http/bff-problem.js';
import type { GeoProviders } from '../providers/index.js';
import type {
  Elevation,
  RouteTrack,
} from './route-store.js';

const landModes = new Set<RouteTrack['transport_mode']>(['foot', 'bicycle', 'car']);

function hasSamples(profile: Elevation | null | undefined): boolean {
  return profile?.profile.some(sample => Number.isFinite(sample.elevation_m)) ?? false;
}

export async function calculateMissingTrackElevations(
  provider: Pick<GeoProviders, 'elevation'>, tracks: readonly RouteTrack[], signal: AbortSignal,
) {
  const profiles = new Map<string, Elevation>();
  for (const track of tracks) {
    if (track.status !== 'ready' || !landModes.has(track.transport_mode) || track.ferry || hasSamples(track.elevation_profile)) {
      continue;
    }
    const profile = await provider.elevation(track.geometry.coordinates, signal);
    if (!profile.source) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    if (hasSamples(profile)) {
      profiles.set(track.track_id, profile);
    }
  }
  return profiles;
}
