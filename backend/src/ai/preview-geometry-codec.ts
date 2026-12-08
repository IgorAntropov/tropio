import type { GeoLine } from '../geo/providers/index.js';
import { validCoordinate } from '../geo/providers/geometry.js';
import { BffProblem } from '../http/bff-problem.js';

const scale = 1e6;
const characterOffset = 63;
const chunkMask = 31;
const continuationBit = 32;

function encodeDelta(delta: number) {
  let value = delta < 0 ? -2 * delta - 1 : 2 * delta;
  let encoded = '';
  while (value >= continuationBit) {
    encoded += String.fromCharCode(characterOffset + continuationBit + (value & chunkMask));
    value >>>= 5;
  }
  return encoded + String.fromCharCode(characterOffset + value);
}

export function packPreviewGeometry(geometry: GeoLine): GeoLine | string {
  let previousLon = 0;
  let previousLat = 0;
  let packed = '';
  for (const [lon, lat] of geometry) {
    const column = Math.round(lon * scale);
    const row = Math.round(lat * scale);
    if (!validCoordinate({ lon, lat }) || column / scale !== lon || row / scale !== lat) {
      return geometry;
    }
    packed += encodeDelta(column - previousLon) + encodeDelta(row - previousLat);
    previousLon = column;
    previousLat = row;
  }
  return packed;
}

export function unpackPreviewGeometry(packed: string, maximumPoints: number): GeoLine {
  let index = 0;
  function readDelta() {
    let value = 0;
    for (let shift = 0; shift <= 25 && index < packed.length; shift += 5) {
      const chunk = packed.charCodeAt(index++) - characterOffset;
      if (chunk < 0 || chunk >= continuationBit * 2) {
        break;
      }
      value |= (chunk & chunkMask) << shift;
      if (chunk < continuationBit) {
        return value % 2 ? -(value + 1) / 2 : value / 2;
      }
    }
    throw new BffProblem('INVALID_REQUEST');
  }

  const geometry: GeoLine = [];
  let previousLon = 0;
  let previousLat = 0;
  while (index < packed.length) {
    if (geometry.length >= maximumPoints) {
      throw new BffProblem('INVALID_REQUEST');
    }
    previousLon += readDelta();
    previousLat += readDelta();
    const lon = previousLon / scale;
    const lat = previousLat / scale;
    if (!validCoordinate({ lon, lat })) {
      throw new BffProblem('INVALID_REQUEST');
    }
    geometry.push([lon, lat]);
  }
  return geometry;
}
