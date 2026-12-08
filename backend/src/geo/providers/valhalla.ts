import { BffProblem } from '../../http/bff-problem.js';
import {
  distanceBetween,
  distanceFromPointToLine,
  lineDistance,
  validCoordinate,
} from './geometry.js';
import type {
  GeoLine,
  LonLat,
  TransportMode,
} from './geometry.js';

export type Coverage = [west: number, south: number, east: number, north: number];
type BuildMode = 'automatic' | 'straight';
type Reason = 'no_edge' | 'disconnected' | 'outside_coverage';
type Endpoint = { requested: LonLat; snapped: LonLat | null; distance_m: number | null };

export type PreviewRequest = {
  from: LonLat;
  to: LonLat;
  transport_mode: TransportMode;
  build_mode: BuildMode;
  signal?: AbortSignal;
  graphVersion?: string;
  includeBorders?: boolean;
  avoidBorders?: boolean;
  routeOnly?: boolean;
};
type Alternative = {
  build_mode: BuildMode;
  transport_mode: TransportMode;
  geometry: GeoLine;
  distance_m: number;
  duration_s: number | null;
  connection?: 'snapped_finish';
  warning?: 'unverified_passability';
};
type BorderCrossing = { from: string; to: string };
type RouteBorderCrossing = BorderCrossing & { start: unknown; end: unknown };

export type Preview = {
  status: 'available' | 'unavailable';
  reason?: Reason;
  from: Endpoint;
  to: Endpoint;
  geometry: GeoLine | null;
  distance_m: number | null;
  duration_s: number | null;
  provider: string | null;
  graph_version: string | null;
  alternatives: Alternative[];
  borders?: readonly BorderCrossing[];
  toll?: boolean;
  distanceLimitExceeded?: true;
};

export type ValhallaOptions = {
  valhallaUrl?: string;
  graphVersion?: string;
  coverage?: Coverage[];
  snapLimitM?: number;
  fetcher?: typeof fetch;
  timeoutMs?: number;
  liveGraph?: boolean;
};

const costing = { car: 'auto', bicycle: 'bicycle', foot: 'pedestrian' } as const;
const countryCrossingPenaltySeconds = 43_200;
const maxBorderBypassAttempts = 2;
const maxExcludedBorderLocations = 16;
const borderBypassCarTimeoutMs = 20_000;
const roadPointRadiusM = 300;
const maxResponseBytes = 2_097_152;
const seasonalCrossingName = /(?:зимн|ледов|льдов).*переправ|(?:ice|winter)\s+(?:road|crossing)/iu;
const lowerBestyakhYakutskIceRoad = { lon: 129.8836892, lat: 62.0224247 };
const iceRoadProtectionRadiusM = 600;

export function usesLowerBestyakhIceRoad(geometry: GeoLine) {
  return distanceFromPointToLine(lowerBestyakhYakutskIceRoad, geometry) <= iceRoadProtectionRadiusM;
}

function unsetEndpoint(requested: LonLat): Endpoint {
  return { requested, snapped: null, distance_m: null };
}

function snappedEndpoint(requested: LonLat, [lon, lat]: GeoLine[number]): Endpoint {
  const snapped = { lon, lat };
  return { requested, snapped, distance_m: distanceBetween(requested, snapped) };
}

function insideCoverage({ lon, lat }: LonLat, [west, south, east, north]: Coverage): boolean {
  const longitudeInRange = west <= east ? lon >= west && lon <= east : lon >= west || lon <= east;
  return longitudeInRange && lat >= south && lat <= north;
}

function configuredCoverage(): Coverage[] {
  const raw = process.env.TROPIO_VALHALLA_COVERAGE;
  if (!raw) {
    return [];
  }
  const coverage: unknown = JSON.parse(raw);
  if (!Array.isArray(coverage) || coverage.some((bounds: unknown) => !validBounds(bounds))) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return coverage as Coverage[];
}

function validBounds(bounds: unknown): bounds is Coverage {
  if (!Array.isArray(bounds) || bounds.length !== 4 || !bounds.every((value: unknown) => typeof value === 'number')) {
    return false;
  }
  const [west, south, east, north] = bounds as Coverage;
  return south <= north && validCoordinate({ lon: west, lat: south }) && validCoordinate({ lon: east, lat: north });
}

function routingLocation({ lon, lat }: LonLat, radius: number) {
  return {
    lon,
    lat,
    radius,
    search_cutoff: radius,
    search_filter: { exclude_ferry: true },
  };
}

