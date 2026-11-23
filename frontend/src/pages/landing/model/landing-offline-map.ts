import {
  landingDays,
  type Point,
} from './landing-days';
import {
  landingRoutePath,
  projectLandingLines,
} from './landing-map-layout';
import { preparationWalks } from './landing-preparation';

function boundaryChain(points: Point[]) {
  const chain: Point[] = [];
  for (const point of points) {
    while (chain.length > 1) {
      const [ax, ay] = chain.at(-2)!;
      const [bx, by] = chain.at(-1)!;
      if ((bx - ax) * (point[1] - ay) > (by - ay) * (point[0] - ax)) {
        break;
      }
      chain.pop();
    }
    chain.push(point);
  }
  return chain.slice(0, -1);
}

function convexHull(points: Point[]) {
  const sorted = points.toSorted(([x, y], [a, b]) => x - a || y - b);
  return [...boundaryChain(sorted), ...boundaryChain(sorted.toReversed())];
}

const coverageMargin = 72;
const marginOffsets = Array.from({ length: 24 }, (_, i): Point => {
  const angle = i * Math.PI / 12;
  return [coverageMargin * Math.cos(angle), coverageMargin * Math.sin(angle)];
});

export const landingOfflineMaps = landingDays.map((day, index) => {
  const lines = projectLandingLines(day);
  const approach = preparationWalks[index]!.leg.points;
  const hull = convexHull([...lines.flat(), ...approach]);
  const boundary = convexHull(hull.flatMap(([x, y]) => marginOffsets.map(([dx, dy]): Point => [x + dx, y + dy])));
  const east = boundary.map(([x]) => x);
  const south = boundary.map(([, y]) => y);
  const left = Math.min(...east);
  const top = Math.min(...south);
  return {
    route: landingRoutePath(lines),
    approach: index === 0 ? undefined : landingRoutePath([approach]),
    stops: [lines[0]![0]!, ...lines.map(line => line.at(-1)!)],
    endpoint: approach.at(-1)!,
    coverage: landingRoutePath([boundary]) + ' Z',
    bounds: {
      left,
      top,
      width: Math.max(...east) - left,
      height: Math.max(...south) - top,
    },
  };
});
