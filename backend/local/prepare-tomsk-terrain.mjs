import { Buffer } from 'node:buffer';
import { log } from 'node:console';
import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import {
  dirname,
  join,
} from 'node:path';
import {
  fileURLToPath,
  URL,
} from 'node:url';
import { fromArrayBuffer } from 'geotiff';
import sharp from 'sharp';

const sourceDirectory = new URL('../../.local/geo-data/copernicus/', import.meta.url);
const terrainDirectory = fileURLToPath(new URL('../../.local/geo-data/terrain/', import.meta.url));
const outputDirectory = join(terrainDirectory, 'tomsk');
const sourceId = 'N56_00_E084_00';
const sourceFile = `Copernicus_DSM_COG_10_${sourceId}_DEM.tif`;
const pilotBounds = [84.90, 56.42, 84.98, 56.49];
const zooms = [12, 13];
const tileSize = 256;
const radians = Math.PI / 180;
const attribution = 'Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.';
const license = 'https://dataspace.copernicus.eu/sites/default/files/media/files/2025-06/copernicus_contributing_mission_data_access_v2_cop_dem_licenses.pdf#page=23';

function longitude(x, scale) {
  return x / scale * 360 - 180;
}

function latitude(y, scale) {
  return Math.atan(Math.sinh(Math.PI * (1 - 2 * y / scale))) / radians;
}

function tileX(lon, scale) {
  return Math.floor((lon + 180) * scale / 360);
}

function tileY(lat, scale) {
  return Math.floor((1 - Math.asinh(Math.tan(lat * radians)) / Math.PI) * scale / 2);
}

function tilesForZoom(zoom, sourceBounds) {
  const scale = 2 ** zoom;
  const [west, south, east, north] = pilotBounds;
  const [sourceWest, sourceSouth, sourceEast, sourceNorth] = sourceBounds;
  let left = tileX(west, scale) - 1;
  let right = tileX(east, scale) + 1;
  let top = tileY(north, scale) - 1;
  let bottom = tileY(south, scale) + 1;
  while (longitude(left, scale) < sourceWest) {
    left++;
  }
  while (longitude(right + 1, scale) > sourceEast) {
    right--;
  }
  while (latitude(top, scale) > sourceNorth) {
    top++;
  }
  while (latitude(bottom + 1, scale) < sourceSouth) {
    bottom--;
  }
  const bounds = [longitude(left, scale), latitude(bottom + 1, scale), longitude(right + 1, scale), latitude(top, scale)];
  if (bounds[0] > west || bounds[1] > south || bounds[2] < east || bounds[3] < north) {
    throw new Error(`The Copernicus cell cannot cover the pilot with complete z${zoom} tiles`);
  }
  const tiles = [];
  for (let x = left; x <= right; x++) {
    for (let y = top; y <= bottom; y++) {
      tiles.push({ zoom, x, y });
    }
  }
  return { zoom, bounds, tiles };
}

async function createSampler(image) {
  const [originLon, originLat] = image.getOrigin();
  const [stepLon, stepLat] = image.getResolution();
  if (image.getGeoKeys().GeographicTypeGeoKey !== 4326 || stepLon <= 0 || stepLat >= 0
    || ![originLon, originLat, stepLon, stepLat].every(Number.isFinite)) {
    throw new Error('Expected a north-up Copernicus raster in EPSG:4326');
  }
  const pixelOffset = image.pixelIsArea() ? 0.5 : 0;
  const west = originLon + pixelOffset * stepLon;
  const north = originLat + pixelOffset * stepLat;
  const width = image.getWidth();
  const height = image.getHeight();
  const noData = image.getGDALNoData();
  const raster = await image.readRasters({ samples: [0], interleave: true });

  return (lon, lat) => {
    const column = (lon - west) / stepLon;
    const row = (lat - north) / stepLat;
    const left = Math.floor(column);
    const top = Math.floor(row);
    if (left < 0 || top < 0 || left + 1 >= width || top + 1 >= height) {
      throw new Error(`Incomplete DEM coverage at ${lon}, ${lat}`);
    }
    const index = top * width + left;
    const pixels = [raster[index], raster[index + 1], raster[index + width], raster[index + width + 1]];
    if (pixels.some(value => value === noData || !Number.isFinite(value))) {
      throw new Error(`Missing DEM elevation at ${lon}, ${lat}`);
    }
    const x = column - left;
    const y = row - top;
    return (pixels[0] * (1 - x) + pixels[1] * x) * (1 - y) + (pixels[2] * (1 - x) + pixels[3] * x) * y;
  };
}

