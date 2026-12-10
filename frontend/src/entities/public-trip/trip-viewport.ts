import {
  computed,
  onScopeDispose,
  shallowRef,
  watch,
} from 'vue';
import type { Ref } from 'vue';
import {
  publicRouteApi,
  readFailureStatus,
} from '@fsd/shared/api';
import type {
  PublicRouteRequest,
  PublicTripRouteGeometry,
  PublicTripRouteOverview,
  PublicTripRouteScheme,
  PublicTripRouteTrack,
} from '@fsd/shared/api';
import {
  frameMapBounds,
  mapBoundsContain,
  mapBoundsIntersect,
  normalizeMapBounds,
} from '@fsd/shared/map';
import type {
  MapBounds,
  MapCoordinate,
  MapFocus,
  MapPoint,
  MapSelection,
  MapTrack,
  MapViewport,
} from '@fsd/shared/map';
import {
  acceptRouteContext,
  invalidRouteRead,
  readViewportGeometry,
} from './trip-viewport-packets';

type Day = PublicTripRouteOverview['days'][number];
type Target = Extract<MapFocus, MapSelection> & { day: number };
type Geometry = { day: number; packet: PublicTripRouteGeometry };
type Scheme = { day: number; packet: PublicTripRouteScheme };

const detailZoom = 14;

function pointPosition([lon, lat]: MapCoordinate) {
  return { lon, lat };
}

function routeContext(trip: PublicTripRouteOverview, day: Day): PublicRouteRequest {
  return {
    trip_id: trip.trip_id,
    publication_id: trip.publication_id,
    route_id: day.route_id,
    route_revision_id: day.route_revision_id,
  };
}

function routeBounds(days: Day[], anchor: number): MapBounds | undefined {
  let result: MapBounds | undefined;
  for (const day of days) {
    const [west, south, east, north] = frameMapBounds(day.bounds, anchor);
    result = result
      ? [Math.min(result[0], west), Math.min(result[1], south), Math.max(result[2], east), Math.max(result[3], north)]
      : [west, south, east, north];
  }
  return result && normalizeMapBounds(result);
}

