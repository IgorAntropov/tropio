<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue';
import { RouteEditor } from '@fsd/widgets/route-editor';
import type {
  EditorDraft,
  EditorMode,
  EditorTrackMerge,
  EditorTrackMergeChange,
} from '@fsd/widgets/route-editor';
import {
  geodesicTrack,
  measurePath,
  RouteMap,
} from '@fsd/shared/map';
import type {
  MapCoordinate,
  MapFocus,
  MapSelection,
  MapTrack,
  MapViewport,
} from '@fsd/shared/map';
import {
  canRetryRead,
  editorApi,
  EditorResponseError,
  identityApi,
  readFailureStatus,
} from '@fsd/shared/api';
import type {
  DraftDay,
  Poi,
  PoiCategories,
  Position,
  ReadableRouteDraft,
  Track,
  TravelDraft,
} from '@fsd/shared/api';
import {
  describeEditorError,
  editorProblemCode,
  samePosition,
  useRouteEditor,
} from '@fsd/features/edit-route';
import type { EditSelection } from '@fsd/features/edit-route';
import { useCreatedTripDay } from '@fsd/features/trip-draft-dialog';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiBackLink,
  UiDialog,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import '@fsd/shared/ui/kit/kit.css';
import { useRouteDraftViewport } from '../model/use-route-draft-viewport';
import { useRouteDayElevation } from '../model/use-route-day-elevation';
import { routePair } from '../model/route-reorder-plan';
import { useRoutePointReorder } from '../model/use-route-point-reorder';

const props = defineProps<{ tripId: string; dayId: string }>();
const config = useRuntimeConfig();
const route = useRoute();
const { t } = useI18n();
const loaded = shallowRef<TravelDraft | null>(null);
const day = shallowRef<DraftDay | null>(null);
const csrf = ref('');
const loading = ref(true);
const loadIssue = ref('');
const readStatus = ref<number>();
const signIn = ref(false);
let request = new AbortController();
const key = ref('');
const map = useTemplateRef<InstanceType<typeof RouteMap>>('routeMap');
const measurement = shallowRef<MapCoordinate[] | null>(null);
const markerFocus = shallowRef<MapFocus | null>(null);
const pois = shallowRef<Poi[]>([]);
const activePoi = shallowRef<Poi | null>(null);
const pendingPoi = shallowRef<{ position: Position; categories: PoiCategories['items'] } | null>(null);
const poiIssue = ref('');
const poiBusy = ref(false);
const ready = ref(false);
const schemeVisible = ref(false);
const viewSelection = shallowRef<EditSelection | null>(null);
const daySelections = new Map<string, { routeId: string; item: EditSelection }>();
const selectionToRestore = shallowRef<EditSelection>();
const restoringSelection = computed(() => Boolean(selectionToRestore.value));
const viewIssue = ref('');
const pendingObject = ref<EditSelection['type']>();
const trackMerge = shallowRef<EditorTrackMerge>();
const createdDay = useCreatedTripDay();
const confirmingClear = ref(false);
const center: Position = { lon: 84.9565, lat: 56.4805 };
let poiCommand: { token: string; key: string } | null = null;
let focusRequest = 0;
let poiRequest: AbortController | null = null;
let poiListRequest = 0;

async function renewCsrf(signal: AbortSignal) {
  const profile = await identityApi.me(signal);
  signal.throwIfAborted();
  csrf.value = profile.csrf_token;
  return profile.csrf_token;
}

const editor = useRouteEditor(() => day.value?.route_id ?? '', () => csrf.value, renewCsrf);
const {
  draft, mode, selection, editing, status, issue, busy, changed, readOnly, buildMode, transportMode,
  canEdit, canUndo, canRedo, localVersion, reviewingLocal, signInRequired, preview, conflict,
  photoSource, canAddPhoto, canRetryPhoto, pendingSplitTrackIds, savedTrackKeys,
} = editor;
const reorder = useRoutePointReorder({
  request: editor.requestWithSession,
  save: editor.reorderPoints,
  reload: reloadChangedRoute,
  canEdit: () => canEdit.value && !changed.value,
  saving: () => busy.value || changed.value,
});
const reordering = computed(() => Boolean(reorder.source.value));
watch([() => editor.confirmedRoute.value?.route_revision_id, status], ([revision, state]) => {
  if (reorder.source.value && (reorder.source.value.route.route_revision_id !== revision || state === 'conflict')) {
    reorder.close();
  }
});
const viewport = useRouteDraftViewport({
  schemeVisible,
  restoreSelection: restoringSelection,
  selection: viewSelection,
  apply: (data) => {
    const item = viewSelection.value ?? selectionToRestore.value;
    selectionToRestore.value = undefined;
    editor.resetDraft(data);
    if (item && containsSelection(data, item)) {
      editor.select(item, false);
    }
    viewSelection.value = null;
    viewIssue.value = '';
  },
  restricted: (data) => {
    selectionToRestore.value = undefined;
    hidePoiData();
    viewSelection.value = null;
    editor.resetDraft(data);
  },
  changed: reloadChangedRoute,
  fail: showViewportError,
});
const { overview, preparing, scheme } = viewport;
const geometryLocked = computed(() => editor.geometryLocked.value
  || scheme.value?.tracks.some(track => track.build_mode === 'verified') === true);
