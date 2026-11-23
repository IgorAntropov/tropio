import type {
  LandingDay,
  Point,
} from './landing-days';
import water from './tomsk-water.json';

interface Bounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface MapLabel {
  text: string;
  x: number;
  y: number;
}

const metresPerDegree = 111320;
const metresPerLongitude = metresPerDegree * Math.cos(56.48 * Math.PI / 180);

export function projectLandingPoint([longitude, latitude]: Point): Point {
  return [(longitude - 84.95) * metresPerLongitude, (56.48 - latitude) * metresPerDegree];
}

function intersects(a: Bounds, b: Bounds) {
  return a.left < b.left + b.width && a.left + a.width > b.left
    && a.top < b.top + b.height && a.top + a.height > b.top;
}

function crossesRoute(box: Bounds, points: Point[]) {
  return points.slice(1).some(([x, y], index) => {
    const [startX, startY] = points[index]!;
    const dx = x - startX;
    const dy = y - startY;
    let start = 0;
    let end = 1;
    const edges = [
      [-dx, startX - box.left], [dx, box.left + box.width - startX],
      [-dy, startY - box.top], [dy, box.top + box.height - startY],
    ] as const;
    for (const [direction, distance] of edges) {
      if (direction === 0 && distance < 0) {
        return false;
      }
      if (direction < 0) {
        start = Math.max(start, distance / direction);
      }
      if (direction > 0) {
        end = Math.min(end, distance / direction);
      }
    }
    return start <= end;
  });
}

function placeStopLabels(names: string[], markers: Point[], widths: number[], available: (box: Bounds) => boolean, occupied: Bounds[], width: number) {
  const labels: MapLabel[] = [];
  const centre = markers.reduce((sum, [x]) => sum + x, 0) / markers.length;
  markers.forEach(([x, y], index) => {
    const textWidth = widths[index]!;
    const centered = x - textWidth / 2;
    const clamped = Math.max(12, Math.min(width - textWidth - 12, centered));
    const left = x - textWidth - 18;
    const right = x + 18;
    const choices = [
      [x < centre ? right : left, y + 4], [x < centre ? left : right, y + 4],
      [centered, y - 19], [centered, y + 28], [x + 9, y - 12], [x - textWidth - 9, y - 12],
      [x + 9, y + 22], [x - textWidth - 9, y + 22],
      [clamped, y - 26], [clamped, y + 34], [clamped, y - 43], [clamped, y + 51],
    ] as const;
    for (const [labelX, labelY] of choices) {
      const box = {
        left: labelX - 2,
        top: labelY - 12,
        width: textWidth + 4,
        height: 16,
      };
      if (available(box)) {
        occupied.push(box);
        labels.push({ text: names[index]!, x: labelX, y: labelY });
        break;
      }
    }
  });
  return labels;
}

function insideRing(x: number, y: number, ring: Point[]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [nextX, nextY] = ring[i]!;
    const [lastX, lastY] = ring[j]!;
    if ((nextY > y) !== (lastY > y) && x < (lastX - nextX) * (y - nextY) / (lastY - nextY) + nextX) {
      inside = !inside;
    }
  }
  return inside;
}

function placeWaterLabel(district: string, screen: (point: Point) => Point, available: (box: Bounds) => boolean, width: number, height: number) {
  if (district !== 'embankment' && district !== 'lake-walk') {
    return;
  }
  const ring = water[district].map(point => screen([point[0]!, point[1]!]));
  const xs = ring.map(([x]) => x);
  const ys = ring.map(([, y]) => y);
  const left = Math.max(10, Math.min(...xs));
  const right = Math.min(width - 10, Math.max(...xs));
  const top = Math.max(10, Math.min(...ys));
  const bottom = Math.min(height - 10, Math.max(...ys));
  const lake = district === 'lake-walk';
  const labelWidth = lake ? 37 : 39;
  const labelHeight = lake ? 26 : 14;
  const anchorX = left + (right - left) * (lake ? 0.5 : 0.24);
  const anchorY = (top + bottom) / 2;
  let best = Infinity;
  let anchor: Point | undefined;
  for (let y = top; y <= bottom; y += 3) {
    for (let x = left; x <= right; x += 3) {
      const distance = Math.hypot(x - anchorX, y - anchorY);
      if (distance >= best || !insideRing(x, y, ring)) {
        continue;
      }
      const box = {
        left: x - labelWidth / 2,
        top: y - labelHeight / 2,
        width: labelWidth,
        height: labelHeight,
      };
      if (available(box) && insideRing(x - labelWidth * 0.42, y, ring) && insideRing(x + labelWidth * 0.42, y, ring)
        && insideRing(x, y - labelHeight * 0.36, ring) && insideRing(x, y + labelHeight * 0.36, ring)) {
        anchor = [x, y];
        best = distance;
      }
    }
  }
  return anchor;
}

export function projectLandingLines(day: LandingDay) {
  return day.lines.map(line => line.map(projectLandingPoint));
}

export function landingRoutePath(lines: Point[][]) {
  return lines.map(line => 'M' + line.map(([x, y]) => x.toFixed(3) + ',' + y.toFixed(3)).join(' ')).join(' ');
}

export function landingMapCamera(lines: Point[][], width: number, height: number) {
  const points = lines.flat();
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const leftmost = Math.min(...xs);
  const rightmost = Math.max(...xs);
  const highest = Math.min(...ys);
  const lowest = Math.max(...ys);
  const compact = width < 460;
  const scale = Math.min(
    width * (compact ? 0.51 : 0.54) / (rightmost - leftmost || 1),
    height * (compact ? 0.49 : 0.43) / (lowest - highest || 1),
  );
  const left = (leftmost + rightmost - width / scale) / 2;
  const top = (highest + lowest - height / scale) / 2;
  return { scale, left, top };
}

export function layoutLandingMap(day: LandingDay, width: number, height: number, names: string[], textWidths: number[]) {
  const lines = projectLandingLines(day);
  const { scale, left, top } = landingMapCamera(lines, width, height);
  function screen([x, y]: Point): Point {
    return [(x - left) * scale, (y - top) * scale];
  }
  const markers = [lines[0]![0]!, ...lines.map(line => line[line.length - 1]!)].map(screen);
  const occupied: Bounds[] = markers.map(([x, y]) => ({
    left: x - 14,
    top: y - 14,
    width: 28,
    height: 28,
  }));
  occupied.push({
    left: width - 45,
    top: 0,
    width: 45,
    height: 58,
  }, {
    left: 0,
    top: height - 34,
    width,
    height: 34,
  });
  const screenRoute = lines.flat().map(screen);
  function available(box: Bounds) {
    return box.left >= 9 && box.left + box.width <= width - 9 && box.top >= 8 && box.top + box.height <= height - 8
      && !occupied.some(item => intersects(box, item)) && !crossesRoute(box, screenRoute);
  }
  const labels = placeStopLabels(names, markers, textWidths, available, occupied, width);
  const waterLabel = placeWaterLabel(day.district, screen, available, width, height);
  const city = screen([144, -974]);
  const showCity = city[0] > 44 && city[0] < width - 44 && city[1] > 42 && city[1] < height - 42
    && available({
      left: city[0] - 25,
      top: city[1] - 6,
      width: 50,
      height: 13,
    });
  const metres = [500, 200, 100, 50, 20, 10].find(m => m * scale <= (width < 500 ? 67 : 90)) ?? 10;
  const route = landingRoutePath(lines);
  return {
    scale,
    left,
    top,
    route,
    markers,
    labels,
    waterLabel,
    city,
    showCity,
    metres,
  };
}
