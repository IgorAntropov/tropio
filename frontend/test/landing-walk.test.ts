import {
  expect,
  it,
} from 'vitest';
import { measureLandingLeg } from '../src/pages/landing/model/landing-walk';

it('follows the same street corners in both directions, including repeated vertices', () => {
  const leg = measureLandingLeg([[0, 0], [0, 3], [0, 3], [4, 3]]);
  expect(leg.length).toBe(7);
  const distances = [0, 2, 3, 5, 7];
  const points = [[0, 0], [0, 2], [0, 3], [2, 3], [4, 3]];
  expect(distances.map(distance => leg.sample(distance).point)).toEqual(points);
  expect(distances.toReversed().map(distance => leg.sample(distance).point)).toEqual(points.toReversed());
});
