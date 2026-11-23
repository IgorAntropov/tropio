import type { Point } from './landing-days';

export interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function clearance(a: LabelBox, b: LabelBox) {
  return Math.max(a.x - b.x - b.width, b.x - a.x - a.width, a.y - b.y - b.height, b.y - a.y - a.height);
}

export function walkerLabelOpacity(walker: LabelBox, label: LabelBox, margin: number) {
  return Math.min(1, Math.max(0, (clearance(walker, label) + 1) / margin));
}

function candidates([x, y]: Point, width: number, height: number, region: LabelBox, markers: LabelBox[]) {
  const result: { box: LabelBox; cost: number }[] = [];
  const seen = new Set<string>();
  for (let dx = -width - 50; dx <= 50; dx += 5) {
    for (let dy = -height - 50; dy <= 50; dy += 5) {
      const left = Math.min(region.x + region.width - width - 2, Math.max(region.x + 2, x + dx));
      const top = Math.min(region.y + region.height - height - 2, Math.max(region.y + 27, y + dy));
      const key = Math.round(left) + ':' + Math.round(top);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      const box = {
        x: left,
        y: top,
        width,
        height,
      };
      if (markers.some(marker => clearance(box, marker) < 0)) {
        continue;
      }
      const edgeX = Math.max(0, left - x, x - left - width);
      const edgeY = Math.max(0, top - y, y - top - height);
      const cost = Math.hypot(edgeX, edgeY)
        + 0.12 * Math.abs(y - top - height / 2)
        + 0.06 * Math.abs(x - left - width / 2)
        + (left < x ? 0.35 : 0);
      result.push({ box, cost });
    }
  }
  return result.sort((first, second) => first.cost - second.cost);
}

export function placeMeetingLabels(sites: Point[], widths: number[], meeting: number, font: number, region: LabelBox) {
  const markers = sites.map(([x, y], index) => index === meeting
    ? {
        x: x - 16,
        y: y - 39,
        width: 32,
        height: 56,
      }
    : {
        x: x - 12,
        y: y - 12,
        width: 24,
        height: 24,
      });
  const choices = sites.map((site, index) => candidates(site, widths[index]!, index === meeting ? 37 : font + 6, region, markers));
  const others = sites.map((_, index) => index).filter(index => index !== meeting);
  const orders = [others, [...others].reverse()];
  let bestCost = Infinity;
  let boxes: (LabelBox | undefined)[] = [];
  for (const caption of choices[meeting]!) {
    if (caption.cost > bestCost) {
      break;
    }
    for (const order of orders) {
      const used = [caption.box];
      const assigned: LabelBox[] = [];
      assigned[meeting] = caption.box;
      let cost = caption.cost;
      for (const index of order) {
        const next = choices[index]!.find(({ box }) => used.every(other => clearance(box, other) >= 0));
        if (!next) {
          break;
        }
        assigned[index] = next.box;
        used.push(next.box);
        cost += next.cost * 0.42;
      }
      if (used.length === sites.length && cost < bestCost) {
        bestCost = cost;
        boxes = assigned;
      }
    }
  }
  if (!boxes.length) {
    const occupied: LabelBox[] = [];
    for (const index of [meeting, ...others]) {
      const option = choices[index]!.find(({ box }) => occupied.every(other => clearance(box, other) >= 0));
      if (option) {
        occupied.push(option.box);
        boxes[index] = option.box;
      }
    }
  }
  return boxes.map((box, i) => box && { ...box, x: box.x - sites[i]![0], y: box.y - sites[i]![1] });
}
