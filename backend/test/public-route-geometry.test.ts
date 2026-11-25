import {
  describe,
  expect,
  it,
} from 'vitest';
import {
  clipRouteLine,
  geometryPage,
  routeCoverage,
} from '../src/geo/publication/viewport-geometry.js';
import type { GeoLine } from '../src/geo/providers/index.js';

const trackId = 'da4468f7-d949-4127-99b4-91809303e165';
const context = ['3fbc15af-ac85-4c6b-8b3f-fdb05bb5ae69', '4588cf4b-44e6-49c9-98ad-e09dc054aee5'];

describe('public route geometry', () => {
  it('clips a crossing segment whose endpoints are outside the frame in Mercator', () => {
    const fragments = [...clipRouteLine([[-10, 40], [10, 60]], [-1, 40, 1, 60])];
    expect(fragments).toHaveLength(1);
    expect(fragments[0]?.[0]?.[0]).toBeCloseTo(-1, 8);
    expect(fragments[0]?.[1]?.[0]).toBeCloseTo(1, 8);
    expect(fragments[0]?.[0]?.[1]).toBeGreaterThan(49);
    expect(fragments[0]?.[1]?.[1]).toBeGreaterThan(51);
    expect([...clipRouteLine([[-10, 40], [10, 60]], [-1, 48, 1, 49])]).toEqual([]);
  });

  it('recognizes a boundary touch and retains separate fragments in route order', () => {
    expect([...clipRouteLine([[-1, 0], [0, 1], [1, 0]], [-0.5, 1, 0.5, 2])])
      .toEqual([[[0, 1], [0, 1]]]);
    expect([...clipRouteLine([[-2, 0], [2, 0], [2, 0.25], [-2, 0.25]], [-1, -1, 1, 1])])
      .toEqual([[[-1, 0], [1, 0]], [[1, 0.25], [-1, 0.25]]]);
  });

  it('splits an antimeridian segment only where the map wraps', () => {
    const line: GeoLine = [[179, -2], [-179, 2]];
    expect([...clipRouteLine(line, [179.5, -10, -179.5, 10])]).toHaveLength(2);
    expect([...clipRouteLine(line, [-180, -90, 180, 90])]).toEqual([
      [[179, -2], [180, 0]],
      [[-180, 0], [-179, 2]],
    ]);
    expect([...clipRouteLine(line, [-1, -1, 1, 1])]).toEqual([]);
    expect([...clipRouteLine([[180, 0], [180, 1]], [-180, -90, 180, 90])]).toEqual([
      [[180, 0], [180, 1]],
    ]);
    const coverage = routeCoverage([179.5, -10, -179.5, 10]);
    expect(coverage[0]).toBeLessThan(179.5);
    expect(coverage[2]).toBeGreaterThan(-179.5);
  });

  it('returns visible lines on the first page even when points fill a full page', () => {
    const points = Array.from({ length: 501 }, (_, index) => ({
      point_id: trackId,
      position: [index / 10000, 0] as [number, number],
      name: 'Начало маршрута',
    }));
    const distance = 287.4806;
    const tracks = [{
      track_id: trackId,
      distance_m: distance,
      transport_mode: 'foot' as const,
      geometry: { type: 'LineString' as const, coordinates: [[-0.5, 0], [0.5, 0]] as GeoLine },
    }];
    const page = geometryPage([-1, -1, 1, 1], points, tracks, context);
    expect(page.tracks[0]?.track_id).toBe(trackId);
    expect(page.tracks[0]?.distance_m).toBe(287.48);
    expect(Math.abs(page.tracks[0]!.distance_m - distance)).toBeLessThan(0.005);
    expect(tracks[0]?.distance_m).toBe(distance);
    expect(page.next_cursor).toEqual(expect.any(String));
  });

  it('paginates a single dense track deterministically with stable track and fragment identifiers', () => {
    const coverage = [-1, -1, 1, 1] as const;
    const line = Array.from({ length: 4000 }, (_, index): [number, number] =>
      [index / 100000, Math.sin(index / 30) / 4]);
    const tracks = [{
      track_id: trackId,
      distance_m: 84300,
      transport_mode: 'bicycle' as const,
      geometry: { type: 'LineString' as const, coordinates: line },
    }];
    const first = geometryPage(coverage, [], tracks, context);
    expect(first.next_cursor).toEqual(expect.any(String));
    const all = [...first.tracks];
    let cursor = first.next_cursor;
    while (cursor) {
      const page = geometryPage(coverage, [], tracks, context, cursor);
      expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(32 * 1024);
      all.push(...page.tracks);
      cursor = page.next_cursor;
    }
    expect(all.map(part => part.part)).toEqual(all.map((_, index) => index));
    expect(all.every(part => part.track_id === trackId)).toBe(true);
    expect(all.flatMap(({ geometry }, index) => geometry.coordinates.slice(index ? 1 : 0))).toEqual(line);
    expect(() => geometryPage(coverage, [], tracks, ['other'], first.next_cursor!))
      .toThrow('INVALID_REQUEST');
    expect(() => geometryPage(coverage, [], tracks, context, 'abc'))
      .toThrow('INVALID_REQUEST');
  });
});
