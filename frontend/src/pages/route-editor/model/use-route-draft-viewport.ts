import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue';
import type { Ref } from 'vue';
import type { EditSelection } from '@fsd/features/edit-route';
import {
  canRetryRead,
  editorApi,
  EditorResponseError,
  readFailureStatus,
} from '@fsd/shared/api';
import type {
  ReadableRouteDraft,
  RouteDraft,
  RouteDraftGeometry,
  RouteDraftOverview,
  RouteDraftScheme,
} from '@fsd/shared/api';
import { mapBoundsContain } from '@fsd/shared/map';
import type {
  MapPoint,
  MapTrack,
  MapTrackHighlight,
  MapViewport,
} from '@fsd/shared/map';

type RouteContext = Pick<RouteDraftOverview, 'route_id' | 'route_revision_id'>;
type RestrictedRoute = Extract<RouteDraft, { availability: 'geometry_restricted' }>;
type ViewportPage = { zoom: number; data: RouteDraftGeometry };

const detailZoom = 14;
const wholeWorld: MapViewport = { bounds: [-180, -90, 180, 90], zoom: 0 };

function invalidResponse(): never {
  throw new EditorResponseError(503, { code: 'DEPENDENCY_UNAVAILABLE' });
}

function matchesRoute(route: RouteContext, response: Pick<ReadableRouteDraft, 'route_id' | 'route_revision_id'>) {
  return route.route_id === response.route_id && route.route_revision_id === response.route_revision_id;
}

function mapPoint(point: RouteDraftOverview['start']): MapPoint {
  const [lon, lat] = point.position;
  return {
    id: point.point_id,
    position: { lon, lat },
    label: point.name ?? undefined,
  };
}

function sameBounds(left: MapViewport['bounds'], right: MapViewport['bounds']) {
  return left.every((coordinate, index) => coordinate === right[index]);
}

async function readGeometry(route: RouteContext, frame: MapViewport, signal: AbortSignal, trackId?: string) {
  async function read(cursor?: string) {
    const data = await editorApi.getRouteGeometry(route.route_id, route.route_revision_id, frame, cursor, signal, trackId);
    signal.throwIfAborted();
    if (!matchesRoute(route, data)) {
      invalidResponse();
    }
    return data;
  }

  const first = await read();
  const points = [...first.points];
  const tracks = [...first.tracks];
  const cursors = new Set<string>();
  let cursor = first.next_cursor;
  while (cursor !== null) {
    if (!cursor || cursors.has(cursor)) {
      invalidResponse();
    }
    cursors.add(cursor);
    const next = await read(cursor);
    if (!sameBounds(first.coverage, next.coverage)) {
      invalidResponse();
    }
    points.push(...next.points);
    tracks.push(...next.tracks);
    cursor = next.next_cursor;
  }
  return { ...first, points, tracks };
}

