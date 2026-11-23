import { landingDays } from './landing-days';
import type { Point } from './landing-days';
import { projectLandingPoint } from './landing-map-layout';
import { measureLandingLeg } from './landing-walk';

const paths: { name: string; points: readonly Point[] }[] = [
  {
    name: 'landing.days.university.garden',
    points: landingDays[0].lines[1],
  },
  {
    name: 'landing.preparation.points.theatre',
    points: [
      [84.948168, 56.483264],
      [84.9481752, 56.4833359],
      [84.9481779, 56.4835047],
      [84.9480175, 56.48351],
      [84.9477791, 56.4835174],
      [84.9477111, 56.4835197],
      [84.9473936, 56.4835349],
      [84.9473035, 56.4835403],
      [84.9472301, 56.4835431],
      [84.9470073, 56.4835555],
    ],
  },
  {
    name: 'landing.preparation.points.lake',
    points: [
      [84.962054, 56.496046],
      [84.9622229, 56.4960172],
      [84.962285, 56.4960067],
      [84.9623011, 56.4960259],
      [84.9623414, 56.4960701],
      [84.9625217, 56.4962675],
      [84.9627334, 56.4964927],
      [84.9632094, 56.4966593],
      [84.9636219, 56.4968036],
      [84.9640911, 56.4969679],
    ],
  },
];

export const preparationWalks = paths.map(({ name, points }) => {
  const leg = measureLandingLeg(points.map(projectLandingPoint));
  const east = leg.points.map(([x]) => x);
  const south = leg.points.map(([, y]) => y);
  const left = Math.min(...east);
  const top = Math.min(...south);
  return {
    name,
    leg,
    left,
    top,
    width: Math.max(...east) - left,
    height: Math.max(...south) - top,
  };
});

export interface PreparationSlot {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function fitPreparationWalk(walk: typeof preparationWalks[number], slot: PreparationSlot, compact: boolean) {
  const side = compact ? Math.min(23, slot.width * 0.07) : Math.min(58, slot.width * 0.09);
  const top = Math.min(55, slot.height * 0.24);
  const bottom = Math.min(43, slot.height * 0.16);
  const scale = Math.min(3.2, (slot.width - 2 * side) / Math.max(1, walk.width), (slot.height - top - bottom) / Math.max(1, walk.height));
  return {
    scale,
    x: slot.x + slot.width / 2 - (walk.left + walk.width / 2) * scale,
    y: slot.y + (slot.height + top - bottom) / 2 - (walk.top + walk.height / 2) * scale,
  };
}

export function placePreparationCaption(sites: Point[], width: number, slot: PreparationSlot): Point {
  const [endX, endY] = sites.at(-1)!;
  const height = 37;
  const offsets: Point[] = [[16, -height / 2], [-width - 16, -height / 2], [12, 11], [-width - 12, 11], [12, -height - 14], [-width - 12, -height - 14], [-width / 2, 15], [-width / 2, -height - 42]];
  const samples: Point[] = [];
  for (let i = 1; i < sites.length; i++) {
    const [ax, ay] = sites[i - 1]!;
    const [bx, by] = sites[i]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 4));
    for (let j = 0; j < steps; j++) {
      samples.push([ax + (bx - ax) * j / steps, ay + (by - ay) * j / steps]);
    }
  }
  let bestScore = Infinity;
  let best: Point = offsets[0]!;
  for (const [dx, dy] of offsets) {
    const x = Math.max(slot.x + 1, Math.min(endX + dx, slot.x + slot.width - width - 1));
    const y = Math.max(slot.y + 1, Math.min(endY + dy, slot.y + slot.height - height - 1));
    const overlapsWalker = x < endX + 12 && x + width > endX - 12 && y < endY + 8 && y + height > endY - 38;
    const covered = samples.filter(([px, py]) => px > x - 3 && px < x + width + 3 && py > y - 3 && py < y + height + 3);
    const gap = Math.hypot(Math.max(0, x - endX, endX - x - width), Math.max(0, y - endY, endY - y - height));
    const score = (overlapsWalker ? 1e5 : 0) + 4 * covered.length + gap * 0.25;
    if (score < bestScore) {
      bestScore = score;
      best = [x - endX, y - endY];
    }
  }
  return best;
}
