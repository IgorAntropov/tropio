import { randomUUID } from 'node:crypto';
import { SaxesParser } from 'saxes';
import { BffProblem } from '../../http/bff-problem.js';
import {
  distanceBetween,
  lineDistance,
  validCoordinate,
} from '../providers/geometry.js';
import type {
  GeoLine,
  TransportMode,
} from '../providers/geometry.js';
import { routeUuid } from './route-input.js';
import type { Snapshot } from './route-store.js';

const gpxNamespace = 'http://www.topografix.com/GPX/1/1';
const maxBytes = 512 * 1024;
const maxVertices = 10_000;
const maxSegments = 256;
const ignoredFields = ['elevation', 'time', 'other_features'] as const;
type IgnoredField = typeof ignoredFields[number];
type RouteFileFormat = 'gpx' | 'geojson';
type Vertex = GeoLine[number];
type Segment = { name?: string | null; geometry: { type: 'LineString'; coordinates: GeoLine } };
type Preview = { segments: Segment[]; ignored: IgnoredField[] };
type File = { format: RouteFileFormat; contents: string };

function invalid(): never {
  throw new BffProblem('INVALID_REQUEST');
}

function object(value: unknown, fields?: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (fields && Object.keys(value).some(key => !fields.includes(key)))) {
    invalid();
  }
  return value as Record<string, unknown>;
}

function fileFormat(value: unknown): RouteFileFormat {
  return value === 'gpx' || value === 'geojson' ? value : invalid();
}

function fileInput({ format, contents }: Record<string, unknown>): File {
  if (typeof contents !== 'string' || !contents.length || Buffer.byteLength(contents) > maxBytes) {
    invalid();
  }
  return { format: fileFormat(format), contents };
}

function cleanXmlText(text: string): string {
  return [...text].filter((character) => {
    const code = character.codePointAt(0)!;
    return code === 9 || code === 10 || code === 13
      || (code >= 32 && code < 0xd800) || (code >= 0xe000 && code <= 0xfffd) || code >= 0x10000;
  }).join('');
}

function segment(line: GeoLine, name: string | undefined, ignored: Set<IgnoredField>): Segment {
  const trimmed = name?.trim();
  const clean = trimmed && [...cleanXmlText(trimmed)].slice(0, 120).join('');
  if (clean !== trimmed) {
    ignored.add('other_features');
  }
  return { ...(clean ? { name: clean } : {}), geometry: { type: 'LineString', coordinates: line } };
}

function sameVertex(first: Vertex, second: Vertex) {
  return first[0] === second[0] && first[1] === second[1];
}

function position([lon, lat]: Vertex) {
  return { lon, lat };
}

function vertex(lon: unknown, lat: unknown): Vertex {
  if (typeof lon !== 'number' || typeof lat !== 'number' || !validCoordinate({ lon, lat })) {
    invalid();
  }
  return [lon, lat];
}

function gpxCoordinate(value: string | undefined) {
  if (!value || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(value.trim())) {
    invalid();
  }
  return Number(value);
}

function limits() {
  let vertices = 0;
  let segments = 0;
  return {
    addVertex() {
      if (++vertices > maxVertices) {
        invalid();
      }
    },
    addSegment() {
      if (++segments > maxSegments) {
        invalid();
      }
    },
  };
}