watch(preparing, (pending) => {
  if (!pending) {
    pendingObject.value = undefined;
  }
}, { flush: 'sync' });
const routeAvailable = computed(() => ready.value && !loading.value);
const elevationRoute = computed(() => routeAvailable.value && !readOnly.value
  ? overview.value ?? editor.confirmedRoute.value ?? undefined
  : undefined);
const canShowDayElevation = computed(() => {
  const source = elevationRoute.value;
  return Boolean(source && (!('tracks' in source) || source.tracks.length));
});
const dayElevation = useRouteDayElevation(elevationRoute, {
  changed: reloadChangedRoute,
  denied(error) {
    viewport.clear();
    showViewportError(error);
  },
});
const workingReady = computed(() => routeAvailable.value && !overview.value && !readOnly.value);
const canMeasure = computed(() => routeAvailable.value && map.value?.ready === true && !readOnly.value
  && !busy.value && !preparing.value && !editing.value && !preview.value && !poiBusy.value && !pendingPoi.value
  && !activePoi.value && !confirmingClear.value);
const measurementSummary = computed(() => measurement.value && {
  ...measurePath(measurement.value),
  pointCount: measurement.value.length,
});
watch(canMeasure, (enabled) => {
  if (!enabled) {
    measurement.value = null;
  }
});
const canMoveMapPoint = computed(() => workingReady.value && canEdit.value && !geometryLocked.value && !poiBusy.value && !editing.value
  && !pendingPoi.value && !activePoi.value && !measurement.value && !reordering.value);
const canSplitTrack = computed(() => routeAvailable.value && canEdit.value && !geometryLocked.value && !changed.value
  && Boolean(overview.value?.route_revision_id ?? editor.confirmedRoute.value?.route_revision_id));
const canMergeTrack = computed(() => canSplitTrack.value && (mode.value === 'view' || mode.value === 'draw')
  && !editing.value && !activePoi.value && !pendingPoi.value && !confirmingClear.value);
const canReorderPoints = computed(() => canMergeTrack.value && shownDraft.value.points.length >= 2 && !trackMerge.value);
const canRetryTrackMerge = computed(() => Boolean(trackMerge.value && !canEdit.value && !busy.value
  && (status.value === 'offline' || status.value === 'error')));
watch([() => editor.confirmedRoute.value?.route_revision_id, status], ([revision, state]) => {
  if (trackMerge.value && (trackMerge.value.revisionId !== revision || state === 'conflict')) {
    trackMerge.value = undefined;
  }
});
const canClear = computed(() => routeAvailable.value && canEdit.value && !poiBusy.value
  && (overview.value || draft.value.points.length > 0));
const shownDraft = computed(() => overview.value
  ? {
      points: scheme.value?.points ?? [],
      tracks: scheme.value?.tracks ?? [],
      trip_type: overview.value.transport_mode,
    }
  : draft.value);
const shownSelection = computed(() => overview.value ? viewSelection.value : selection.value);
watch(scheme, (next) => {
  const item = selectionToRestore.value;
  if (next && item) {
    if (containsSelection(next, item)) {
      viewSelection.value = item;
    }
    else if (day.value) {
      daySelections.delete(day.value.day_id);
    }
    selectionToRestore.value = undefined;
  }
}, { flush: 'sync' });
const mapRouteKey = computed(() => routeAvailable.value ? day.value?.route_id ?? undefined : undefined);

const activeDay = computed(() => loaded.value?.days.find(item => item.day_id === props.dayId));
const unboundDay = computed(() => Boolean(day.value && !day.value.route_id));
const systemError = computed(() => readStatus.value && (!activeDay.value || !canRetryRead(readStatus.value))
  ? readStatus.value
  : undefined);
