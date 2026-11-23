import {
  expect,
  it,
} from 'vitest';
import { landingDays } from '../src/pages/landing/model/landing-days';
import { projectLandingLines } from '../src/pages/landing/model/landing-map-layout';
import { landingOfflineMaps } from '../src/pages/landing/model/landing-offline-map';
import { landingPlaces } from '../src/pages/landing/model/landing-places';
import { preparationWalks } from '../src/pages/landing/model/landing-preparation';
import { measureLandingLeg } from '../src/pages/landing/model/landing-walk';

it('follows the same street corners in both directions, including repeated vertices', () => {
  const leg = measureLandingLeg([[0, 0], [0, 3], [0, 3], [4, 3]]);
  expect(leg.length).toBe(7);
  const distances = [0, 2, 3, 5, 7];
  const points = [[0, 0], [0, 2], [0, 3], [2, 3], [4, 3]];
  expect(distances.map(distance => leg.sample(distance).point)).toEqual(points);
  expect(distances.toReversed().map(distance => leg.sample(distance).point)).toEqual(points.toReversed());
});

it('continues from the actual meeting stop of each itinerary', () => {
  expect(preparationWalks.map(({ leg }) => Math.round(leg.length))).toEqual([312, 99, 174]);
  for (const [index, day] of landingDays.entries()) {
    const dayLegs = projectLandingLines(day);
    const meeting = dayLegs[landingPlaces[day.district].stopIndex]!.at(-1)!;
    const { leg } = preparationWalks[index]!;
    expect(leg.sample(0).point).toEqual(meeting);
    expect(leg.sample(leg.length).point).toEqual(leg.points.at(-1));
  }
});

it('frames every route and the path from the meeting point with the offline coverage margin', () => {
  for (const [index, day] of landingDays.entries()) {
    const map = landingOfflineMaps[index]!;
    const legs = projectLandingLines(day);
    const approach = preparationWalks[index]!.leg.points;
    expect(map.stops).toEqual([legs[0]![0], ...legs.map(leg => leg.at(-1))]);
    expect(map.endpoint).toEqual(approach.at(-1));
    const points = [...legs.flat(), ...approach];
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    expect(map.bounds.left).toBeCloseTo(Math.min(...xs) - 72);
    expect(map.bounds.top).toBeCloseTo(Math.min(...ys) - 72);
    expect(map.bounds.width).toBeCloseTo(Math.max(...xs) - Math.min(...xs) + 144);
    expect(map.bounds.height).toBeCloseTo(Math.max(...ys) - Math.min(...ys) + 144);
  }
});
