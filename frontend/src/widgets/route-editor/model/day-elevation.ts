import type {
  EditorElevationProfile,
  EditorElevationTrack,
} from '../types';

export function dayElevationProfile(tracks: readonly EditorElevationTrack[]): EditorElevationProfile | undefined {
  const profile: EditorElevationProfile['profile'] = [];
  let distance = 0;
  let low = Infinity;
  let high = -Infinity;
  let ascent = 0;
  let descent = 0;
  let complete = true;
  let previousFinish: string | undefined;

  function append(distance_m: number, elevation_m: number | null) {
    const previous = profile.at(-1);
    if (previous?.distance_m === distance_m) {
      if (previous.elevation_m === elevation_m) {
        return;
      }
      if (previous.elevation_m !== null && elevation_m !== null) {
        complete = false;
        profile.push({ distance_m, elevation_m: null });
      }
    }
    if (elevation_m === null) {
      complete = false;
    }
    else {
      low = Math.min(low, elevation_m);
      high = Math.max(high, elevation_m);
    }
    profile.push({ distance_m, elevation_m });
  }

  for (const track of tracks) {
    if (previousFinish && track.start_point_id && previousFinish !== track.start_point_id
      && profile.at(-1)?.elevation_m !== null) {
      profile.push({ distance_m: distance, elevation_m: null });
    }
    previousFinish = track.end_point_id;
    const elevation = track.status === 'ready' ? track.elevation_profile : undefined;
    const finish = distance + track.distance_m;
    const measuredLength = elevation?.profile.at(-1)?.distance_m ?? 0;
    if (elevation?.profile.length) {
      if (elevation.profile[0]!.distance_m > 0) {
        append(distance, null);
      }
      for (const sample of elevation.profile) {
        const progress = measuredLength > 0 ? sample.distance_m / measuredLength : 0;
        append(distance + progress * track.distance_m, sample.elevation_m);
      }
      if (measuredLength === 0 && track.distance_m > 0) {
        append(finish, null);
      }
      if (elevation.ascent_m == null || elevation.descent_m == null) {
        complete = false;
      }
      else {
        ascent += elevation.ascent_m;
        descent += elevation.descent_m;
      }
    }
    else {
      append(distance, null);
      append(finish, null);
    }
    distance = finish;
  }

  if (Number.isFinite(low)) {
    return {
      profile,
      min_elevation_m: low,
      max_elevation_m: high,
      ascent_m: complete ? ascent : null,
      descent_m: complete ? descent : null,
    };
  }
}