function decodePolyline(shape: string): GeoLine {
  if (typeof shape !== 'string') {
    throw new Error('Missing Valhalla shape');
  }
  let index = 0;
  function readDelta(): number {
    let value = 0;
    for (let power = 1; power <= 32 ** 5; power *= 32) {
      const part = shape.charCodeAt(index++) - 63;
      if (!(part >= 0 && part <= 63)) {
        break;
      }
      value += (part % 32) * power;
      if (part < 32) {
        return value % 2 ? -(value + 1) / 2 : value / 2;
      }
    }
    throw new Error('Invalid Valhalla shape');
  }

  const line: GeoLine = [];
  let latitude = 0;
  let longitude = 0;
  while (index < shape.length) {
    latitude += readDelta();
    longitude += readDelta();
    const coordinate = { lon: longitude / 1e6, lat: latitude / 1e6 };
    if (!validCoordinate(coordinate)) {
      throw new Error('Invalid Valhalla coordinate');
    }
    line.push([coordinate.lon, coordinate.lat]);
  }
  if (line.length < 2) {
    throw new Error('Insufficient Valhalla shape');
  }
  return line;
}

async function responseData<T = ValhallaResponse>(response: Response): Promise<T> {
  if (!response.body) {
    throw new Error('Missing Valhalla response');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      bytes += chunk.value.length;
      if (bytes > maxResponseBytes) {
        throw new Error('Oversized Valhalla response');
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as T;
  }
  finally {
    await reader.cancel();
  }
}

function nearestRoadPoint(result: unknown, from: LonLat, coverage: Coverage[]): LonLat | undefined {
  if (!Array.isArray(result) || result.length !== 1) {
    throw new Error('Invalid Valhalla locate response');
  }
  const location: unknown = result[0];
  if (typeof location !== 'object' || location === null || !('edges' in location)
    || (location.edges !== null && !Array.isArray(location.edges))) {
    throw new Error('Invalid Valhalla locate edges');
  }
  let nearest: LonLat | undefined;
  let nearestDistance = Infinity;
  const edges: unknown[] = location.edges ?? [];
  for (const edge of edges) {
    if (typeof edge !== 'object' || edge === null || !('correlated_lon' in edge) || !('correlated_lat' in edge)
      || typeof edge.correlated_lon !== 'number' || typeof edge.correlated_lat !== 'number') {
      throw new Error('Missing Valhalla locate coordinate');
    }
    const point = { lon: edge.correlated_lon, lat: edge.correlated_lat };
    if (!validCoordinate(point)) {
      throw new Error('Invalid Valhalla locate coordinate');
    }
    const distance = distanceBetween(from, point);
    if (distance <= roadPointRadiusM && distance < nearestDistance
      && (!coverage.length || coverage.some(bounds => insideCoverage(point, bounds)))) {
      nearest = point;
      nearestDistance = distance;
    }
  }
  return nearest;
}

type ValhallaAdminSummary = {
  admins?: unknown;
  admin_crossings?: unknown;
};

const regionName = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });

function countryCode(admin: { country_code?: unknown } | null): string | undefined {
  const value = admin?.country_code;
  if (typeof value !== 'string' || !/^[a-zA-Z]{2}$/u.test(value)) {
    return;
  }
  const code = value.toUpperCase();
  if (!['EU', 'EZ', 'QO', 'UN', 'ZZ'].includes(code) && regionName.of(code)) {
    return code;
  }
}

function validIndex(value: unknown, length: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < length;
}

function readBorders({ admins, admin_crossings: crossings }: ValhallaAdminSummary): RouteBorderCrossing[] | undefined {
  if (!Array.isArray(admins) || !admins.length) {
    return;
  }
  const codes = admins.map(countryCode);
  if (codes.some(code => !code)) {
    return;
  }
  if (codes.length === 1 && crossings === undefined) {
    return [];
  }
  if (!Array.isArray(crossings)) {
    return;
  }
  const borders: RouteBorderCrossing[] = [];
  const seenCountries = new Set<string>();
  let previousTarget: number | undefined;
  for (const crossing of crossings) {
    const from = crossing?.from_admin_index;
    const to = crossing?.to_admin_index;
    if (!validIndex(from, codes.length) || !validIndex(to, codes.length) || from === to
      || (previousTarget !== undefined && from !== previousTarget)) {
      return;
    }
    const fromCountry = codes[from]!;
    const toCountry = codes[to]!;
    seenCountries.add(fromCountry);
    seenCountries.add(toCountry);
    if (fromCountry !== toCountry) {
      borders.push({
        from: fromCountry,
        to: toCountry,
        start: crossing.begin_shape_index ?? crossing.from_shape_index,
        end: crossing.end_shape_index ?? crossing.to_shape_index,
      });
    }
    previousTarget = to;
  }
  const countryCount = new Set(codes).size;
  if (countryCount === 1 || seenCountries.size === countryCount) {
    return borders;
  }
}