function readGpx(contents: string, ignored: Set<IgnoredField>): Segment[] {
  const parser = new SaxesParser({ xmlns: true });
  const path: string[] = [];
  const tracks: Segment[] = [];
  const routes: Segment[] = [];
  const counts = limits();
  let group: { kind: 'trk' | 'rte'; lines: GeoLine[]; name?: string } | undefined;
  let line: GeoLine | undefined;
  let nameOpen = false;
  const startLine = () => {
    counts.addSegment();
    line = [];
    group!.lines.push(line);
  };
  parser.on('doctype', invalid);
  parser.on('error', invalid);
  parser.on('opentag', (tag) => {
    const name = tag.uri === gpxNamespace ? tag.local : '';
    const parent = path.at(-1);
    const depth = path.push(name);
    if (depth > 32 || (depth === 1 && (name !== 'gpx' || tag.attributes.version?.value !== '1.1'))) {
      invalid();
    }
    if (depth === 2 && (name === 'trk' || name === 'rte')) {
      group = { kind: name, lines: [] };
      if (name === 'rte') {
        startLine();
      }
    }
    else if (depth === 3 && group && name === 'name') {
      group.name = '';
      nameOpen = true;
    }
    else if (depth === 3 && group?.kind === 'trk' && name === 'trkseg') {
      startLine();
    }
    else if (line && ((group?.kind === 'trk' && depth === 4 && parent === 'trkseg' && name === 'trkpt')
      || (group?.kind === 'rte' && depth === 3 && parent === 'rte' && name === 'rtept'))) {
      counts.addVertex();
      line.push(vertex(gpxCoordinate(tag.attributes.lon?.value), gpxCoordinate(tag.attributes.lat?.value)));
    }
    else if (line && ((group?.kind === 'trk' && depth === 5 && parent === 'trkpt') || (group?.kind === 'rte' && depth === 4 && parent === 'rtept'))
      && (name === 'ele' || name === 'time')) {
      ignored.add(name === 'ele' ? 'elevation' : 'time');
    }
    else if (depth > 1 && (name === 'wpt' || name === 'extensions')) {
      ignored.add('other_features');
    }
  });
  const readName = (text: string) => {
    if (nameOpen && path.length === 3 && group) {
      group.name += text;
    }
  };
  parser.on('text', readName);
  parser.on('cdata', readName);
  parser.on('closetag', () => {
    const depth = path.length;
    const name = path.pop();
    if (depth === 3 && name === 'name') {
      nameOpen = false;
    }
    if (depth === 3 && group?.kind === 'trk' && name === 'trkseg') {
      line = undefined;
    }
    if (depth === 2 && group) {
      const target = group.kind === 'trk' ? tracks : routes;
      for (const coordinates of group.lines) {
        if (coordinates.length >= 2) {
          target.push(segment(coordinates, group.name, ignored));
        }
        else {
          ignored.add('other_features');
        }
      }
      group = undefined;
      line = undefined;
    }
  });
  parser.write(contents).close();
  if (tracks.length && routes.length) {
    ignored.add('other_features');
  }
  return tracks.length ? tracks : routes;
}

function geoJsonObject(value: unknown) {
  const parsed = object(value);
  if ('crs' in parsed || typeof parsed.type !== 'string') {
    invalid();
  }
  return parsed;
}

function readGeoJson(contents: string, ignored: Set<IgnoredField>): Segment[] {
  let value: unknown;
  try {
    value = JSON.parse(contents);
  }
  catch {
    return invalid();
  }
  const root = geoJsonObject(value);
  const entries = root.type === 'FeatureCollection' ? root.features : [root];
  if (!Array.isArray(entries)) {
    invalid();
  }
  const segments: Segment[] = [];
  const counts = limits();
  for (const value of entries) {
    const entry = geoJsonObject(value);
    const feature = entry.type === 'Feature';
    if (root.type === 'FeatureCollection' && !feature) {
      invalid();
    }
    const properties = feature && entry.properties != null ? object(entry.properties) : {};
    const name = typeof properties.name === 'string' ? properties.name : undefined;
    if (['time', 'times', 'coordTimes'].some(key => Object.hasOwn(properties, key))) {
      ignored.add('time');
    }
    if ((properties.name !== undefined && name === undefined)
      || Object.keys(properties).some(key => !['name', 'time', 'times', 'coordTimes'].includes(key))) {
      ignored.add('other_features');
    }
    const geometry = feature && entry.geometry === null ? null : geoJsonObject(feature ? entry.geometry : entry);
    if (!geometry || (geometry.type !== 'LineString' && geometry.type !== 'MultiLineString')) {
      ignored.add('other_features');
      continue;
    }
    const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
    if (!Array.isArray(lines) || !lines.length) {
      invalid();
    }
    for (const line of lines) {
      counts.addSegment();
      if (!Array.isArray(line)) {
        invalid();
      }
      const coordinates = line.map((coordinate: unknown) => {
        counts.addVertex();
        if (!Array.isArray(coordinate) || coordinate.length < 2 || coordinate.length > 3) {
          return invalid();
        }
        if (coordinate.length === 3) {
          if (typeof coordinate[2] !== 'number' || !Number.isFinite(coordinate[2])) {
            invalid();
          }
          ignored.add('elevation');
        }
        return vertex(coordinate[0], coordinate[1]);
      });
      segments.push(segment(coordinates, name, ignored));
    }
  }
  return segments;
}