export function useTripViewport(options: {
  trip: Readonly<Ref<PublicTripRouteOverview | null>>;
  day: Ref<number>;
  segment: Ref<string>;
  schemeVisible: Readonly<Ref<boolean>>;
  mapVisible: Readonly<Ref<boolean>>;
  fail(status: number): void;
  sessionKey: Readonly<Ref<string | undefined>>;
}) {
  const { trip, day, segment, schemeVisible, mapVisible, fail, sessionKey } = options;
  const context = computed(() => trip.value ? `${trip.value.trip_id}:${trip.value.publication_id}:${sessionKey.value ?? ''}` : '');
  const area = shallowRef<MapViewport>();
  const coverage = shallowRef<{ zoom: number; tiles: Geometry[] }>();
  const scheme = shallowRef<Scheme>();
  const exact = shallowRef<PublicTripRouteTrack>();
  const selectedOnMap = shallowRef<Target>();
  const days = computed(() => trip.value?.days.filter(item => !day.value || item.position === day.value) ?? []);
  const bounds = computed(() => trip.value ? routeBounds(days.value, days.value[0]?.start[0] ?? trip.value.start.lon) : undefined);
  const activeScheme = computed(() => scheme.value?.day === day.value ? scheme.value.packet : null);
  const overview = computed<MapTrack[]>(() => {
    const mode = trip.value?.trip_type;
    const transportMode = mode === 'foot' || mode === 'bicycle' || mode === 'car' ? mode : undefined;
    return days.value.flatMap(item => item.overview.map(({ coordinates }, index) => ({
      id: `overview:${item.route_id}:${index}`,
      routeGroup: item.position,
      coordinates,
      interactive: false,
      transportMode,
    })));
  });
  const points = computed<MapPoint[]>(() => coverage.value?.tiles.flatMap(({ day, packet }) => packet.points.map(point => ({
    id: point.point_id,
    routeGroup: day,
    label: point.name ?? undefined,
    position: pointPosition(point.position),
  }))) ?? []);
  const tracks = computed<MapTrack[]>(() => coverage.value?.tiles.flatMap(({ day, packet }) => packet.tracks.map(track => ({
    id: track.track_id,
    routeGroup: day,
    coordinates: track.geometry.coordinates,
    transportMode: track.transport_mode,
  }))) ?? overview.value);

  const target = computed<Target | undefined>(() => {
    const id = segment.value;
    if (!id) {
      return undefined;
    }
    const point = activeScheme.value?.points.find(item => item.point_id === id);
    if (point) {
      return {
        kind: 'point',
        id,
        position: pointPosition(point.position),
        day: day.value,
      };
    }
    const track = activeScheme.value?.tracks.find(item => item.track_id === id);
    if (track) {
      return {
        kind: 'track',
        id,
        bounds: track.bounds,
        day: day.value,
      };
    }
    const selected = selectedOnMap.value;
    if (selected?.id === id && selected.day === day.value) {
      return selected;
    }
    if (trip.value?.pois.some(item => item.poi_id === id)) {
      return { kind: 'poi', id, day: day.value };
    }
  });
  const selection = computed<MapSelection | null>((previous) => {
    const item = target.value;
    if (!item) {
      return null;
    }
    return previous?.id === item.id && previous.kind === item.kind ? previous : { id: item.id, kind: item.kind };
  });
  const focus = computed<MapFocus | null>(() => target.value?.id !== selectedOnMap.value?.id ? target.value ?? null : null);
  const keepCamera = computed(() => selectedOnMap.value?.day === day.value && selectedOnMap.value.id === segment.value);
  const selectedTrack = computed<MapTrack | null>(() => {
    const track = exact.value;
    return track && segment.value === track.track_id
      ? {
          id: track.track_id,
          coordinates: track.geometry.coordinates,
          transportMode: track.transport_mode,
        }
      : null;
  });

  function select(item: MapSelection) {
    if (item.kind === 'poi') {
      segment.value = item.id;
      return;
    }
    for (const tile of coverage.value?.tiles ?? []) {
      const point = item.kind === 'point' && tile.packet.points.find(feature => feature.point_id === item.id);
      if (point || (item.kind === 'track' && tile.packet.tracks.some(track => track.track_id === item.id))) {
        const frame = day.value !== tile.day ? area.value : undefined;
        selectedOnMap.value = { ...item, day: tile.day, position: point ? pointPosition(point.position) : undefined };
        day.value = tile.day;
        segment.value = item.id;
        if (frame) {
          area.value = { ...frame };
        }
        return;
      }
    }
  }

  let geometryRequest: AbortController | undefined;
  let schemeRequest: AbortController | undefined;
  let trackRequest: AbortController | undefined;

  function showOverview() {
    geometryRequest?.abort();
    area.value = undefined;
    coverage.value = undefined;
  }

  function clear() {
    showOverview();
    schemeRequest?.abort();
    trackRequest?.abort();
    scheme.value = undefined;
    exact.value = undefined;
    selectedOnMap.value = undefined;
  }

  function failure(error: unknown, request: AbortController) {
    if (!request.signal.aborted) {
      clear();
      fail(readFailureStatus(error));
    }
  }

  watch(context, clear, { flush: 'sync' });
  watch(day, () => {
    showOverview();
    scheme.value = undefined;
  }, { flush: 'sync' });
  watch(mapVisible, (visible) => {
    if (!visible) {
      showOverview();
    }
  }, { flush: 'sync' });
  watch(segment, (id) => {
    if (selectedOnMap.value?.id !== id) {
      selectedOnMap.value = undefined;
    }
  }, { flush: 'sync' });
  onScopeDispose(clear);

  watch([area, context, mapVisible], async ([frame, , visible], _previous, onCleanup) => {
    const current = trip.value;
    if (!current || !visible || !frame || frame.zoom < detailZoom) {
      coverage.value = undefined;
      return;
    }
    const visibleDays = days.value.filter(item => mapBoundsIntersect(frame.bounds, item.bounds));
    const cached = coverage.value?.zoom === frame.zoom
      ? coverage.value.tiles.filter(({ packet }) => mapBoundsContain(packet.coverage, frame.bounds))
      : [];
    const available = new Map(cached.map(tile => [tile.packet.route_id + ':' + tile.packet.route_revision_id, tile]));
    if (coverage.value && visibleDays.every(item => available.has(item.route_id + ':' + item.route_revision_id))) {
      return;
    }
    coverage.value = undefined;
    if (!visibleDays.length) {
      return;
    }
    const request = new AbortController();
    geometryRequest = request;
    onCleanup(() => request.abort());
    try {
      const tiles: Geometry[] = [];
      for (const item of visibleDays) {
        const prior = available.get(item.route_id + ':' + item.route_revision_id);
        const packet = prior?.packet ?? await readViewportGeometry(routeContext(current, item), frame, request.signal, publicRouteApi.geometry);
        request.signal.throwIfAborted();
        tiles.push({ day: item.position, packet });
      }
      coverage.value = { zoom: frame.zoom, tiles };
    }
    catch (error) {
      failure(error, request);
    }
  }, { flush: 'post' });

  const schemeDay = computed(() => schemeVisible.value && day.value ? trip.value?.days.find(item => item.position === day.value) : undefined);
  const schemeKey = computed(() => schemeDay.value ? `${context.value}:${schemeDay.value.route_id}:${schemeDay.value.route_revision_id}` : '');
  watch(schemeKey, async (_value, _previous, onCleanup) => {
    const current = trip.value;
    const item = schemeDay.value;
    if (!current || !item || (activeScheme.value?.route_revision_id === item.route_revision_id
      && activeScheme.value.route_id === item.route_id && activeScheme.value.publication_id === current.publication_id)) {
      return;
    }
    const request = new AbortController();
    schemeRequest = request;
    onCleanup(() => request.abort());
    try {
      const query = routeContext(current, item);
      const packet = await publicRouteApi.scheme(query, request.signal);
      request.signal.throwIfAborted();
      acceptRouteContext(query, packet);
      scheme.value = { day: item.position, packet };
    }
    catch (error) {
      failure(error, request);
    }
  }, { flush: 'sync' });

  const trackKey = computed(() => target.value?.kind === 'track' ? `${context.value}:${target.value.day}:${target.value.id}` : '');
  watch(trackKey, async (_value, _previous, onCleanup) => {
    exact.value = undefined;
    const current = trip.value;
    const track = target.value;
    const item = current?.days.find(item => item.position === track?.day);
    if (!current || !item || track?.kind !== 'track') {
      return;
    }
    const request = new AbortController();
    trackRequest = request;
    onCleanup(() => request.abort());
    try {
      const query = routeContext(current, item);
      const response = await publicRouteApi.track(query, track.id, request.signal);
      request.signal.throwIfAborted();
      acceptRouteContext(query, response);
      if (response.track_id !== track.id) {
        invalidRouteRead();
      }
      exact.value = response;
    }
    catch (error) {
      failure(error, request);
    }
  }, { flush: 'sync' });

  function observe(view: MapViewport) {
    const zoom = Math.floor(view.zoom);
    const previous = area.value;
    if (previous?.zoom !== zoom || view.bounds.some((value, index) => value !== previous.bounds[index])) {
      area.value = { bounds: view.bounds, zoom };
    }
  }

  function selectFromScheme(id: string) {
    selectedOnMap.value = undefined;
    segment.value = id;
  }

  const hasGeometry = computed(() => overview.value.length > 0);

  return {
    points,
    tracks,
    bounds,
    scheme: activeScheme,
    selection,
    focus,
    selectedTrack,
    keepCamera,
    hasGeometry,
    observe,
    showOverview,
    select,
    selectFromScheme,
  };
}
