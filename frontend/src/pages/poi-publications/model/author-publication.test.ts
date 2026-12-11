import {
  describe,
  expect,
  it,
} from 'vitest';
import {
  parsePoiPosition,
  positionChanged,
} from './author-publication';

describe('the author POI position', () => {
  it('accepts localized coordinates and keeps the selected precision', () => {
    expect(parsePoiPosition(' 56,4594501 ', '84.97542001')).toEqual({ lat: 56.4594501, lon: 84.97542001 });
  });

  it.each([['', '10'], ['-91', '10'], ['26', '181'], ['1e2', '2'], ['48.1.2', '2'], ['48', 'Infinity']])(
    'rejects invalid coordinates %s and %s',
    (latitude, longitude) => expect(parsePoiPosition(latitude, longitude)).toBeUndefined(),
  );

  it('compares proposed coordinates to the current public position', () => {
    const current = { lat: 56.45944, lon: 84.976 };
    expect(positionChanged({ ...current }, current)).toBe(false);
    expect(positionChanged({ ...current, lon: 84.975 }, current)).toBe(true);
    expect(positionChanged(current, undefined)).toBe(false);
  });
});