function borderLocations(borders: readonly RouteBorderCrossing[], geometry: GeoLine, excluded: readonly LonLat[]) {
  const locations = [...excluded];
  for (const { start, end } of borders) {
    if (locations.length >= maxExcludedBorderLocations) {
      break;
    }
    if (!validIndex(start, geometry.length) || !validIndex(end, geometry.length) || start >= end) {
      continue;
    }
    const index = Math.floor((start + end) / 2);
    const [lon, lat] = geometry[index]!;
    const [nextLon, nextLat] = geometry[index + 1]!;
    const average = (lon + nextLon) / 2;
    const midpoint = {
      lon: Math.abs(nextLon - lon) <= 180 ? average : (average >= 0 ? average - 180 : average + 180),
      lat: (lat + nextLat) / 2,
    };
    if (!locations.some(point => point.lon === midpoint.lon && point.lat === midpoint.lat)) {
      locations.push(midpoint);
    }
  }
  return locations;
}

type ValhallaResponse = {
  error_code?: number;
  version?: unknown;
  tileset_last_modified?: unknown;
  trip?: {
    status: number;
    summary?: ValhallaAdminSummary & { time: number; has_ferry?: boolean; has_toll?: unknown };
    legs?: {
      shape: string;
      summary?: ValhallaAdminSummary & { has_ferry?: boolean; has_toll?: unknown };
      maneuvers?: { street_names?: unknown }[];
    }[];
  };
};