const dayLabel = computed(() => activeDay.value ? t('catalog.day', { day: activeDay.value.position }) : '');
const tripPath = computed(() => `/trips/${props.tripId}`);
const fromMap = computed(() => route.query.from === 'map');
const backTo = computed(() => fromMap.value ? '/map' : tripPath.value);
const otherDays = computed(() => (loaded.value?.days ?? []).map(item => ({
  id: item.day_id,
  label: t('catalog.day', { day: item.position }),
  to: `${tripPath.value}/days/${item.day_id}/route${fromMap.value ? '?from=map' : ''}`,
})));
const editorMode = computed<EditorMode>(() => measurement.value ? 'measure' : mode.value);
const mapMode = computed(() => editorMode.value === 'draw' ? 'build' as const : editorMode.value);
const mapSelection = computed(() => !reordering.value && shownSelection.value ? { kind: shownSelection.value.type, id: shownSelection.value.id } : null);
const mapPoints = computed(() => reorder.preview.value
  ? reorder.preview.value.points.map((point, index) => ({
      id: point.point_id,
      position: point.position,
      label: reorder.model.value?.points[index]?.label,
      number: index + 1,
    }))
  : overview.value
    ? viewport.points.value
    : draft.value.points.map((point, index) => ({
        id: point.point_id,
        position: point.position,
        label: point.name || `Точка ${index + 1}`,
        number: index + 1,
        movable: canMoveMapPoint.value && !point.poi_id,
      })));
const mapTracks = computed<MapTrack[]>(() => {
  if (reorder.preview.value) {
    const newPairs = new Set(reorder.model.value?.connections.map(leg => leg.id));
    return reorder.preview.value.tracks.map(track => ({
      id: track.track_id,
      startPointId: track.start_point_id,
      endPointId: track.end_point_id,
      coordinates: geodesicTrack(track.geometry.coordinates),
      transportMode: track.transport_mode,
      dashed: newPairs.has(routePair(track.start_point_id, track.end_point_id)),
      interactive: false,
      doubleClick: false,
    }));
  }
  if (overview.value) {
    return viewport.tracks.value;
  }
  return draft.value.tracks
    .filter(track => track.build_mode === 'straight' || track.status || track.confirm_snap)
    .map((track) => {
      const savedKey = savedTrackKeys.value.get(track.track_id);
      const pending = pendingSplitTrackIds.value.has(savedKey ?? track.track_id);
      return {
        id: track.track_id,
        startPointId: track.start_point_id,
        endPointId: track.end_point_id,
        coordinates: track.build_mode !== 'verified' && (track.status === 'ready' || pending)
          ? geodesicTrack(track.coordinates)
          : track.coordinates,
        transportMode: track.transport_mode,
        dashed: track.status !== 'ready' || (!track.geometry_preserved && track.build_mode === 'straight'),
        doubleClick: pending || (!pendingSplitTrackIds.value.size && track.status === 'ready'),
        doubleClickKey: savedKey ?? (pending ? track.track_id : undefined),
      };
    });
});
const canFitRoute = computed(() => routeAvailable.value && map.value?.ready === true
  && (mapPoints.value.length > 0 || mapTracks.value.some(track => track.coordinates.length > 0)));
const mapPois = computed(() => pois.value.map(poi => ({ id: poi.poi_id, position: poi.position, label: poi.name })));
const mapHint = computed(() => preview.value
  ? {
      from: preview.value.from.requested,
      requested: preview.value.to.requested,
      snapped: preview.value.to.snapped ?? undefined,
      coordinates: preview.value.geometry as [number, number][] | undefined ?? undefined,
    }
  : null);
const help = computed(() => {
  if (mode.value === 'split') {
    return 'Выбери место деления на выделенном треке';
  }
  if (mode.value === 'move') {
    return 'Выбери новое положение точки';
  }
  if (mode.value === 'poi') {
    return 'Выбери место для точки интереса';
  }
  if (mode.value === 'draw') {
    return draft.value.points.length ? 'Добавь следующую точку на карте' : 'Выбери начальную точку';
  }
  return undefined;
});

function showLoadError(error: unknown) {
  loadIssue.value = describeEditorError(error);
  signIn.value = editorProblemCode(error) === 'SESSION_REQUIRED';
}

function hidePoiData() {
  poiListRequest++;
  pois.value = [];
  closePoi();
}

function reloadChangedRoute() {
  reload();
  viewIssue.value = t('routeEditor.revisionChanged');
}

function showViewportError(error: unknown) {
  const code = editorProblemCode(error);
  if (code === 'ROUTE_REVISION_CONFLICT') {
    reloadChangedRoute();
    return;
  }
  hidePoiData();
  selectionToRestore.value = undefined;
  viewSelection.value = null;
  markerFocus.value = null;
  ready.value = false;
  showLoadError(error);
  const errorStatus = readFailureStatus(error);
  readStatus.value = signIn.value || code === 'ROUTE_GEOMETRY_RESTRICTED' ? undefined : errorStatus;
}

