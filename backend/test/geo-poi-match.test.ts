import {
  expect,
  it,
} from 'vitest';
import {
  normalizePoiName,
  poiMatchKind,
} from '../src/geo/pois/poi-match.js';

it('preserves numbers and tests duplicate thresholds at both inclusive boundaries', () => {
  const normalized = normalizePoiName(' «Зелёный-парк 2» ');
  expect(normalized).toBe('зеленый парк 2');
  expect(poiMatchKind(normalized, 'Зелёный парк 2', 25)).toBe('likely');
  expect(poiMatchKind(normalized, 'Зелёный парк 2', 25.0001)).toBe('similar');
  expect(poiMatchKind(normalized, 'Зелёный парк 2', 100)).toBe('similar');
  expect(poiMatchKind(normalized, 'Зелёный парк 2', 100.0001)).toBeUndefined();
  expect(poiMatchKind(normalized, 'Зелёный парк 3', 0)).toBeUndefined();
});