function splitLoop(line: GeoLine, total: number): GeoLine[] {
  const first = line[0]!;
  if (!sameVertex(first, line.at(-1)!)) {
    return [line];
  }
  let distance = 0;
  let split = 0;
  let midpointOffset = Infinity;
  for (let index = 1; index < line.length - 1; index += 1) {
    const current = line[index]!;
    distance += distanceBetween(position(line[index - 1]!), position(current));
    const offset = Math.abs(total / 2 - distance);
    if (!sameVertex(first, current) && distance >= 0.1 && total - distance >= 0.1 && offset < midpointOffset) {
      split = index;
      midpointOffset = offset;
    }
  }
  if (!split) {
    throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
  }
  return [line.slice(0, split + 1), line.slice(split)];
}

function topology(segments: Segment[]) {
  if (!segments.length) {
    throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
  }
  const tracks = segments.flatMap(({ geometry: { coordinates }, name }) => {
    const distance = lineDistance(coordinates);
    if (distance < 0.1) {
      throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
    }
    return splitLoop(coordinates, distance).map(line => ({ name, line }));
  });
  if (tracks.length > maxSegments || tracks.reduce((total, { line }) => total + line.length, 0) > maxVertices) {
    invalid();
  }
  return tracks;
}

export function routeFilePreview(body: unknown): Preview {
  const { format, contents } = fileInput(object(body, ['format', 'contents']));
  const ignored = new Set<IgnoredField>();
  const segments = format === 'gpx' ? readGpx(contents, ignored) : readGeoJson(contents, ignored);
  topology(segments);
  return { segments, ignored: ignoredFields.filter(field => ignored.has(field)) };
}

export function routeFileImport(body: unknown): File & { route_revision_id: string | null; transport_mode: TransportMode } {
  const input = object(body, ['format', 'contents', 'route_revision_id', 'transport_mode']);
  const { route_revision_id, transport_mode } = input;
  if (transport_mode !== 'foot' && transport_mode !== 'bicycle' && transport_mode !== 'car') {
    return invalid();
  }
  return {
    ...fileInput(input),
    route_revision_id: route_revision_id === null ? null : routeUuid(route_revision_id),
    transport_mode,
  };
}

export function routeFileExport(query: unknown) {
  const { format, route_revision_id } = object(query, ['format', 'route_revision_id']);
  return { format: fileFormat(format), revision: routeUuid(route_revision_id) };
}

export function routeFileSnapshot({ segments }: Preview, transport_mode: TransportMode): Snapshot {
  const points: Snapshot['points'] = [];
  let last: Vertex | undefined;
  const addPoint = (vertex: Vertex) => {
    const point = { point_id: randomUUID(), position: position(vertex) };
    points.push(point);
    return point;
  };
  const tracks: Snapshot['tracks'] = topology(segments).map(({ name, line }) => {
    const first = line[0]!;
    const start = last && sameVertex(last, first) ? points.at(-1)! : addPoint(first);
    last = line.at(-1)!;
    const end = addPoint(last);
    return {
      track_id: randomUUID(),
      start_point_id: start.point_id,
      end_point_id: end.point_id,
      geometry: { type: 'LineString', coordinates: line },
      geometry_preserved: true,
      build_mode: 'automatic',
      transport_mode,
      status: 'ready',
      distance_m: 0,
      ascent_m: null,
      descent_m: null,
      min_elevation_m: null,
      max_elevation_m: null,
      ...(name ? { name } : {}),
    };
  });
  return {
    points,
    tracks,
    dependencies: [],
    surfaces: [],
  };
}

function xmlName(name: string) {
  return cleanXmlText(name).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function decimal(value: number) {
  const text = String(value);
  const negative = /^(-?)(\d)(?:\.(\d+))?e-(\d+)$/u.exec(text);
  if (negative) {
    return `${negative[1]}0.${'0'.repeat(Number(negative[4]) - 1)}${negative[2]}${negative[3] ?? ''}`;
  }
  return text;
}

export function serializeRouteFile(format: RouteFileFormat, segments: Segment[]): string {
  if (format === 'geojson') {
    return JSON.stringify({
      type: 'FeatureCollection',
      features: segments.map(({ name, geometry }) => ({ type: 'Feature', properties: name ? { name } : {}, geometry })),
    });
  }
  const tracks = segments.map(({ name, geometry }) => {
    const title = name ? `<name>${xmlName(name)}</name>` : '';
    const points = geometry.coordinates.map(([lon, lat]) => `<trkpt lat="${decimal(lat)}" lon="${decimal(lon)}"/>`).join('');
    return `<trk>${title}<trkseg>${points}</trkseg></trk>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx xmlns="${gpxNamespace}" version="1.1" creator="Тру-ла-ла">${tracks.join('\n')}</gpx>`;
}