async function loadPois(signal: AbortSignal) {
  const id = ++poiListRequest;
  try {
    const result = await editorApi.listPois({ scope: 'trip', trip_id: props.tripId, limit: 100 }, signal);
    if (!signal.aborted && id === poiListRequest) {
      pois.value = result.items;
    }
  }
  catch (error) {
    if (!signal.aborted && id === poiListRequest) {
      if (!canRetryRead(readFailureStatus(error))) {
        pois.value = [];
        closePoi();
      }
      poiIssue.value = describeEditorError(error);
    }
  }
}

function containsSelection(route: Pick<EditorDraft, 'points' | 'tracks'>, item: EditSelection) {
  return item.type === 'point'
    ? route.points.some(point => point.point_id === item.id)
    : route.tracks.some(track => track.track_id === item.id);
}

async function sync(next: TravelDraft, signal: AbortSignal) {
  signal.throwIfAborted();
  loaded.value = next;
  day.value = next.days.find(item => item.day_id === props.dayId) ?? null;
  if (!day.value) {
    pois.value = [];
    readStatus.value = 404;
    return;
  }
  if (!day.value.route_id) {
    void loadPois(signal);
    return;
  }
  const id = day.value.route_id;
  const data = await editorApi.getRouteView(id, signal);
  signal.throwIfAborted();
  if ((data.mode === 'complete' ? data.draft.route_id : data.route_id) !== id) {
    throw new EditorResponseError(503, { code: 'DEPENDENCY_UNAVAILABLE' });
  }
  const remembered = daySelections.get(day.value.day_id);
  const item = remembered?.routeId === id ? remembered.item : undefined;
  if (data.mode === 'complete') {
    editor.resetDraft(data.draft);
    if (item && data.draft.availability === 'available' && containsSelection(data.draft, item)) {
      editor.select(item, false);
    }
    else {
      daySelections.delete(day.value.day_id);
    }
  }
  else {
    viewport.show(data);
    selectionToRestore.value = item;
  }
  ready.value = true;
  loading.value = false;
  void loadPois(signal);
}

function resetDay() {
  const previous = day.value;
  if (previous?.route_id && routeAvailable.value && !readOnly.value && !selectionToRestore.value) {
    const item = shownSelection.value;
    if (item) {
      daySelections.set(previous.day_id, { routeId: previous.route_id, item });
    }
    else {
      daySelections.delete(previous.day_id);
    }
  }
  selectionToRestore.value = undefined;
  request.abort();
  request = new AbortController();
  viewport.clear();
  reorder.close();
  editor.resetRoute();
  closePoi();
  ready.value = false;
  day.value = null;
  key.value = '';
  markerFocus.value = null;
  pendingPoi.value = null;
  poiCommand = null;
  poiIssue.value = '';
  poiBusy.value = false;
  confirmingClear.value = false;
  trackMerge.value = undefined;
  measurement.value = null;
  viewSelection.value = null;
  viewIssue.value = '';
}

async function load() {
  const { signal } = request;
  loading.value = true;
  loadIssue.value = '';
  readStatus.value = undefined;
  signIn.value = false;
  try {
    if (!csrf.value) {
      await renewCsrf(signal);
    }
    await sync(await editorApi.getTrip(props.tripId, signal), signal);
  }
  catch (error) {
    if (signal.aborted) {
      return;
    }
    showLoadError(error);
    const status = readFailureStatus(error);
    if (signIn.value || !canRetryRead(status)) {
      pois.value = [];
    }
    if (!signIn.value) {
      readStatus.value = status;
    }
  }
  finally {
    if (!signal.aborted) {
      loading.value = false;
    }
  }
  if (!signal.aborted && createdDay.value === props.dayId && day.value) {
    createdDay.value = null;
    if (!day.value.route_id) {
      await startRoute();
    }
  }
}

function reload() {
  resetDay();
  void load();
}

async function startRoute() {
  if (!loaded.value || !day.value || loading.value) {
    return;
  }
  if (!key.value) {
    key.value = crypto.randomUUID();
  }
  const tripRevision = loaded.value.trip_revision_id;
  const dayId = day.value.day_id;
  const commandKey = key.value;
  const { signal } = request;
  loading.value = true;
  loadIssue.value = '';
  try {
    await sync(await editor.requestWithSession(csrf => editorApi.ensureDayRoute(dayId, { trip_revision_id: tripRevision }, {
      csrf,
      key: commandKey,
      signal,
    }), signal), signal);
    signal.throwIfAborted();
    key.value = '';
    editor.setMode('draw');
  }
  catch (error) {
    if (signal.aborted) {
      return;
    }
    if (editorProblemCode(error) === 'TRIP_REVISION_CONFLICT') {
      key.value = '';
      try {
        await sync(await editorApi.getTrip(props.tripId, signal), signal);
      }
      catch (reloadError) {
        if (!signal.aborted) {
          showLoadError(reloadError);
        }
        return;
      }
    }
    if (!signal.aborted) {
      showLoadError(error);
    }
  }
  finally {
    if (!signal.aborted) {
      loading.value = false;
    }
  }
}

