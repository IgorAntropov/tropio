import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import process from 'node:process';
import { gzipSync } from 'node:zlib';
import { VectorTile } from '@mapbox/vector-tile';
import { bboxClip } from '@turf/bbox-clip';
import Pbf from 'pbf';
import { PMTiles } from 'pmtiles';

const archiveUrl = 'https://btrfs.openfreemap.com/areas/planet/20261122_124456_pt/tiles.pmtiles';
const archiveEtag = '"d053f99e98512fb458c31cd322376c2b-9285"';
const archiveSize = 87_618_190_068;
const zoom = 14;
const bounds = [84.90, 56.427, 84.99, 56.51];
const output = new URL('../../frontend/server/assets/offline-map/tomsk.geojson.gz', import.meta.url);
const layers = ['landuse', 'landcover', 'park', 'water', 'waterway', 'transportation'];
const landuseClasses = new Set(['residential', 'commercial', 'industrial', 'cemetery', 'university', 'school']);
const lineTypes = new Set(['LineString', 'MultiLineString']);
const areaTypes = new Set(['Polygon', 'MultiPolygon']);

let rangeBytes = 0;

const archive = new PMTiles({
  getKey: () => archiveUrl,
  async getBytes(offset, length) {
    rangeBytes += length;
    if (rangeBytes > 8 * 1024 * 1024) {
      throw new Error('The requested archive ranges exceed the extraction limit');
    }
    const range = `${offset}-${offset + length - 1}`;
    const response = await fetch(archiveUrl, {
      headers: { 'range': `bytes=${range}`, 'user-agent': 'Trulala offline map extraction' },
      redirect: 'error',
      signal: AbortSignal.timeout(25_000),
    });
    if (response.status !== 206 || response.headers.get('content-range') !== `bytes ${range}/${archiveSize}`
      || response.headers.get('etag') !== archiveEtag) {
      await response.body?.cancel();
      throw new Error(`Unexpected archive response for byte range ${range} (${response.status})`);
    }
    const data = await response.arrayBuffer();
    if (data.byteLength !== length) {
      throw new Error(`Incomplete archive response for byte range ${range}`);
    }
    return { data, etag: archiveEtag };
  },
});

function tileXY(lon, lat) {
  const scale = 2 ** zoom;
  return [
    Math.floor((lon + 180) * scale / 360),
    Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) * scale / 2),
  ];
}

function tileBounds(x, y) {
  const scale = 2 ** zoom;
  const lon = column => column * 360 / scale - 180;
  const lat = row => Math.atan(Math.sinh(Math.PI * (1 - 2 * row / scale))) * 180 / Math.PI;
  return [lon(x), lat(y + 1), lon(x + 1), lat(y)];
}

function clipBounds([west, south, east, north], [left, bottom, right, top]) {
  return [Math.max(west, left), Math.max(south, bottom), Math.min(east, right), Math.min(north, top)];
}

function roundPath(path) {
  return path.map(point => point.map(value => Number(value.toFixed(5))))
    .filter(([lon, lat], index, points) => index === 0 || lon !== points[index - 1][0] || lat !== points[index - 1][1]);
}

function hasArea(ring) {
  if (ring.length < 4) {
    return false;
  }
  const [originX, originY] = ring[0];
  const area = ring.slice(1).reduce((total, [x, y], index) => {
    const [previousX, previousY] = ring[index];
    return total + (previousX - originX) * (y - originY) - (x - originX) * (previousY - originY);
  }, 0);
  return Math.abs(area) >= 1e-14;
}

function roundPolygon(rings) {
  const [outer, ...holes] = rings.map(roundPath);
  return outer && hasArea(outer) ? [outer, ...holes.filter(hasArea)] : [];
}

function roundGeometry({ type, coordinates }) {
  const rounded = {
    LineString: () => {
      const line = roundPath(coordinates);
      return line.length >= 2 ? line : [];
    },
    MultiLineString: () => coordinates.map(roundPath).filter(line => line.length >= 2),
    Polygon: () => roundPolygon(coordinates),
    MultiPolygon: () => coordinates.map(roundPolygon).filter(polygon => polygon.length),
  }[type]();
  return rounded.length ? { type, coordinates: rounded } : undefined;
}

function layerFeatures(layer, tileLayer, x, y, clip) {
  const types = layer === 'transportation' || layer === 'waterway' ? lineTypes : areaTypes;
  const features = [];
  for (let index = 0; index < tileLayer.length; index++) {
    const item = tileLayer.feature(index);
    const kind = item.properties.class || layer;
    if (layer === 'landuse' && !landuseClasses.has(kind)) {
      continue;
    }
    const feature = item.toGeoJSON(x, y, zoom);
    if (!types.has(feature.geometry.type)) {
      continue;
    }
    const geometry = roundGeometry(bboxClip(feature, clip).geometry);
    if (geometry) {
      features.push({ type: 'Feature', properties: { layer, class: kind }, geometry });
    }
  }
  return features;
}

async function readTile([x, y]) {
  const result = await archive.getZxy(zoom, x, y);
  if (!result) {
    throw new Error(`Missing source tile ${zoom}/${x}/${y}`);
  }
  const tile = new VectorTile(new Pbf(new Uint8Array(result.data)));
  const clip = clipBounds(bounds, tileBounds(x, y));
  return layers.flatMap(layer => tile.layers[layer] ? layerFeatures(layer, tile.layers[layer], x, y, clip) : []);
}

const [west, south, east, north] = bounds;
const [left, top] = tileXY(west, north);
const [right, bottom] = tileXY(east, south);
const tiles = Array.from({ length: right - left + 1 }, (_, dx) =>
  Array.from({ length: bottom - top + 1 }, (_, dy) => [left + dx, top + dy])).flat();

const metadata = await archive.getMetadata();
const features = [];
for (let index = 0; index < tiles.length; index += 4) {
  features.push(...(await Promise.all(tiles.slice(index, index + 4).map(readTile))).flat());
}
const source = {
  url: archiveUrl,
  etag: archiveEtag,
  osmDate: metadata.osm_date,
  version: '20261122_124456_pt',
  zoom,
  tileCount: tiles.length,
  attribution: '© OpenStreetMap contributors · © OpenMapTiles · OpenFreeMap',
  license: 'https://opendatacommons.org/licenses/odbl/1-0/',
};
const collection = `${JSON.stringify({
  type: 'FeatureCollection',
  bbox: bounds,
  source,
  features,
})}\n`;
await writeFile(output, gzipSync(collection, { level: 9 }));
process.stdout.write(`${features.length} features in ${tiles.length} tiles, ${rangeBytes} source bytes, SHA-256 ${createHash('sha256').update(collection).digest('hex')}\n`);
