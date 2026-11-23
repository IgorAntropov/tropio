import type { Point } from './landing-days';

export const landingApproachScreens = 0.88;

export function measureLandingLeg(points: Point[]) {
  const distances = [0];
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i]!;
    const [lastX, lastY] = points[i - 1]!;
    distances.push(distances[i - 1]! + Math.hypot(x - lastX, y - lastY));
  }
  const length = distances.at(-1)!;
  function sample(distance: number) {
    const next = distances.findIndex(end => end > distance);
    if (next < 1) {
      return { point: points.at(-1)!, next: points.length };
    }
    const [x, y] = points[next - 1]!;
    const [endX, endY] = points[next]!;
    const start = distances[next - 1]!;
    const fraction = (distance - start) / (distances[next]! - start);
    const point: Point = [x + (endX - x) * fraction, y + (endY - y) * fraction];
    return { point, next };
  }
  return { points, length, sample };
}