function editRoute(action: (data?: ReadableRouteDraft) => void | Promise<void>, object?: EditSelection['type']) {
  if (!routeAvailable.value || preparing.value || !canEdit.value || poiBusy.value || reordering.value) {
    return;
  }
  if (overview.value) {
    pendingObject.value = object;
    return viewport.prepareEdit(action);
  }
  viewIssue.value = '';
  return action();
}

function editWorking(action: () => void | Promise<void>) {
  if (workingReady.value && !reordering.value) {
    return action();
  }
}

function openPointReorder() {
  if (!canReorderPoints.value || !csrf.value) {
    return;
  }
  return editRoute((prepared) => {
    const current = prepared ?? editor.confirmedRoute.value;
    if (!current?.route_revision_id || current.points.length < 2) {
      return;
    }
    editor.setMode('view');
    markerFocus.value = null;
    reorder.open({
      route: current,
      firstDay: activeDay.value?.position === 1,
      defaults: { transportMode: transportMode.value, buildMode: buildMode.value },
    });
  });
}

function clearMeasurement() {
  if (measurement.value) {
    measurement.value = [];
    map.value?.focusCanvas();
  }
}

function setMode(value: EditorMode) {
  if (value === 'measure') {
    if (canMeasure.value) {
      editor.setMode('view');
      measurement.value = [];
    }
    return;
  }
  measurement.value = null;
  if (value === 'view') {
    viewport.cancelEdit();
    editor.setMode(value);
  }
  else {
    if (value === 'draw' && geometryLocked.value) {
      return;
    }
    void editRoute(() => editor.setMode(value));
  }
}

function focus(item: EditSelection, openDetails: boolean) {
  if (!routeAvailable.value || preparing.value) {
    return;
  }
  if (overview.value) {
    if (openDetails) {
      void editRoute(() => focus(item, true), item.type);
      return;
    }
    const data = scheme.value;
    const point = item.type === 'point' && data?.points.find(point => point.point_id === item.id);
    const track = item.type === 'track' && data?.tracks.find(track => track.track_id === item.id);
    if (point || track) {
      selectionToRestore.value = undefined;
      viewSelection.value = item;
      if (track) {
        viewport.retryTrackHighlight(item.id);
      }
      markerFocus.value = {
        kind: item.type,
        id: item.id,
        request: ++focusRequest,
        position: point ? point.position : undefined,
        bounds: track ? track.bounds : undefined,
      };
    }
    return;
  }
  viewIssue.value = '';
  editor.select(item, openDetails);
  markerFocus.value = { kind: item.type, id: item.id, request: ++focusRequest };
}

function requestClear() {
  if (canClear.value) {
    confirmingClear.value = true;
  }
}

async function clearRoute() {
  confirmingClear.value = false;
  markerFocus.value = null;
  await editRoute(editor.clearRoute);
}

function beginPositionEdit(type: 'point' | 'track', id: string) {
  if (!workingReady.value || busy.value) {
    return;
  }
  selection.value = { type, id };
  editor.setMode(type === 'point' ? 'move' : 'split');
}

function readyToSplit(id: string) {
  return workingReady.value && canSplitTrack.value && draft.value.tracks.some(track => track.track_id === id && track.status === 'ready');
}

function splitFromMap(id: string, position: Position) {
  if (workingReady.value) {
    return editor.requestMapSplit(id, position);
  }
}

function moveFromMap(id: string, position: Position) {
  const movingSelected = mode.value === 'move' && selection.value?.type === 'point' && selection.value.id === id;
  if (canMoveMapPoint.value && (mode.value === 'view' || mode.value === 'draw' || movingSelected)) {
    viewIssue.value = '';
    return editor.move(id, position);
  }
}

function moveFromScheme(id: string) {
  if (!canMoveMapPoint.value || !draft.value.points.some(point => point.point_id === id && !point.poi_id)) {
    return;
  }
  viewIssue.value = '';
  beginPositionEdit('point', id);
  markerFocus.value = { kind: 'point', id, request: ++focusRequest };
}

function splitFromScheme(id: string) {
  if (!canSplitTrack.value) {
    return;
  }
  return editRoute(() => {
    if (readyToSplit(id)) {
      beginPositionEdit('track', id);
      markerFocus.value = { kind: 'track', id, request: ++focusRequest };
    }
  });
}