async function encodeTile(tile, sample) {
  const scale = 2 ** tile.zoom * tileSize;
  const raw = Buffer.alloc(tileSize * tileSize * 3);
  const longitudes = Array.from({ length: tileSize }, (_, x) => longitude(tile.x * tileSize + x + 0.5, scale));
  const latitudes = Array.from({ length: tileSize }, (_, y) => latitude(tile.y * tileSize + y + 0.5, scale));
  for (let row = 0; row < tileSize; row++) {
    for (let column = 0; column < tileSize; column++) {
      const elevation = sample(longitudes[column], latitudes[row]);
      const encoded = Math.round((elevation + 32_768) * 256);
      if (encoded < 0 || encoded > 0xFF_FF_FF) {
        throw new Error(`Cannot encode ${elevation} m in Terrarium`);
      }
      raw.writeUIntBE(encoded, (row * tileSize + column) * 3, 3);
    }
  }
  const png = await sharp(raw, { raw: { width: tileSize, height: tileSize, channels: 3 } }).png().toBuffer();
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  if (info.width !== tileSize || info.height !== tileSize || info.channels !== 3 || !data.equals(raw)) {
    throw new Error(`PNG changed elevation values for ${tile.zoom}/${tile.x}/${tile.y}`);
  }
  return png;
}

async function publish(files) {
  await mkdir(terrainDirectory, { recursive: true });
  const staging = await mkdtemp(join(terrainDirectory, 'tomsk-'));
  try {
    for (const [path, content] of files) {
      const target = join(staging, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
    }
    for (const path of files.keys()) {
      const target = join(outputDirectory, path);
      await mkdir(dirname(target), { recursive: true });
      await rename(join(staging, path), target);
    }
  }
  finally {
    await rm(staging, { recursive: true, force: true });
  }
}

const manifest = JSON.parse(await readFile(new URL('tomsk.json', sourceDirectory), 'utf8'));
const source = manifest.tiles?.[sourceId];
if (manifest.source !== 'copernicus-dem-glo-30-public' || manifest.vertical_datum !== 'EGM2008'
  || source?.file !== sourceFile || !/^[0-9a-f]{64}$/.test(source.sha256)) {
  throw new Error('Invalid Tomsk Copernicus manifest');
}
const rasterFile = await readFile(new URL(sourceFile, sourceDirectory));
const sha256 = createHash('sha256').update(rasterFile).digest('hex');
if (sha256 !== source.sha256) {
  throw new Error('Tomsk Copernicus SHA-256 mismatch');
}
const tiff = await fromArrayBuffer(rasterFile.buffer.slice(rasterFile.byteOffset, rasterFile.byteOffset + rasterFile.byteLength));
const image = await tiff.getImage();
const sample = await createSampler(image);
const coverage = zooms.map(zoom => tilesForZoom(zoom, image.getBoundingBox()));
const files = new Map();
for (const { tiles } of coverage) {
  for (const tile of tiles) {
    files.set(`${tile.zoom}/${tile.x}/${tile.y}.png`, await encodeTile(tile, sample));
  }
}
const bytes = Array.from(files.values()).reduce((total, png) => total + png.length, 0);
files.set('NOTICE.txt', [
  attribution,
  '',
  'Организации, отвечающие за программу Copernicus по закону или по поручению, не несут ответственности за любое использование Copernicus WorldDEM-30.',
  '',
  'Source: Copernicus DEM GLO-30 Public (2021), https://registry.opendata.aws/copernicus-dem/',
  `Source raster: ${sourceFile} (${manifest.version}, SHA-256 ${sha256})`,
  'Adaptation: regional cutout, bilinear reprojection to EPSG:3857 and Terrarium encoding of EGM2008 elevations.',
  `Licence: ${license}`,
  '',
].join('\n'));
await publish(files);
log(JSON.stringify({
  tiles: coverage.reduce((count, level) => count + level.tiles.length, 0),
  bytes,
  coverage: coverage.map(({ zoom, bounds, tiles }) => ({ zoom, bounds, tiles: tiles.length })),
}, null, 2));