export class Valhalla {
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly options: ValhallaOptions) {
    this.fetcher = options.fetcher ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 5000;
  }

  async routingGraph(signal?: AbortSignal): Promise<string> {
    try {
      const base = this.options.valhallaUrl ?? process.env.TROPIO_VALHALLA_URL;
      if (!base) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      const url = new URL('status', `${base.replace(/\/+$/, '')}/`);
      const timeout = AbortSignal.timeout(this.timeoutMs);
      const response = await this.fetcher(url, {
        headers: { accept: 'application/json' },
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const result = await responseData(response);
      if (!response.ok || typeof result.version !== 'string' || !result.version.trim()
        || !Number.isSafeInteger(result.tileset_last_modified)) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return `${result.version}/${String(result.tileset_last_modified)}`;
    }
    catch {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
  }

  async locateRoadPoint(point: LonLat, signal: AbortSignal): Promise<LonLat | undefined> {
    signal.throwIfAborted();
    if (!validCoordinate(point)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    try {
      const base = this.options.valhallaUrl ?? process.env.TROPIO_VALHALLA_URL;
      if (!base) {
        throw new Error('Valhalla graph is unconfigured');
      }
      const coverage = this.options.coverage ?? configuredCoverage();
      if (coverage.some(bounds => !validBounds(bounds))) {
        throw new Error('Invalid Valhalla coverage');
      }
      if (coverage.length && !coverage.some(bounds => insideCoverage(point, bounds))) {
        return;
      }
      const url = new URL('locate', `${base.replace(/\/+$/, '')}/`);
      const response = await this.fetcher(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'accept': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]),
        body: JSON.stringify({
          locations: [routingLocation(point, roadPointRadiusM)],
          costing: costing.car,
          costing_options: { auto: { use_ferry: 0, exclude_ferries: true } },
        }),
      });
      const result = await responseData<unknown>(response);
      signal.throwIfAborted();
      if (!response.ok) {
        if (response.status === 400 && typeof result === 'object' && result !== null && 'error_code' in result && result.error_code === 171) {
          return;
        }
        throw new Error('Invalid Valhalla locate response');
      }
      return nearestRoadPoint(result, point, coverage);
    }
    catch {
      signal.throwIfAborted();
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
  }

  async preview(request: PreviewRequest): Promise<Preview> {
    const { from, to, build_mode: buildMode, transport_mode: transportMode } = request;
    if (!validCoordinate(from) || !validCoordinate(to) || !Object.hasOwn(costing, transportMode)
      || (buildMode !== 'straight' && buildMode !== 'automatic') || (buildMode === 'straight' && request.avoidBorders)) {
      throw new BffProblem('INVALID_REQUEST');
    }

    const geometry: GeoLine = [[from.lon, from.lat], [to.lon, to.lat]];
    const straight = {
      from: unsetEndpoint(from),
      to: unsetEndpoint(to),
      geometry,
      distance_m: distanceBetween(from, to),
      duration_s: null,
      provider: null,
      graph_version: null,
      alternatives: [],
    };
    if (buildMode === 'straight') {
      return { status: 'available', ...straight };
    }

    try {
      const checkLiveGraph = this.options.liveGraph && request.graphVersion === undefined;
      const graphVersion = checkLiveGraph
        ? await this.routingGraph(request.signal)
        : request.graphVersion ?? this.options.graphVersion ?? process.env.TROPIO_VALHALLA_GRAPH_VERSION;
      const url = this.options.valhallaUrl ?? process.env.TROPIO_VALHALLA_URL;
      if (!url || !graphVersion?.trim()) {
        throw new Error('Valhalla graph is unconfigured');
      }
      const coverage = this.options.coverage ?? configuredCoverage();
      const snapLimit = this.options.snapLimitM ?? Number(process.env.TROPIO_VALHALLA_SNAP_LIMIT_M || 50);
      if (coverage.some(bounds => !validBounds(bounds)) || !Number.isFinite(snapLimit) || snapLimit <= 0 || snapLimit > 50) {
        throw new Error('Invalid Valhalla configuration');
      }

      const fallback: Alternative[] = request.avoidBorders || request.routeOnly
        ? []
        : [{
            build_mode: 'straight',
            transport_mode: transportMode,
            geometry,
            distance_m: straight.distance_m,
            duration_s: null,
            warning: 'unverified_passability',
          }];
      const unavailable: Preview = {
        ...straight,
        status: 'unavailable',
        geometry: null,
        distance_m: null,
        provider: 'valhalla',
        graph_version: graphVersion,
        alternatives: fallback,
      };
      if (coverage.length && ![from, to].every(point => coverage.some(bounds => insideCoverage(point, bounds)))) {
        return { ...unavailable, reason: 'outside_coverage' };
      }

      const routeUrl = new URL('route', `${url.replace(/\/+$/, '')}/`);
      const route = await this.route(request, routeUrl, snapLimit, unavailable);
      if (!request.avoidBorders && !request.routeOnly && route.status === 'available') {
        const snapped = route.to.snapped;
        if (snapped && route.to.distance_m !== null && route.to.distance_m >= 1) {
          route.alternatives = await this.finishAlternatives(request, snapped, routeUrl, unavailable);
        }
      }
      else if (!request.avoidBorders && !request.routeOnly && transportMode !== 'foot') {
        const foot = await this.route({ ...request, transport_mode: 'foot', includeBorders: false }, routeUrl, snapLimit, unavailable).catch(() => null);
        if (foot?.status === 'available' && foot.geometry !== null && foot.distance_m !== null) {
          route.alternatives = [...fallback, {
            build_mode: 'automatic',
            transport_mode: 'foot',
            geometry: foot.geometry,
            distance_m: foot.distance_m,
            duration_s: foot.duration_s,
          }];
        }
      }
      if (checkLiveGraph && await this.routingGraph(request.signal) !== graphVersion) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return route;
    }
    catch {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
  }

  private async finishAlternatives(request: PreviewRequest, from: LonLat, url: URL, unavailable: Preview) {
    const { to, transport_mode } = request;
    const first: GeoLine[number] = [from.lon, from.lat];
    const last: GeoLine[number] = [to.lon, to.lat];
    const alternatives: Alternative[] = [{
      build_mode: 'straight',
      transport_mode,
      connection: 'snapped_finish',
      geometry: [first, last],
      distance_m: distanceBetween(from, to),
      duration_s: null,
      warning: 'unverified_passability',
    }];
    if (transport_mode === 'foot') {
      return alternatives;
    }

    const foot = await this.route({
      ...request,
      from,
      transport_mode: 'foot',
      includeBorders: false,
    }, url, 1, unavailable).catch(() => null);
    if (foot?.status === 'available' && foot.geometry) {
      const geometry: GeoLine = [first, ...foot.geometry.slice(1, -1), last];
      alternatives.push({
        build_mode: 'automatic',
        transport_mode: 'foot',
        connection: 'snapped_finish',
        geometry,
        distance_m: lineDistance(geometry),
        duration_s: foot.duration_s,
      });
    }
    return alternatives;
  }

  private async route(
    request: PreviewRequest,
    url: URL,
    snapLimit: number,
    unavailable: Preview,
    excludedLocations: readonly LonLat[] = [],
    borderBypassAttempts = 0,
  ): Promise<Preview> {
    const profile = costing[request.transport_mode];
    const timeoutMs = request.avoidBorders && request.transport_mode === 'car'
      ? this.options.timeoutMs ?? borderBypassCarTimeoutMs
      : this.timeoutMs;
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await this.fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept': 'application/json' },
      redirect: 'error',
      signal: request.signal ? AbortSignal.any([request.signal, timeout]) : timeout,
      body: JSON.stringify({
        locations: [request.from, request.to].map(point => routingLocation(point, snapLimit)),
        costing: profile,
        costing_options: {
          [profile]: {
            use_ferry: 0,
            exclude_ferries: true,
            ...(request.avoidBorders ? { country_crossing_penalty: countryCrossingPenaltySeconds } : {}),
          },
        },
        shape_format: 'polyline6',
        ...(request.includeBorders || request.avoidBorders ? { admin_crossings: true } : {}),
        ...(excludedLocations.length ? { exclude_locations: excludedLocations } : {}),
      }),
    });
    const data = await responseData(response);
    if (response.status >= 400 && response.status < 500) {
      if (data.error_code === 154) {
        return request.routeOnly ? { ...unavailable, distanceLimitExceeded: true } : unavailable;
      }
      if (data.error_code === 171) {
        return { ...unavailable, reason: 'no_edge' };
      }
      if (data.error_code === 170 || data.error_code === 441 || data.error_code === 442) {
        return { ...unavailable, reason: 'disconnected' };
      }
    }
    const { trip } = data;
    if (!response.ok || !trip || trip.status !== 0 || !Array.isArray(trip.legs) || trip.legs.length !== 1
      || !trip.summary || !Number.isFinite(trip.summary.time) || trip.summary.time < 0) {
      throw new Error('Invalid Valhalla route');
    }
    const [leg] = trip.legs;
    if (!leg) {
      throw new Error('Missing Valhalla leg');
    }
    const geometry = decodePolyline(leg.shape);
    const from = snappedEndpoint(request.from, geometry[0]!);
    const to = snappedEndpoint(request.to, geometry.at(-1)!);
    const result = { ...unavailable, from, to };
    if (Math.max(from.distance_m!, to.distance_m!) > snapLimit) {
      return { ...result, reason: 'no_edge' };
    }
    const namedSeasonalCrossing = Array.isArray(leg.maneuvers) && leg.maneuvers.some(maneuver => Array.isArray(maneuver?.street_names)
      && maneuver.street_names.some(name => typeof name === 'string' && seasonalCrossingName.test(name)));
    const seasonalCrossing = request.routeOnly && request.transport_mode === 'car'
      && (namedSeasonalCrossing || usesLowerBestyakhIceRoad(geometry));
    if (trip.summary.has_ferry || leg.summary?.has_ferry || seasonalCrossing) {
      return { ...result, reason: 'disconnected' };
    }
    const legSummary = leg.summary;
    const adminSummary = legSummary && (Object.hasOwn(legSummary, 'admins') || Object.hasOwn(legSummary, 'admin_crossings'))
      ? legSummary
      : trip.summary;
    const borders = request.includeBorders || request.avoidBorders ? readBorders(adminSummary) : undefined;
    if (request.avoidBorders && borders?.length !== 0) {
      if (borders && borderBypassAttempts < maxBorderBypassAttempts) {
        const exclude = borderLocations(borders, geometry, excludedLocations);
        if (exclude.length > excludedLocations.length) {
          return this.route(request, url, snapLimit, unavailable, exclude, borderBypassAttempts + 1);
        }
      }
      return { ...result, reason: 'disconnected' };
    }
    const tollMarkers = [legSummary?.has_toll, trip.summary.has_toll];
    const toll = tollMarkers.includes(true) ? true : tollMarkers.includes(false) ? false : undefined;
    return {
      ...result,
      status: 'available',
      geometry,
      ...(borders ? { borders: borders.map(({ from, to }) => ({ from, to })) } : {}),
      ...(request.routeOnly && request.transport_mode === 'car' && toll !== undefined ? { toll } : {}),
      distance_m: lineDistance(geometry),
      duration_s: trip.summary.time,
      alternatives: [],
    };
  }
}
