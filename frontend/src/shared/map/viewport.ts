import type { MapBounds } from './types';

function longitude(value: number): number {
  if (value >= -180 && value < 180) {
    return value;
  }
  return ((value + 180) % 360 + 360) % 360 - 180;
}

function eastOf(west: number, east: number): number {
  return west > east ? east + 360 : east;
}

export function normalizeMapBounds([west, south, east, north]: MapBounds): MapBounds {
  const bottom = Math.max(-90, south);
  const top = Math.min(90, north);
  if (east - west >= 360) {
    return [-180, bottom, 180, top];
  }
  const right = longitude(east);
  return [longitude(west), bottom, right === -180 ? 180 : right, top];
}

export function unwrapMapBounds([west, south, east, north]: MapBounds): MapBounds {
  return [west, south, eastOf(west, east), north];
}

export function frameMapBounds(bounds: MapBounds, anchor: number): MapBounds {
  const [west, south, east, north] = unwrapMapBounds(bounds);
  const shift = 360 * Math.round((anchor - (west + east) / 2) / 360);
  return [west + shift, south, east + shift, north];
}

export function mapBoundsContain(outer: MapBounds, inner: MapBounds): boolean {
  const [west, south, east, north] = unwrapMapBounds(outer);
  const [left, bottom, right, top] = frameMapBounds(inner, (west + east) / 2);
  return south <= bottom && north >= top && (east - west >= 360 || (west <= left && east >= right));
}

export function mapBoundsIntersect(first: MapBounds, second: MapBounds): boolean {
  const [west, south, east, north] = unwrapMapBounds(first);
  const [left, bottom, right, top] = frameMapBounds(second, (west + east) / 2);
  return south <= top && bottom <= north && west <= right && left <= east;
}
