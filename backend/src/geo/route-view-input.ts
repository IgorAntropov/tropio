import { BffProblem } from '../http/bff-problem.js';

function finiteDecimal(value: unknown): number {
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return number;
}

function viewportBounds(value: unknown): [number, number, number, number] {
  if (typeof value !== 'string') {
    throw new BffProblem('INVALID_REQUEST');
  }
  const parts = value.split(',');
  if (parts.length !== 4) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const bbox = parts.map(finiteDecimal) as [number, number, number, number];
  const [west, south, east, north] = bbox;
  if (Math.abs(west) > 180 || Math.abs(east) > 180 || south < -90 || north > 90
    || south >= north || west === east || (west === 180 && east === -180)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return bbox;
}

export const viewportQueryKeys = ['bbox', 'zoom', 'cursor'];

export function viewportQuery(input: Record<string, unknown>) {
  const bbox = viewportBounds(input.bbox);
  const zoom = finiteDecimal(input.zoom);
  const { cursor } = input;
  if (zoom < 0 || zoom > 24 || (cursor !== undefined && (typeof cursor !== 'string' || !/^[A-Za-z0-9_-]{1,512}$/.test(cursor)))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { bbox, zoom, ...(cursor === undefined ? {} : { cursor }) };
}