function openTrackMerge(pointId: string) {
  if (!canMergeTrack.value) {
    return;
  }
  return editRoute(() => {
    const data = editor.confirmedRoute.value;
    if (!data?.route_revision_id) {
      return;
    }
    const pointIndex = data.points.findIndex(point => point.point_id === pointId);
    const first = data.points[pointIndex - 1];
    const point = data.points[pointIndex];
    const last = data.points[pointIndex + 1];
    const previous = data.tracks[pointIndex - 1];
    const next = data.tracks[pointIndex];
    if (!first || !point || !last || !previous || !next || previous.end_point_id !== pointId || next.start_point_id !== pointId) {
      return;
    }
    trackMerge.value = {
      routeId: data.route_id,
      revisionId: data.route_revision_id,
      pointIndex,
      point,
      previous,
      next,
      outerPointsCoincide: samePosition(first.position, last.position),
    };
  }, 'point');
}

function submitTrackMerge(change: EditorTrackMergeChange) {
  const context = trackMerge.value;
  if (context && !context.outerPointsCoincide && canMergeTrack.value) {
    return editor.mergeTracks({ ...change, point_id: context.point.point_id, route_revision_id: context.revisionId });
  }
}

async function pickPoi(position: Position) {
  if (poiBusy.value) {
    return;
  }
  poiIssue.value = '';
  poiBusy.value = true;
  const { signal } = request;
  try {
    const result = await editorApi.listPoiCategories(signal);
    if (!signal.aborted) {
      pendingPoi.value = { position, categories: result.items };
      poiCommand = null;
    }
  }
  catch (error) {
    if (!signal.aborted) {
      poiIssue.value = describeEditorError(error);
    }
  }
  finally {
    if (!signal.aborted) {
      poiBusy.value = false;
    }
  }
}

async function pickCoordinate(position: Position) {
  const path = measurement.value;
  if (path) {
    const previous = path.at(-1);
    if (!previous || previous[0] !== position.lon || previous[1] !== position.lat) {
      measurement.value = [...path, [position.lon, position.lat]];
    }
    return;
  }
  if (!workingReady.value || busy.value) {
    return;
  }
  const item = selection.value;
  if (mode.value === 'draw') {
    await editor.add(position);
  }
  else if (mode.value === 'move' && item?.type === 'point') {
    await editor.move(item.id, position);
  }
  else if (mode.value === 'split' && item?.type === 'track' && readyToSplit(item.id)) {
    await editor.split(item.id, position);
  }
  else if (mode.value === 'poi') {
    await pickPoi(position);
  }
}

function closePoi() {
  poiRequest?.abort();
  activePoi.value = null;
}

function editableTrack(track: Track): MapTrack {
  return {
    id: track.track_id,
    coordinates: track.geometry.coordinates,
  };
}

function viewMapItem(item: EditSelection, position: Position) {
  const aggregate = item.type === 'track' && viewport.overviewTracks.value.some(track => track.id === item.id);
  return editRoute((data) => {
    const id = aggregate && data ? map.value?.resolveTrack(position, data.tracks.map(editableTrack)) : item.id;
    if (id) {
      editor.select({ type: item.type, id });
    }
    else {
      viewIssue.value = t('routeEditor.selectTrackAgain');
    }
  }, item.type);
}

function observeMap(frame: MapViewport, routeKey: string | undefined) {
  if (routeKey && routeKey === mapRouteKey.value) {
    viewport.observe(frame);
  }
}

function fitRoute() {
  viewport.resetViewport();
  map.value?.fitRoute();
}

async function pickMapItem(item: MapSelection, position: Position) {
  if (reordering.value) {
    return;
  }
  if (!routeAvailable.value || preparing.value) {
    return;
  }
  closePoi();
  if (item.kind !== 'poi') {
    if (overview.value) {
      await viewMapItem({ type: item.kind, id: item.id }, position);
    }
    else {
      viewIssue.value = '';
      editor.select({ type: item.kind, id: item.id });
    }
    return;
  }
  poiIssue.value = '';
  const selectionRequest = new AbortController();
  poiRequest = selectionRequest;
  try {
    const result = await editorApi.getPoi(item.id, selectionRequest.signal);
    if (!selectionRequest.signal.aborted) {
      activePoi.value = result;
    }
  }
  catch (error) {
    if (selectionRequest.signal.aborted) {
      return;
    }
    if (editorProblemCode(error) === 'NOT_FOUND') {
      pois.value = pois.value.filter(poi => poi.poi_id !== item.id);
    }
    poiIssue.value = describeEditorError(error);
  }
}