export function useRouteDraftViewport(options: {
  schemeVisible: Readonly<Ref<boolean>>;
  restoreSelection?: Readonly<Ref<boolean>>;
  selection: Readonly<Ref<EditSelection | null>>;
  apply(draft: ReadableRouteDraft): void;
  restricted(draft: RestrictedRoute): void;
  changed(): void;
  fail(error: unknown): void;
}) {
  const overview = shallowRef<RouteDraftOverview>();
  const scheme = shallowRef<RouteDraftScheme>();
  const schemePrefetchFailed = ref(false);
  const frame = shallowRef<MapViewport>();
  const packet = shallowRef<ViewportPage>();
  const selectedTrack = shallowRef<MapTrackHighlight>();
  const selectedTrackId = computed(() => options.selection.value?.type === 'track' ? options.selection.value.id : undefined);
  const trackRetry = ref(0);
  const preparing = ref(false);
  let requests = new AbortController();
  let editRequest: AbortController | undefined;
  let failedRestoredTrack: string | undefined;

  const overviewTracks = computed<MapTrack[]>(() => overview.value?.overview.map(({ coordinates }, index) => ({
    id: `overview:${overview.value?.route_id}:${index}`,
    coordinates,
    transportMode: overview.value?.transport_mode ?? undefined,
  })) ?? []);
  const tracks = computed<MapTrack[]>(() => packet.value?.data.tracks.map(track => ({
    id: track.track_id,
    coordinates: track.geometry.coordinates,
    transportMode: track.transport_mode,
    dashed: track.dashed,
  })) ?? overviewTracks.value);
  const points = computed<MapPoint[]>(() => {
    const route = overview.value;
    if (!route) {
      return [];
    }
    const from = mapPoint(route.start);
    const finish = mapPoint(route.finish);
    const middle = new Map<string, MapPoint>();
    for (const point of packet.value?.data.points ?? []) {
      if (point.point_id !== from.id && point.point_id !== finish.id) {
        middle.set(point.point_id, mapPoint(point));
      }
    }
    const selected = options.selection.value;
    if (selected?.type === 'point' && selected.id !== from.id && selected.id !== finish.id && !middle.has(selected.id)) {
      const point = scheme.value?.points.find(point => point.point_id === selected.id);
      if (point) {
        middle.set(point.point_id, { id: point.point_id, position: point.position, label: point.name });
      }
    }
    return [from, ...middle.values(), finish];
  });

  function clear() {
    requests.abort();
    requests = new AbortController();
    cancelEdit();
    overview.value = undefined;
    scheme.value = undefined;
    schemePrefetchFailed.value = false;
    selectedTrack.value = undefined;
    resetViewport();
  }

  function resetViewport() {
    frame.value = undefined;
    packet.value = undefined;
  }

  function show(route: RouteDraftOverview) {
    clear();
    overview.value = route;
  }

  function failure(error: unknown, signal: AbortSignal) {
    if (!signal.aborted) {
      clear();
      options.fail(error);
    }
  }

  const needsScheme = computed(() => options.schemeVisible.value || (!!options.restoreSelection?.value && !schemePrefetchFailed.value));
  watch([overview, needsScheme], async ([route, requested], _old, onCleanup) => {
    if (!route || !requested || scheme.value) {
      return;
    }
    const pending = new AbortController();
    const signal = AbortSignal.any([requests.signal, pending.signal]);
    onCleanup(() => pending.abort());
    try {
      const next = await editorApi.getRouteScheme(route.route_id, route.route_revision_id, signal);
      signal.throwIfAborted();
      if (!matchesRoute(route, next)) {
        invalidResponse();
      }
      scheme.value = next;
    }
    catch (error) {
      if (!signal.aborted && !options.schemeVisible.value && options.restoreSelection?.value
        && canRetryRead(readFailureStatus(error))) {
        schemePrefetchFailed.value = true;
      }
      else {
        failure(error, signal);
      }
    }
  }, { flush: 'post' });

  function retryTrackHighlight(id: string) {
    if (failedRestoredTrack === id) {
      trackRetry.value += 1;
    }
  }

  watch([overview, selectedTrackId, trackRetry], async ([route, id, retry], [, , lastRetry], onCleanup) => {
    selectedTrack.value = undefined;
    failedRestoredTrack = undefined;
    if (!route || !id) {
      return;
    }
    const pending = new AbortController();
    const optional = options.restoreSelection?.value === true || retry !== lastRetry;
    const signal = AbortSignal.any([requests.signal, pending.signal]);
    onCleanup(() => pending.abort());
    try {
      const data = await readGeometry(route, wholeWorld, signal, id);
      signal.throwIfAborted();
      const ordered = data.tracks.toSorted((left, right) => left.part - right.part);
      if (!ordered.length || ordered.some((track, index) => track.track_id !== id || track.part !== index)) {
        invalidResponse();
      }
      selectedTrack.value = { id, fragments: ordered.map(track => track.geometry.coordinates) };
    }
    catch (error) {
      if (!signal.aborted && optional && canRetryRead(readFailureStatus(error))) {
        failedRestoredTrack = id;
      }
      else {
        failure(error, signal);
      }
    }
  }, { flush: 'sync' });

  watch(frame, async (area, _old, onCleanup) => {
    const route = overview.value;
    if (!route || !area) {
      return;
    }
    const pending = new AbortController();
    const signal = AbortSignal.any([requests.signal, pending.signal]);
    onCleanup(() => pending.abort());
    try {
      const data = await readGeometry(route, area, signal);
      signal.throwIfAborted();
      packet.value = { zoom: area.zoom, data };
    }
    catch (error) {
      failure(error, signal);
    }
  }, { flush: 'post' });

  function observe(area: MapViewport) {
    if (!overview.value) {
      return;
    }
    const zoom = Math.floor(area.zoom);
    if (zoom < detailZoom) {
      resetViewport();
      return;
    }
    if (packet.value?.zoom === zoom && mapBoundsContain(packet.value.data.coverage, area.bounds)) {
      return;
    }
    if (frame.value?.zoom === zoom && sameBounds(frame.value.bounds, area.bounds)) {
      return;
    }
    packet.value = undefined;
    frame.value = { bounds: area.bounds, zoom };
  }

  function cancelEdit() {
    editRequest?.abort();
    editRequest = undefined;
    preparing.value = false;
  }

  async function prepareEdit(action: (draft: ReadableRouteDraft) => void | Promise<void>, cached?: ReadableRouteDraft) {
    const route = overview.value;
    if (!route || preparing.value) {
      return;
    }
    if (cached && matchesRoute(route, cached)) {
      options.apply(cached);
      clear();
      await action(cached);
      return;
    }
    editRequest = new AbortController();
    const signal = editRequest.signal;
    preparing.value = true;
    let draft: RouteDraft;
    try {
      draft = await editorApi.getRoute(route.route_id, signal);
      signal.throwIfAborted();
      if (draft.route_id !== route.route_id) {
        invalidResponse();
      }
    }
    catch (error) {
      failure(error, signal);
      return;
    }
    clear();
    if (draft.availability === 'geometry_restricted') {
      options.restricted(draft);
    }
    else if (draft.route_revision_id !== route.route_revision_id) {
      options.changed();
    }
    else {
      options.apply(draft);
      await action(draft);
    }
  }

  onScopeDispose(clear);

  return {
    overview,
    overviewTracks,
    scheme,
    preparing,
    points,
    tracks,
    selectedTrack,
    retryTrackHighlight,
    show,
    clear,
    observe,
    resetViewport,
    prepareEdit,
    cancelEdit,
  };
}
