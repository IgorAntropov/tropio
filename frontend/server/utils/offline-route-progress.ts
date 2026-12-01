type Position = [number, number];

interface OfflineRouteLeg {
  coordinates: Position[];
  endName: string | null;
}

interface RouteProgress {
  completed: Position[][];
  remaining: Position[][];
  distanceToNext: number;
  distanceToFinish: number;
  nextName: string | null;
}

interface RouteMatch {
  kind: 'on-route' | 'off-route' | 'uncertain';
  distanceFromRoute: number;
  progress: RouteProgress | null;
}

export function createOfflineRouteProgress(legs: OfflineRouteLeg[]): (position: Position, accuracy: number) => RouteMatch | null {
  function isPosition([lon, lat]: Position) {
    return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90;
  }

  const origin = legs.find(leg => leg.coordinates.length)?.coordinates[0];
  if (!origin || legs.some(leg => leg.coordinates.some(position => !isPosition(position)))) {
    return () => null;
  }

  const metersPerDegree = Math.PI * 6_371_008.8 / 180;
  const longitudeScale = Math.cos(origin[1] * Math.PI / 180) * metersPerDegree;
  const maximumAccuracy = 50;
  const snapMargin = 15;
  const minimumDeviation = 40;
  const segmentAmbiguity = 40;
  const reachedPointTolerance = 1e-6;
  const [originLon, originLat] = origin;

  function wrapLongitude(lon: number) {
    return lon < -180 ? lon + 360 : lon > 180 ? lon - 360 : lon;
  }

  function project([lon, lat]: Position): Position {
    return [wrapLongitude(lon - originLon) * longitudeScale, (lat - originLat) * metersPerDegree];
  }

  const route = legs.map(({ coordinates, endName }) => ({
    points: coordinates.filter(([lon, lat], index) => {
      const previous = coordinates[index - 1];
      return !previous || wrapLongitude(previous[0] - lon) !== 0 || previous[1] !== lat;
    }),
    endName,
    finish: 0,
  })).filter(leg => leg.points.length > 1);
  let total = 0;
  const segments = route.flatMap((leg, legIndex) => {
    const parts = leg.points.slice(0, -1).map((start, pointIndex) => {
      const end = leg.points[pointIndex + 1]!;
      const [x, y] = project(start);
      const longitudeDelta = wrapLongitude(end[0] - start[0]);
      const dx = longitudeDelta * longitudeScale;
      const dy = (end[1] - start[1]) * metersPerDegree;
      const squaredLength = dx * dx + dy * dy;
      const length = Math.sqrt(squaredLength);
      const segment = {
        legIndex,
        pointIndex,
        x,
        y,
        dx,
        dy,
        squaredLength,
        length,
        offset: total,
        longitudeDelta,
      };
      total += length;
      return segment;
    });
    leg.finish = total;
    return parts;
  });

  return (position, accuracy) => {
    if (!segments.length || !isPosition(position) || !Number.isFinite(accuracy) || accuracy < 0) {
      return null;
    }

    const [x, y] = project(position);
    const candidates = segments.map((segment) => {
      let fraction = ((x - segment.x) * segment.dx + (y - segment.y) * segment.dy) / segment.squaredLength;
      const along = fraction * segment.length;
      if (along <= reachedPointTolerance) {
        fraction = 0;
      }
      else if (segment.length - along <= reachedPointTolerance) {
        fraction = 1;
      }
      const distance = Math.hypot(x - (segment.x + fraction * segment.dx), y - (segment.y + fraction * segment.dy));
      return {
        segment,
        fraction,
        distance,
        offset: segment.offset + fraction * segment.length,
      };
    });
    const nearest = candidates.reduce((best, candidate) => candidate.distance < best.distance ? candidate : best);
    const distanceFromRoute = nearest.distance;

    if (distanceFromRoute - accuracy > minimumDeviation) {
      return { kind: 'off-route', distanceFromRoute, progress: null };
    }
    const ambiguous = candidates.some(candidate => candidate.distance <= distanceFromRoute + accuracy
      && Math.abs(candidate.offset - nearest.offset) >= Math.max(segmentAmbiguity, accuracy * 2));
    if (accuracy > maximumAccuracy || distanceFromRoute > accuracy + snapMargin || ambiguous) {
      return { kind: 'uncertain', distanceFromRoute, progress: null };
    }

    const { legIndex, pointIndex, longitudeDelta } = nearest.segment;
    const { fraction, offset } = nearest;
    const { points } = route[legIndex]!;
    const completed = route.slice(0, legIndex).map(leg => leg.points);
    const remaining = route.slice(legIndex + 1).map(leg => leg.points);
    const completedPoints = points.slice(0, pointIndex + (fraction === 1 ? 2 : 1));
    const remainingPoints = points.slice(pointIndex + (fraction === 0 ? 0 : 1));
    if (fraction > 0 && fraction < 1) {
      const [startLon, startLat] = points[pointIndex]!;
      const endLat = points[pointIndex + 1]![1];
      const split: Position = [wrapLongitude(startLon + fraction * longitudeDelta), startLat + fraction * (endLat - startLat)];
      completedPoints.push(split);
      remainingPoints.unshift(split);
    }
    if (completedPoints.length > 1) {
      completed.push(completedPoints);
    }
    if (remainingPoints.length > 1) {
      remaining.unshift(remainingPoints);
    }

    const next = route.find(leg => leg.finish - offset > reachedPointTolerance);
    return {
      kind: 'on-route',
      distanceFromRoute,
      progress: {
        completed,
        remaining,
        distanceToNext: next ? next.finish - offset : 0,
        distanceToFinish: Math.max(0, total - offset),
        nextName: next?.endName ?? null,
      },
    };
  };
}