async function createPoi(input: { name: string; description: string; category_id: string }) {
  if (!workingReady.value || !pendingPoi.value || poiBusy.value) {
    return;
  }
  const body = {
    ...input,
    position: pendingPoi.value.position,
    visibility: 'trip' as const,
    scope_trip_id: props.tripId,
  };
  const token = JSON.stringify(body);
  if (poiCommand?.token !== token) {
    poiCommand = { token, key: crypto.randomUUID() };
  }
  const commandKey = poiCommand.key;
  const { signal } = request;
  poiBusy.value = true;
  poiIssue.value = '';
  try {
    const result = await editor.requestWithSession(csrf => editorApi.createPoi(body, {
      csrf,
      key: commandKey,
      signal,
    }), signal);
    if (signal.aborted) {
      return;
    }
    pois.value = [...pois.value, result];
    pendingPoi.value = null;
    editor.setMode('view');
    activePoi.value = result;
  }
  catch (error) {
    if (!signal.aborted) {
      poiIssue.value = describeEditorError(error);
    }
  }
  finally {
    if (!signal.aborted) {
      poiBusy.value = false;
    }
  }
}

function stopPoi() {
  pendingPoi.value = null;
  poiIssue.value = '';
  editor.setMode('view');
}

function guardUnsaved(event: BeforeUnloadEvent) {
  if (!changed.value && !busy.value && !reorder.dirty.value) {
    return;
  }
  event.preventDefault();
  event.returnValue = '';
}

function confirmRouteChange() {
  return (!changed.value && !busy.value && !reorder.dirty.value)
    || window.confirm('Маршрут содержит несохранённые изменения. Выйти из редактора?');
}

onBeforeRouteLeave(confirmRouteChange);
onBeforeRouteUpdate((to, from) => to.path === from.path || confirmRouteChange());
watch(() => props.dayId, reload);
onMounted(() => {
  window.addEventListener('beforeunload', guardUnsaved);
  void load();
});
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', guardUnsaved);
  request.abort();
  reorder.close();
  closePoi();
  editor.dispose();
});
</script>

<template>
  <RouteEditor
    v-show="!systemError"
    :active-poi="activePoi"
    :back-label="fromMap ? t('workspace.backToMap') : undefined"
    :back-to="backTo"
    :build-mode="buildMode"
    :busy="busy || poiBusy || preparing"
    :can-add-photo="canAddPhoto"
    :can-clear="Boolean(canClear)"
    :can-fit-route="canFitRoute"
    :can-measure="canMeasure"
    :can-merge-track="canMergeTrack"
    :can-move-point="canMoveMapPoint"
    :can-redo="canRedo"
    :can-reorder-points="canReorderPoints"
    :can-retry-photo="canRetryPhoto"
    :can-retry-track-merge="canRetryTrackMerge"
    :can-show-day-elevation="canShowDayElevation"
    :can-split-track="canSplitTrack"
    :can-undo="canUndo"
    :conflict="conflict"
    :day-date="activeDay?.local_date"
    :day-elevation="dayElevation.state.value"
    :day-id="dayId"
    :day-label="dayLabel"
    :draft="shownDraft"
    :editing="editing"
    :first-day="activeDay?.position === 1"
    :geometry-locked="geometryLocked"
    :has-local-version="Boolean(localVersion)"
    :issue="issue || poiIssue || viewIssue"
    :loading="loading"
    :loading-scheme="Boolean(overview && !scheme)"
    :measurement="measurementSummary"
    :mode="editorMode"
    :mode-help="help"
    :other-days="otherDays"
    :pending-object="pendingObject"
    :pending-poi="pendingPoi"
    :photo-source="photoSource"
    :point-reorder="reorder.model.value"
    :preparing-edit="preparing"
    :preview="preview"
    :read-only="!routeAvailable || readOnly"
    :reorder-preview-ready="Boolean(reorder.preview.value)"
    :scheme-route-id="mapRouteKey"
    :selection="shownSelection"
    :sign-in-required="signInRequired"
    :status="overview ? 'saved' : status"
    :title="loaded?.title ?? t('routeEditor.title')"
    :title-pending="loading && !loaded"
    :track-merge="trackMerge"
    :transport-mode="transportMode"
    :viewing-local="reviewingLocal"
    @accept-preview="editWorking(editor.acceptPreview)"
    @add-photo="editWorking(() => editor.addPhoto($event))"
    @build-change="buildMode = $event"
    @cancel-opening="viewport.cancelEdit"
    @cancel-poi="stopPoi"
    @cancel-preview="editor.cancelPreview"
    @cancel-server="editor.cancelServer"
    @choose-alternative="editWorking(() => editor.chooseAlternative($event))"
    @clear-measurement="clearMeasurement"
    @clear-route="requestClear"
    @close-day-elevation="dayElevation.close"
    @close-editor="editor.closeEditor"
    @close-poi="closePoi"
    @close-track-merge="trackMerge = undefined"
    @create-poi="createPoi"
    @fit-route="fitRoute"
    @keep-local="editor.keepLocal"
    @load-server="editor.loadServer"
    @mode-change="setMode"
    @move-point="moveFromScheme"
    @open-day-elevation="dayElevation.open"
    @open-point-reorder="openPointReorder"
    @open-track-merge="openTrackMerge"
    @redo="editWorking(editor.redo)"
    @remove-point="editWorking(() => editor.dropPoint($event))"
    @reorder-cancel="reorder.close"
    @reorder-connection="reorder.connection"
    @reorder-move="reorder.move"
    @reorder-preview="reorder.calculate"
    @reorder-retry-media="reorder.loadMedia"
    @reorder-save="reorder.save"
    @reorder-transfer="reorder.transfer"
    @retry="editor.retry"
    @retry-photo="editor.retry"
    @scheme-visible="schemeVisible = $event"
    @select="focus"
    @split-track="splitFromScheme"
    @submit-track-merge="submitTrackMerge"
    @transport-change="transportMode = $event"
    @undo="editWorking(editor.undo)"
    @update-point="editWorking(() => editor.updatePoint($event))"
    @update-track="editWorking(() => editor.changeTrack($event))"
    @use-server="editor.useServer"
  >
    <template #map>
      <ClientOnly>
        <RouteMap
          ref="routeMap"
          :bounds="overview?.bounds"
          :center="center"
          :focus="markerFocus"
          :hint="mapHint"
          kit-zoom
          :layered-points="Boolean(overview)"
          loading-view="surface"
          :measurement="measurement ?? undefined"
          :mode="mapMode"
          :points="mapPoints"
          :pois="systemError || signIn ? [] : mapPois"
          :report-viewport="Boolean(overview)"
          :route-key="reorder.preview.value ? `${mapRouteKey}:reorder` : mapRouteKey"
          :selected-track="viewport.selectedTrack.value"
          :selection="mapSelection"
          :style-url="config.public.routeMapStyle || undefined"
          :track-double-click="!reordering && workingReady && (canSplitTrack || pendingSplitTrackIds.size > 0)"
          :tracks="mapTracks"
          @coordinate="pickCoordinate"
          @point-drag-end="moveFromMap"
          @select="pickMapItem"
          @track-double-click="splitFromMap"
          @viewport="observeMap"
        />
      </ClientOnly>
    </template>
    <template v-if="!loading && !ready && !systemError" #unavailable>
      <p v-if="loadIssue" role="alert">{{ loadIssue }}</p>
      <NuxtLink v-if="signIn" class="tk-button tk-button-primary" :to="{ path: '/login', query: { returnTo: route.fullPath } }">{{ t('identity.login.submit') }}</NuxtLink>
      <UiEmptyState
        v-else-if="unboundDay && !loadIssue"
        :description="t('routeEditor.noRoute')"
        illustration="route"
        size="compact"
      >
        <button class="tk-button tk-button-primary" type="button" @click="startRoute">
          {{ t('routeEditor.startRoute', { day: dayLabel }) }}
        </button>
      </UiEmptyState>
      <button
        v-else-if="loadIssue"
        class="tk-button"
        type="button"
        @click="unboundDay ? startRoute() : reload()"
      >{{ t('catalog.retry') }}</button>
    </template>
  </RouteEditor>

  <main v-if="systemError" class="workspace-frame route-load-error">
    <SystemErrorState heading="h1" :status-code="systemError">
      <button
        v-if="canRetryRead(systemError)"
        class="tk-button tk-button-primary"
        type="button"
        @click="reload"
      >{{ t('catalog.retry') }}</button>
      <UiBackLink v-if="loaded" class="tk-button" :to="backTo">{{ fromMap ? t('workspace.backToMap') : t('tripDrafts.programTitle') }}</UiBackLink>
      <UiBackLink v-else class="tk-button" to="/trips">{{ t('workspace.trips') }}</UiBackLink>
    </SystemErrorState>
  </main>

  <UiDialog
    v-if="ready"
    v-model="confirmingClear"
    layout="confirmation"
    :title="t('routeEditor.clearTitle')"
  >
    <p class="route-clear-message">{{ t('routeEditor.clearMessage') }}</p>
    <div class="route-clear-actions">
      <button
        autofocus
        class="tk-button"
        type="button"
        @click="confirmingClear = false"
      >{{ t('identity.cancel') }}</button>
      <button class="tk-button route-clear-confirm" type="button" @click="clearRoute">{{ t('routeEditor.clearAction') }}</button>
    </div>
  </UiDialog>
</template>

<style scoped>
.route-clear-message {
  margin: 0;
}

.route-clear-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--tk-space-2);
  margin-block-start: var(--tk-space-4);
}

.route-clear-confirm {
  border-color: var(--tk-danger);
  color: var(--tk-danger);
}

.route-clear-confirm:hover {
  background: color-mix(in srgb, var(--tk-danger) 9%, var(--tk-surface));
}

.route-load-error {
  display: grid;
  place-items: safe center;
  overflow: auto;
  background: var(--tk-canvas);
  color: var(--tk-ink);
}
</style>
