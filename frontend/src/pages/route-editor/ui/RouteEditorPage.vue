<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue';
import { RouteEditor } from '@fsd/widgets/route-editor';
import type {
  EditorBuildMode,
  EditorDraft,
  EditorMode,
  EditorPoiMatch,
  EditorPointPoiState,
  EditorPoiSearchModel,
  EditorTrackMerge,
  EditorTrackMergeChange,
  EditorTransportMode,
} from '@fsd/widgets/route-editor';
import {
  geodesicTrack,
  measurePath,
  normalizeMapBounds,
  RouteMap,
} from '@fsd/shared/map';
import type {
  MapCoordinate,
  MapFocus,
  MapPlace,
  MapPoi,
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
  PoiReplacementResult,
  Position,
  ReadableRouteDraft,
  RouteDayCopyResult,
  RouteFileFormat,
  Track,
  TrackDeletionPreview,
  TravelDraft,
} from '@fsd/shared/api';
import {
  describeEditorError,
  editorProblemCode,
  routeGaps,
  samePosition,
  trackNeedsElevation,
  useRouteEditor,
} from '@fsd/features/edit-route';
import type { EditSelection } from '@fsd/features/edit-route';
import { useCreatedTripDay } from '@fsd/features/trip-draft-dialog';
import { DraftCopyDialog } from '@fsd/features/copy-travel';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiBackLink,
  UiButton,
  UiDialog,
  UiStatus,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import '@fsd/shared/ui/kit/kit.css';
import { useRouteDraftViewport } from '../model/use-route-draft-viewport';
import { useRouteDayElevation } from '../model/use-route-day-elevation';
import { useRouteDayCopy } from '../model/use-route-day-copy';
import type { RouteDayCopyAttempt } from '../model/use-route-day-copy';
import { useRouteFileExchange } from '../model/use-route-file-exchange';
import type { RouteFileImportContext } from '../model/use-route-file-exchange';
import { routePair } from '../model/route-reorder-plan';
import { routeStartLabel } from '../model/route-start-label';
import { useRoutePointReorder } from '../model/use-route-point-reorder';
import { useRoutePoiCreation } from '../model/use-route-poi-creation';
import { useRoutePoiReplacement } from '../model/use-route-poi-replacement';
import { useRoutePoiSearch } from '../model/use-route-poi-search';
import RouteChangeDialogs from './RouteChangeDialogs.vue';
import type { TrackDeletionDialog } from './RouteChangeDialogs.vue';
import RouteFileImportPanel from './RouteFileImportPanel.vue';

const props = defineProps<{ tripId: string; dayId: string }>();
const config = useRuntimeConfig();
const showTerrainPilot = import.meta.dev;
const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const loaded = shallowRef<TravelDraft | null>(null);
const day = shallowRef<DraftDay | null>(null);
const csrf = ref('');
const viewerId = ref('');
const loading = ref(true);
const loadIssue = ref('');
const readStatus = ref<number>();
const signIn = ref(false);
let request = new AbortController();
const key = ref('');
const map = useTemplateRef<InstanceType<typeof RouteMap>>('routeMap');
const routeFileInput = useTemplateRef<HTMLInputElement>('routeFileInput');
const routeFileLauncher = useTemplateRef<InstanceType<typeof UiButton>>('routeFileLauncher');
const routeCopyLauncher = useTemplateRef<InstanceType<typeof UiButton>>('routeCopyLauncher');
const measurement = shallowRef<MapCoordinate[] | null>(null);
const markerFocus = shallowRef<MapFocus | null>(null);
const pois = shallowRef<Poi[]>([]);
const activePoi = shallowRef<Poi | null>(null);
const linkedPoiInTrip = ref<string>();
const pointPoiState = ref<EditorPointPoiState>();
const pointAccessIssue = ref('');
const locatedPoi = shallowRef<MapPoi | null>(null);
const locatedPlace = shallowRef<MapPlace | null>(null);
const duplicateOnMap = shallowRef<EditorPoiMatch | null>(null);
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
const trackDeletion = shallowRef<{
  route: ReadableRouteDraft;
  trackId: string;
  trackLabels: TrackDeletionDialog['trackLabels'];
  loading: boolean;
  issue?: string;
  preview?: TrackDeletionPreview;
}>();
const gapConnection = shallowRef<{ startId: string; endId: string; label: string }>();
const connectionSubmitted = ref(false);
const gapBuildMode = ref<EditorBuildMode>('automatic');
const gapTransportMode = ref<EditorTransportMode>('car');
const center: Position = { lon: 84.9565, lat: 56.4805 };
let poiAttachment: { poiId: string; key: string } | undefined;
let focusRequest = 0;
let poiRequest: AbortController | null = null;
let pointPoiRequest: AbortController | undefined;
let poiListRequest = 0;
let deletionRequest: AbortController | undefined;
let deletionInvoker: HTMLElement | undefined;
let gapInvoker: HTMLElement | undefined;

async function renewCsrf(signal: AbortSignal) {
  const profile = await identityApi.me(signal);
  signal.throwIfAborted();
  viewerId.value = profile.id;
  csrf.value = profile.csrf_token;
  return profile.csrf_token;
}

const editor = useRouteEditor(() => day.value?.route_id ?? '', () => csrf.value, renewCsrf);
const poiSearch = useRoutePoiSearch(() => props.tripId);
const poiReplacement = useRoutePoiReplacement({
  tripId: () => props.tripId,
  routeId: () => day.value?.route_id,
  dayLabel: id => t('catalog.day', { day: loaded.value?.days.find(item => item.route_id === id)?.position ?? '–' }),
  hasPublication: () => Boolean(loaded.value?.publication_id),
  signal: () => request.signal,
  request: editor.requestWithSession,
  async refreshDays(routeIds, signal) {
    if (routeIds.some(id => !loaded.value?.days.some(item => item.route_id === id))) {
      const current = await editorApi.getTrip(props.tripId, signal);
      signal.throwIfAborted();
      loaded.value = current;
    }
  },
  finish: refreshAfterReplacement,
});
const poiCreation = useRoutePoiCreation({
  tripId: () => props.tripId,
  position: () => pendingPoi.value?.position,
  signal: () => request.signal,
  request: editor.requestWithSession,
  busy: poiBusy,
  issue: poiIssue,
  finish(poi) {
    pendingPoi.value = null;
    duplicateOnMap.value = null;
    editor.setMode('view');
    focusPoi(poi, true);
  },
});
const {
  draft, mode, selection, editing, status, issue, busy, changed, readOnly, buildMode, transportMode,
  canEdit, canUndo, canRedo, localVersion, reviewingLocal, signInRequired, preview, conflict,
  photoSource, canAddPhoto, canEditTrackAttributes, canDiscardTrackAttributes, canRetryPhoto, pendingSplitTrackIds, savedTrackKeys,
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
watch([() => editor.confirmedRoute.value?.route_revision_id, status], ([revision, state], [previousRevision]) => {
  if (trackDeletion.value && (trackDeletion.value.route.route_revision_id !== revision || state === 'conflict')) {
    closeTrackDeletion();
  }
  if (gapConnection.value && (revision !== previousRevision || state === 'conflict')) {
    closeGap();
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
const routeFiles = useRouteFileExchange({
  signal: () => request.signal,
  importContext: importRouteFileContext,
  request: editor.requestWithSession,
  bind: bindRouteForImport,
  finish(route) {
    viewport.clear();
    ready.value = true;
    editor.acceptImportedRoute(route);
    void loadPois(request.signal);
    markerFocus.value = null;
  },
});
const routeFilePreview = computed(() => Boolean(routeFiles.state.value));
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
const elevationAttempt = shallowRef<{ routeId: string; revision: string }>();
const dayElevationCalculation = computed(() => {
  const saved = dayElevation.snapshot.value;
  if (!saved) {
    return;
  }
  const submitted = elevationAttempt.value?.routeId === saved.route_id
    && elevationAttempt.value.revision === saved.route_revision_id;
  const hasCandidates = saved.tracks.some(trackNeedsElevation);
  return {
    hasCandidates,
    enabled: hasCandidates && !!saved.route_revision_id && !!csrf.value && canEdit.value && !changed.value
      && !preparing.value && !poiBusy.value && !reordering.value,
    busy: submitted && busy.value,
    canRetry: submitted && !canEdit.value && !busy.value && (status.value === 'offline' || status.value === 'error'),
    issue: submitted ? issue.value : null,
    result: dayElevation.calculation.value,
  };
});
watch(status, (current) => {
  if (current === 'conflict' && elevationAttempt.value?.revision === dayElevation.snapshot.value?.route_revision_id) {
    dayElevation.close();
  }
});
const workingReady = computed(() => routeAvailable.value && !overview.value && !readOnly.value);
const canMeasure = computed(() => !routeFilePreview.value && routeAvailable.value && map.value?.ready === true && !readOnly.value
  && !busy.value && !preparing.value && !editing.value && !preview.value && !poiBusy.value && !pendingPoi.value
  && !activePoi.value && !confirmingClear.value);
const canSearchPoi = computed(() => !routeFilePreview.value && routeAvailable.value && map.value?.ready === true && Boolean(csrf.value) && !readOnly.value && !loading.value
  && !preparing.value && !busy.value && !poiBusy.value && !editing.value && !reordering.value && !pendingPoi.value
  && !activePoi.value && !measurement.value && !preview.value && !trackMerge.value && !gapConnection.value
  && !confirmingClear.value && !trackDeletion.value && (mode.value === 'view' || mode.value === 'draw'));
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
const canReorderPoints = computed(() => canMergeTrack.value && !editor.hasGaps.value && shownDraft.value.points.length >= 2 && !trackMerge.value);
const canRemoveTrack = computed(() => workingReady.value && canEdit.value && !changed.value && !reordering.value);
const canConnectGap = computed(() => canRemoveTrack.value && !editing.value && !trackMerge.value && !pendingPoi.value);
const canRetryGap = computed(() => connectionSubmitted.value && !canEdit.value && !busy.value
  && (status.value === 'offline' || status.value === 'error'));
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
const savedOpenPoint = computed(() => {
  const saved = editor.confirmedRoute.value;
  const current = selection.value;
  if (!editing.value || current?.type !== 'point' || !photoSource.value || !saved) {
    return;
  }
  return saved.points.find(point => point.point_id === current.id);
});
const canProposePointPoi = computed(() => Boolean(routeAvailable.value && csrf.value
  && loaded.value?.trip_id === props.tripId && !loaded.value.organization_id && day.value?.day_id === props.dayId
  && canEdit.value && !changed.value && savedOpenPoint.value && !savedOpenPoint.value.poi_id));
watch([
  () => savedOpenPoint.value?.point_id,
  () => savedOpenPoint.value?.poi_id,
  () => photoSource.value?.revisionId,
], () => void checkPointPoi());
const canReplacePoi = computed(() => routeAvailable.value && map.value?.ready === true && !readOnly.value && !!csrf.value
  && !preparing.value && !poiBusy.value && !poiReplacement.busy.value && !poiReplacement.sourceId.value && !reordering.value
  && !pendingPoi.value && !measurement.value && !preview.value && !trackMerge.value && !gapConnection.value
  && !confirmingClear.value && !trackDeletion.value && (mode.value === 'view' || mode.value === 'draw'));
const activePoiCanBeReplaced = computed(() => {
  const id = activePoi.value?.poi_id;
  return Boolean(canReplacePoi.value && id && (pois.value.some(poi => poi.poi_id === id) || draft.value.points.some(point => point.poi_id === id)));
});
const poiRatingTripId = computed(() => {
  const id = activePoi.value?.poi_id;
  return routeAvailable.value && id && (linkedPoiInTrip.value === id || pois.value.some(poi => poi.poi_id === id))
    ? props.tripId
    : undefined;
});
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
const sceneRouteKey = computed(() => {
  if (routeFiles.previewTracks.value.length) {
    return `${props.dayId}:file-preview`;
  }
  if (poiReplacement.onMap.value) {
    return `${mapRouteKey.value}:poi-replacement`;
  }
  return reorder.preview.value ? `${mapRouteKey.value}:reorder` : mapRouteKey.value;
});

const activeDay = computed(() => loaded.value?.days.find(item => item.day_id === props.dayId));
const deletionDialog = computed<TrackDeletionDialog | undefined>(() => {
  const context = trackDeletion.value;
  if (!context) {
    return;
  }
  const result = context.preview;
  if (!result) {
    return { trackLabels: context.trackLabels, loading: context.loading, issue: context.issue };
  }
  const originalStart = context.route.points[0];
  const nextStartId = result.remaining_point_ids[0];
  const nextStart = context.route.points.find(point => point.point_id === nextStartId);
  const pointLabel = (id: string) => routePointLabel(context.route.points, id);
  const date = activeDay.value?.local_date;
  const meeting = activeDay.value?.position === 1 && originalStart && originalStart.point_id !== nextStartId
    ? {
        before: routeStartLabel(originalStart, pointLabel(originalStart.point_id), date),
        after: routeStartLabel(nextStart, nextStartId ? pointLabel(nextStartId) : '', date),
      }
    : undefined;
  return {
    trackLabels: context.trackLabels,
    loading: false,
    impact: {
      points: result.removed_point_ids.map(pointLabel),
      gap: result.gap ? `${pointLabel(result.gap.start_point_id)} → ${pointLabel(result.gap.end_point_id)}` : undefined,
      meeting,
    },
  };
});
const unboundDay = computed(() => Boolean(day.value && !day.value.route_id));
const canImportRouteFile = computed(() => Boolean(importRouteFileContext()));
const routeFileExportTarget = computed(() => {
  const saved = elevationRoute.value;
  return saved?.route_revision_id && (!('tracks' in saved) || saved.tracks.length)
    ? { routeId: saved.route_id, revision: saved.route_revision_id }
    : null;
});
const routeCopySource = computed(() => {
  const trip = loaded.value;
  const active = day.value;
  const saved = routeFileExportTarget.value;
  if (!viewerId.value || !csrf.value || signIn.value || !trip || trip.trip_id !== props.tripId || trip.organization_id
    || active?.day_id !== props.dayId || !active.route_id) {
    return null;
  }
  const canCreate = saved?.routeId === active.route_id && canEdit.value && !changed.value && !editing.value
    && !preparing.value && !poiBusy.value && !routeFilePreview.value && !reordering.value;
  return {
    viewerId: viewerId.value,
    dayId: active.day_id,
    routeId: active.route_id,
    tripRevision: trip.trip_revision_id,
    routeRevision: canCreate ? saved.revision : null,
  };
});
const routeCopyAttempts = useState<Map<string, RouteDayCopyAttempt>>('route-day-copy-attempts', () => new Map());
const routeCopyNotice = useState<RouteDayCopyResult | null>('route-day-copy-notice', () => null);
const routeCopy = useRouteDayCopy({
  source: () => routeCopySource.value,
  signal: () => request.signal,
  request: editor.requestWithSession,
  attempts: routeCopyAttempts,
  finish: openCopiedRoute,
});
const copyNotice = computed(() => {
  const result = routeCopyNotice.value;
  if (result?.trip_id !== props.tripId || result.day_id !== props.dayId) {
    return '';
  }
  if (result.omitted_photo_count && result.omitted_poi_count) {
    return 'Некоторые фотографии и точки интереса не перенеслись в черновик.';
  }
  return result.omitted_photo_count
    ? 'Некоторые фотографии не перенеслись в черновик.'
    : result.omitted_poi_count ? 'Некоторые точки интереса не перенеслись в черновик.' : '';
});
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
const mapMode = computed(() => {
  if (routeFilePreview.value || duplicateOnMap.value || poiReplacement.onMap.value) {
    return 'view';
  }
  return editorMode.value === 'draw' ? 'build' : editorMode.value;
});
const mapSelection = computed(() => !reordering.value && !poiReplacement.onMap.value && shownSelection.value ? { kind: shownSelection.value.type, id: shownSelection.value.id } : null);
const mapPoints = computed(() => poiReplacement.onMap.value
  ? []
  : reorder.preview.value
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
  if (routeFilePreview.value) {
    return routeFiles.previewTracks.value;
  }
  if (poiReplacement.onMap.value) {
    return (poiReplacement.selectedDay.value?.tracks ?? []).flatMap(track => [
      { id: `${track.track_id}:before`, coordinates: geodesicTrack(track.before.coordinates), interactive: false },
      {
        id: `${track.track_id}:after`,
        coordinates: geodesicTrack(track.after.coordinates),
        dashed: true,
        interactive: false,
      },
    ]);
  }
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
const canFitRoute = computed(() => (routeAvailable.value || routeFilePreview.value) && map.value?.ready === true
  && (mapPoints.value.length > 0 || mapTracks.value.some(track => track.coordinates.length > 0)));
const mapPois = computed(() => {
  const replacementPreview = poiReplacement.preview.value;
  if (poiReplacement.onMap.value && replacementPreview) {
    return [
      { id: replacementPreview.source.poi.poi_id, position: replacementPreview.source.poi.position, label: `Исходное: ${replacementPreview.source.poi.name}` },
      { id: replacementPreview.target.poi.poi_id, position: replacementPreview.target.poi.position, label: `Выбранное: ${replacementPreview.target.poi.name}` },
    ];
  }
  const marks = new Map(pois.value.map(poi => [poi.poi_id, { id: poi.poi_id, position: poi.position, label: poi.name }]));
  if (locatedPoi.value) {
    const { id, position, label } = locatedPoi.value;
    marks.set(id, { id, position, label: label ?? '' });
  }
  if (duplicateOnMap.value) {
    const { id, position, name } = duplicateOnMap.value;
    marks.set(id, { id, position, label: name });
  }
  return [...marks.values()];
});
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
  if (editor.hasGaps.value && !reordering.value) {
    return 'В маршруте есть разрывы. Их можно соединить в схеме.';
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
  locatedPoi.value = null;
  locatedPlace.value = null;
  duplicateOnMap.value = null;
  poiSearch.close();
  poiReplacement.close();
  poiCreation.reset();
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
      if (result.items.some(poi => poi.poi_id === locatedPoi.value?.id)) {
        locatedPoi.value = null;
      }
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
  pointPoiRequest?.abort();
  request = new AbortController();
  routeFiles.reset();
  routeCopy.close();
  viewport.clear();
  reorder.close();
  closeTrackDeletion(false);
  closeGap(false);
  editor.resetRoute();
  closePoi();
  ready.value = false;
  day.value = null;
  key.value = '';
  markerFocus.value = null;
  pendingPoi.value = null;
  poiSearch.close();
  poiReplacement.close();
  poiCreation.reset();
  locatedPoi.value = null;
  locatedPlace.value = null;
  duplicateOnMap.value = null;
  poiAttachment = undefined;
  pointAccessIssue.value = '';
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

function importRouteFileContext(): RouteFileImportContext | null {
  const active = day.value;
  const trip = loaded.value;
  const current = editor.confirmedRoute.value;
  if (!active || active.day_id !== props.dayId || !trip || !csrf.value || loading.value || readOnly.value
    || changed.value || busy.value || editing.value || preparing.value || poiBusy.value
    || reordering.value || poiSearch.model.value || pendingPoi.value || activePoi.value
    || poiReplacement.sourceId.value || measurement.value || preview.value || confirmingClear.value
    || (active.route_id && (!ready.value || current?.route_id !== active.route_id || current.points.length || current.tracks.length))) {
    return null;
  }
  return {
    dayId: active.day_id,
    tripRevision: trip.trip_revision_id,
    routeId: active.route_id,
    revision: current?.route_revision_id ?? null,
  };
}

async function bindRouteForImport(context: RouteFileImportContext, key: string, signal: AbortSignal) {
  const next = await editor.requestWithSession(csrf => editorApi.ensureDayRoute(context.dayId, { trip_revision_id: context.tripRevision }, {
    csrf,
    key,
    signal,
  }), signal);
  signal.throwIfAborted();
  const bound = next.days.find(item => item.day_id === context.dayId);
  if (!bound?.route_id) {
    throw new EditorResponseError(503, { code: 'DEPENDENCY_UNAVAILABLE' });
  }
  const routeId = bound.route_id;
  const view = await editorApi.getRouteView(routeId, signal);
  signal.throwIfAborted();
  if (view.mode !== 'complete' || view.draft.availability !== 'available' || view.draft.route_id !== routeId
    || view.draft.points.length || view.draft.tracks.length) {
    throw new EditorResponseError(409, { code: 'ROUTE_IMPORT_NOT_EMPTY' });
  }
  loaded.value = next;
  day.value = bound;
  editor.resetDraft(view.draft);
  ready.value = true;
  return { routeId, revision: view.draft.route_revision_id };
}

function chooseRouteFile() {
  routeFileInput.value?.click();
}

function selectedRouteFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) {
    editor.setMode('view');
    markerFocus.value = null;
    void routeFiles.select(file);
  }
}

async function closeRouteFile() {
  const refresh = routeFiles.state.value?.locked;
  routeFiles.close();
  if (refresh) {
    reload();
  }
  else {
    await nextTick();
    routeFileLauncher.value?.$el.focus();
  }
}

function exportRouteFile(format: RouteFileFormat) {
  const target = routeFileExportTarget.value;
  if (target && day.value) {
    return routeFiles.save(format, target, day.value.position);
  }
}

function openCopiedRoute(result: RouteDayCopyResult | undefined) {
  if (result) {
    routeCopyNotice.value = result;
    void router.push(`/trips/${result.trip_id}/days/${result.day_id}/route`).catch(() => undefined);
  }
}

async function closeRouteCopy() {
  routeCopy.close();
  await nextTick();
  routeCopyLauncher.value?.$el.focus();
}

function editRoute(action: (data?: ReadableRouteDraft) => void | Promise<void>, object?: EditSelection['type']) {
  if (routeFilePreview.value || !routeAvailable.value || preparing.value || !canEdit.value || poiBusy.value || reordering.value) {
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

function calculateDayElevation() {
  const snapshot = dayElevation.snapshot.value;
  const revision = snapshot?.route_revision_id;
  if (!snapshot || !revision || !dayElevationCalculation.value?.enabled) {
    return;
  }
  elevationAttempt.value = { routeId: snapshot.route_id, revision };
  dayElevation.calculation.value = undefined;
  const calculate = () => editor.recalculateElevation(revision, (saved) => {
    elevationAttempt.value = undefined;
    dayElevation.applyCalculation(revision, saved);
  });
  return overview.value ? viewport.prepareEdit(calculate, snapshot) : calculate();
}

function retryDayElevation() {
  if (dayElevationCalculation.value?.canRetry) {
    return editor.retry();
  }
}

function reloadDayElevationRoute() {
  if (dayElevationCalculation.value?.canRetry) {
    elevationAttempt.value = undefined;
    reload();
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

function routePointLabel(points: ReadableRouteDraft['points'], id: string) {
  const index = points.findIndex(point => point.point_id === id);
  return index < 0 ? 'Маршрутная точка' : points[index]?.name || `Точка ${index + 1}`;
}

function restoreActionFocus(invoker: HTMLElement | undefined) {
  if (invoker) {
    void nextTick(() => {
      if (invoker.isConnected) {
        invoker.focus({ preventScroll: true });
      }
    });
  }
}

function closeTrackDeletion(restoreFocus = true) {
  deletionRequest?.abort();
  trackDeletion.value = undefined;
  if (restoreFocus) {
    restoreActionFocus(deletionInvoker);
  }
  deletionInvoker = undefined;
}

function requestTrackDeletion(id: string) {
  const current = editor.confirmedRoute.value;
  const track = current?.tracks.find(track => track.track_id === id);
  if (!canRemoveTrack.value || !current?.route_revision_id || !track) {
    return;
  }
  closeTrackDeletion(false);
  deletionInvoker = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  const from = routePointLabel(current.points, track.start_point_id);
  const to = routePointLabel(current.points, track.end_point_id);
  trackDeletion.value = {
    route: current,
    trackId: id,
    trackLabels: { endpoints: `${from} → ${to}`, name: track.name || undefined },
    loading: true,
  };
  return loadTrackDeletion();
}

async function loadTrackDeletion() {
  const context = trackDeletion.value;
  const revision = context?.route.route_revision_id;
  if (!context || !revision) {
    return;
  }
  deletionRequest?.abort();
  const { signal } = deletionRequest = new AbortController();
  trackDeletion.value = {
    ...context,
    loading: true,
    issue: undefined,
    preview: undefined,
  };
  try {
    const preview = await editorApi.previewTrackDeletion(context.route.route_id, context.trackId, revision, signal);
    if (!signal.aborted) {
      trackDeletion.value = {
        ...context,
        loading: false,
        issue: undefined,
        preview,
      };
    }
  }
  catch (error) {
    if (signal.aborted) {
      return;
    }
    const code = editorProblemCode(error);
    if (code === 'ROUTE_REVISION_CONFLICT' || code === 'ROUTE_GEOMETRY_RESTRICTED' || code === 'NOT_FOUND') {
      closeTrackDeletion(false);
      reloadChangedRoute();
      return;
    }
    trackDeletion.value = {
      ...context,
      loading: false,
      issue: describeEditorError(error),
      preview: undefined,
    };
  }
}

function deleteTrack() {
  const preview = trackDeletion.value?.preview;
  if (!preview || !canRemoveTrack.value) {
    return;
  }
  closeTrackDeletion(false);
  markerFocus.value = null;
  return editor.deleteTrack(preview.track_id, preview.route_revision_id);
}

function closeGap(restoreFocus = true) {
  gapConnection.value = undefined;
  connectionSubmitted.value = false;
  if (restoreFocus) {
    restoreActionFocus(gapInvoker);
  }
  gapInvoker = undefined;
}

function openGap(startId: string, endId: string) {
  const current = editor.confirmedRoute.value;
  if (!canConnectGap.value || !current || !routeGaps(draft.value).some(gap => gap.startPointId === startId && gap.endPointId === endId)) {
    return;
  }
  gapConnection.value = { startId, endId, label: `${routePointLabel(current.points, startId)} → ${routePointLabel(current.points, endId)}` };
  gapInvoker = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  connectionSubmitted.value = false;
  gapBuildMode.value = buildMode.value;
  gapTransportMode.value = transportMode.value;
}

function connectGap() {
  const context = gapConnection.value;
  if (!context || !canConnectGap.value) {
    return;
  }
  connectionSubmitted.value = true;
  return editor.connectGap(context.startId, context.endId, gapBuildMode.value, gapTransportMode.value);
}

async function clearRoute() {
  confirmingClear.value = false;
  markerFocus.value = null;
  locatedPoi.value = null;
  locatedPlace.value = null;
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
    const previous = data.tracks.find(track => track.end_point_id === pointId);
    const next = data.tracks.find(track => track.start_point_id === pointId);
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
      locatedPoi.value = null;
      poiCreation.reset();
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
  if (routeFilePreview.value || duplicateOnMap.value) {
    return;
  }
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
  linkedPoiInTrip.value = undefined;
}

async function confirmLinkedPoiMembership(id: string, signal: AbortSignal) {
  if (pois.value.some(poi => poi.poi_id === id)) {
    return;
  }
  const place = await editorApi.readTripPlaceSearchPoi(props.tripId, id, 'trip', signal).catch(() => undefined);
  if (!signal.aborted && activePoi.value?.poi_id === id && place?.poi_id === id && place.in_trip) {
    linkedPoiInTrip.value = id;
  }
}

function hideUnavailablePoiRating(id: string) {
  if (activePoi.value?.poi_id !== id) {
    return;
  }
  closePoi();
  discardPoiMarker(id);
  if (savedOpenPoint.value?.poi_id === id) {
    pointPoiState.value = 'unavailable';
  }
  poiIssue.value = 'Место недоступно в этой поездке.';
}

async function refreshPoiRatingContext(id: string, parentSignal: AbortSignal): Promise<boolean> {
  if (activePoi.value?.poi_id !== id || !poiRatingTripId.value || parentSignal.aborted) {
    return false;
  }
  poiRequest?.abort();
  const attempt = new AbortController();
  poiRequest = attempt;
  const signal = AbortSignal.any([attempt.signal, request.signal, parentSignal, AbortSignal.timeout(12_000)]);
  try {
    const updated = await editorApi.getPoi(id, signal);
    if (!signal.aborted && activePoi.value?.poi_id === id && updated.poi_id === id) {
      activePoi.value = updated;
      pois.value = pois.value.map(poi => poi.poi_id === id ? updated : poi);
      return true;
    }
  }
  catch (error) {
    if (attempt.signal.aborted || parentSignal.aborted || request.signal.aborted || poiRequest !== attempt || activePoi.value?.poi_id !== id) {
      return false;
    }
    if (editorProblemCode(error) === 'NOT_FOUND') {
      hideUnavailablePoiRating(id);
    }
  }
  return false;
}

function proposePointPoi(id: string) {
  if (!canProposePointPoi.value || savedOpenPoint.value?.point_id !== id) {
    return;
  }
  void router.push({ path: '/pois/manage', query: { trip: props.tripId, day: props.dayId, point: id } }).catch(() => undefined);
}

async function checkLinkedPointRoute(source: { routeId: string; revisionId: string }, signal: AbortSignal) {
  const view = await editorApi.getRouteView(source.routeId, signal);
  signal.throwIfAborted();
  const head = view.mode === 'complete' ? view.draft : view;
  if (head.route_id !== source.routeId) {
    throw new EditorResponseError(503, { code: 'DEPENDENCY_UNAVAILABLE' });
  }
  if (view.mode === 'complete' && view.draft.availability === 'geometry_restricted') {
    hidePoiData();
    markerFocus.value = null;
    editor.resetDraft(view.draft);
    pointAccessIssue.value = ['Место недоступно.', issue.value].filter(Boolean).join(' ');
    return false;
  }
  if (head.route_revision_id !== source.revisionId) {
    reloadChangedRoute();
    return false;
  }
  return true;
}

function showLinkedPointRouteError(error: unknown) {
  viewport.clear();
  editor.resetDraft(null);
  showViewportError(error);
}

async function checkPointPoi(open = false) {
  pointPoiRequest?.abort();
  const point = savedOpenPoint.value;
  const source = photoSource.value;
  if (!point?.poi_id || !source) {
    pointPoiState.value = undefined;
    return;
  }
  const attempt = new AbortController();
  const signal = AbortSignal.any([attempt.signal, AbortSignal.timeout(20_000)]);
  pointPoiRequest = attempt;
  pointPoiState.value = open ? 'opening' : 'checking';
  const result = await editorApi.getPoi(point.poi_id, signal).then(
    poi => ({ state: 'ready' as const, poi }),
    error => ({ state: canRetryRead(readFailureStatus(error)) ? 'error' as const : 'unavailable' as const }),
  );
  if (attempt.signal.aborted) {
    return;
  }
  if (result.state === 'unavailable') {
    discardPoiMarker(point.poi_id);
  }
  try {
    if (!await checkLinkedPointRoute(source, signal)) {
      return;
    }
    if (open && result.state === 'ready') {
      linkedPoiInTrip.value = undefined;
      activePoi.value = result.poi;
      void confirmLinkedPoiMembership(result.poi.poi_id, signal);
    }
    pointPoiState.value = result.state;
  }
  catch (error) {
    if (attempt.signal.aborted) {
      return;
    }
    if (result.state !== 'unavailable' && canRetryRead(readFailureStatus(error))) {
      pointPoiState.value = 'error';
    }
    else {
      showLinkedPointRouteError(error);
    }
  }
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
  if (routeFilePreview.value || reordering.value || duplicateOnMap.value || poiReplacement.onMap.value) {
    return;
  }
  if (!routeAvailable.value || preparing.value) {
    return;
  }
  locatedPlace.value = null;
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
      discardPoiMarker(item.id);
    }
    poiIssue.value = describeEditorError(error);
  }
}

function focusPoi(poi: Poi, inTrip: boolean, showDetails = true) {
  linkedPoiInTrip.value = undefined;
  if (inTrip) {
    const contains = pois.value.some(item => item.poi_id === poi.poi_id);
    pois.value = contains ? pois.value.map(item => item.poi_id === poi.poi_id ? poi : item) : [...pois.value, poi];
  }
  locatedPoi.value = inTrip ? null : { id: poi.poi_id, position: poi.position, label: poi.name };
  activePoi.value = showDetails ? poi : null;
  focusPoiMarker(poi.poi_id, poi.position);
}

function focusPoiMarker(id: string, position: Position) {
  locatedPlace.value = null;
  markerFocus.value = {
    kind: 'poi',
    id,
    position,
    request: ++focusRequest,
  };
}

function discardPoiMarker(id: string) {
  poiListRequest++;
  pois.value = pois.value.filter(poi => poi.poi_id !== id);
  if (locatedPoi.value?.id === id) {
    locatedPoi.value = null;
  }
  if (markerFocus.value?.kind === 'poi' && markerFocus.value.id === id) {
    markerFocus.value = null;
  }
}

function openPoiSearch() {
  const bounds = map.value?.getViewport()?.bounds;
  if (canSearchPoi.value && bounds) {
    poiSearch.open(bounds);
  }
}

function showReplacementSearch() {
  const bounds = map.value?.getViewport()?.bounds;
  const sourceId = poiReplacement.sourceId.value;
  if (!bounds || !sourceId) {
    return;
  }
  poiReplacement.changeTarget();
  poiSearch.open(bounds, async (cancel) => {
    const signal = AbortSignal.any([request.signal, cancel]);
    const source = pois.value.find(poi => poi.poi_id === sourceId) ?? await editorApi.getPoi(sourceId, signal);
    const { items } = await editor.requestWithSession(csrf => editorApi.checkPoiDuplicates({
      name: source.name,
      category_id: source.category_id,
      position: source.position,
      visibility: 'trip',
      scope_trip_id: props.tripId,
    }, { csrf, signal }), signal);
    return items.filter(hit => hit.poi.poi_id !== sourceId);
  });
}

function openPoiReplacement(sourceId: string) {
  if (!canReplacePoi.value) {
    return;
  }
  if (changed.value || busy.value || localVersion.value || conflict.value) {
    viewIssue.value = 'Сохрани текущие правки маршрута перед заменой места.';
    return;
  }
  closePoi();
  editor.closeEditor();
  editor.setMode('view');
  poiReplacement.start(sourceId);
  showReplacementSearch();
}

function choosePoiReplacement(match: EditorPoiMatch) {
  if (match.id !== poiReplacement.sourceId.value && poiSearch.findMatch(match.id)) {
    poiSearch.close();
    void poiReplacement.selectTarget(match.id);
  }
}

function closePoiReplacement() {
  if (!poiReplacement.busy.value) {
    poiSearch.close();
    poiReplacement.close();
    markerFocus.value = null;
  }
}

function showPoiReplacementMap() {
  const current = poiReplacement.preview.value;
  if (!current) {
    return;
  }
  const { position: source } = current.source.poi;
  const { position: target } = current.target.poi;
  const frameLongitude = (value: number) => value + 360 * Math.round((target.lon - value) / 360);
  const sourceLongitude = frameLongitude(source.lon);
  let west = Math.min(sourceLongitude, target.lon);
  let east = Math.max(sourceLongitude, target.lon);
  let south = Math.min(source.lat, target.lat);
  let north = Math.max(source.lat, target.lat);
  for (const track of poiReplacement.selectedDay.value?.tracks ?? []) {
    for (const [lon, lat] of [...track.before.coordinates, ...track.after.coordinates]) {
      west = Math.min(west, frameLongitude(lon));
      east = Math.max(east, frameLongitude(lon));
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
  }
  poiReplacement.onMap.value = true;
  markerFocus.value = west === east && south === north
    ? {
        kind: 'poi',
        id: current.target.poi.poi_id,
        position: target,
        request: ++focusRequest,
      }
    : {
        kind: 'track',
        id: 'poi-replacement',
        bounds: normalizeMapBounds([west, south, east, north]),
        request: ++focusRequest,
      };
}

function returnToPoiReplacement() {
  poiReplacement.onMap.value = false;
  markerFocus.value = null;
}

function refreshAfterReplacement(result: PoiReplacementResult) {
  for (const changedRoute of result.routes) {
    const changedDay = loaded.value?.days.find(item => item.route_id === changedRoute.route_id);
    if (changedDay) {
      daySelections.delete(changedDay.day_id);
    }
  }
  pois.value = [];
  resetDay();
  const { signal } = request;
  void load().then(async () => {
    if (signal.aborted || !routeAvailable.value || readOnly.value) {
      return;
    }
    try {
      const poi = await editorApi.getPoi(result.poi_id, signal);
      if (!signal.aborted) {
        focusPoi(poi, pois.value.some(item => item.poi_id === poi.poi_id), false);
      }
    }
    catch (error) {
      if (!signal.aborted) {
        poiIssue.value = describeEditorError(error);
      }
    }
  });
}

function undoPoiReplacement() {
  if (changed.value || busy.value || localVersion.value || conflict.value || poiReplacement.sourceId.value) {
    viewIssue.value = 'Сохрани текущие правки маршрута перед отменой замены.';
    return;
  }
  return poiReplacement.undo();
}

function changePoiSearch(input: Pick<EditorPoiSearchModel, 'query' | 'scope' | 'wholeMap'>) {
  poiSearch.change(input);
}

async function openFoundPoi(match: EditorPoiMatch, attach: boolean) {
  if (!poiSearch.findMatch(match.id) || poiBusy.value || !canSearchPoi.value || (match.source && attach)) {
    return;
  }
  const { signal } = request;
  poiSearch.attachPending(match.id);
  poiBusy.value = true;
  poiIssue.value = '';
  try {
    const found = await poiSearch.resolveMatch(match.id, signal);
    signal.throwIfAborted();
    if (!found) {
      return;
    }
    if (attach) {
      await attachFoundPoi(found, signal);
    }
    else {
      poiSearch.close();
      editor.setMode('view');
      await nextTick();
      signal.throwIfAborted();
      focusFoundPlace(found);
      map.value?.focusCanvas();
    }
    if (!found.source) {
      void loadPois(signal);
    }
  }
  catch (error) {
    if (!signal.aborted) {
      const code = editorProblemCode(error);
      if (code === 'NOT_FOUND' || code === 'POI_SCOPE_RESTRICTED') {
        poiSearch.discardHit(match.id, 'Выбранное место больше недоступно.');
        discardPoiMarker(match.id);
      }
      else {
        poiSearch.attachPending(undefined, describeEditorError(error));
      }
    }
  }
  finally {
    if (!signal.aborted) {
      poiBusy.value = false;
    }
  }
}

async function attachFoundPoi(found: EditorPoiMatch, signal: AbortSignal) {
  if (!found.inTrip) {
    if (poiAttachment?.poiId !== found.id) {
      poiAttachment = { poiId: found.id, key: crypto.randomUUID() };
    }
    const { key } = poiAttachment;
    await editor.requestWithSession(csrf => editorApi.attachPoi(props.tripId, found.id, { csrf, key, signal }), signal);
    signal.throwIfAborted();
  }
  const poi = await editorApi.getPoi(found.id, signal);
  signal.throwIfAborted();
  poiAttachment = undefined;
  poiSearch.close();
  editor.setMode('view');
  focusPoi(poi, true);
}

function focusFoundPlace({ id, name, position, source, inTrip }: EditorPoiMatch) {
  const marker = { position, label: name };
  if (source) {
    locatedPoi.value = null;
    locatedPlace.value = marker;
    markerFocus.value = {
      kind: 'place',
      id,
      position,
      request: ++focusRequest,
    };
    return;
  }
  pois.value = inTrip
    ? pois.value.map(poi => poi.poi_id === id ? { ...poi, position } : poi)
    : pois.value.filter(poi => poi.poi_id !== id);
  locatedPoi.value = inTrip && pois.value.some(poi => poi.poi_id === id) ? null : { id, ...marker };
  focusPoiMarker(id, position);
}

function focusPoiDuplicate(match: EditorPoiMatch) {
  if (!poiBusy.value && poiCreation.model.value?.items.some(item => item.id === match.id)) {
    duplicateOnMap.value = match;
    markerFocus.value = {
      kind: 'poi',
      id: match.id,
      position: match.position,
      request: ++focusRequest,
    };
  }
}

function closePoiDuplicateMap() {
  duplicateOnMap.value = null;
}

function stopPoi() {
  poiCreation.reset();
  duplicateOnMap.value = null;
  pendingPoi.value = null;
  poiIssue.value = '';
  editor.setMode('view');
}

function guardUnsaved(event: BeforeUnloadEvent) {
  if (!changed.value && !busy.value && !reorder.dirty.value && !poiReplacement.busy.value
    && routeFiles.state.value?.status !== 'saving') {
    return;
  }
  event.preventDefault();
  event.returnValue = '';
}

function confirmRouteChange() {
  return (!changed.value && !busy.value && !reorder.dirty.value && !poiReplacement.busy.value && routeFiles.state.value?.status !== 'saving')
    || window.confirm('Маршрут содержит несохранённые изменения. Выйти из редактора?');
}

function leaveDay() {
  if (!confirmRouteChange()) {
    return false;
  }
  if (routeCopy.state.value?.status !== 'done') {
    routeCopy.close();
  }
  return true;
}

onBeforeRouteLeave(leaveDay);
onBeforeRouteUpdate((to, from) => to.path === from.path || leaveDay());
watch(() => props.dayId, reload);
onMounted(() => {
  window.addEventListener('beforeunload', guardUnsaved);
  void load();
});
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', guardUnsaved);
  request.abort();
  pointPoiRequest?.abort();
  closeTrackDeletion(false);
  closeGap(false);
  reorder.close();
  closePoi();
  poiSearch.close();
  poiReplacement.close();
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
    :busy="busy || poiBusy || preparing || poiReplacement.busy.value || routeFilePreview"
    :can-add-photo="canAddPhoto"
    :can-clear="Boolean(canClear)"
    :can-connect-gap="canConnectGap"
    :can-discard-track-attributes="canDiscardTrackAttributes"
    :can-edit-track-attributes="canEditTrackAttributes"
    :can-fit-route="canFitRoute"
    :can-measure="canMeasure"
    :can-merge-track="canMergeTrack"
    :can-move-point="canMoveMapPoint"
    :can-propose-point-poi="canProposePointPoi"
    :can-redo="canRedo"
    :can-remove-track="canRemoveTrack"
    :can-reorder-points="canReorderPoints"
    :can-replace-active-poi="activePoiCanBeReplaced"
    :can-replace-point-poi="canReplacePoi"
    :can-retry-photo="canRetryPhoto"
    :can-retry-track-merge="canRetryTrackMerge"
    :can-search-poi="canSearchPoi"
    :can-show-day-elevation="canShowDayElevation"
    :can-split-track="canSplitTrack"
    :can-undo="canUndo"
    :conflict="conflict"
    :day-date="activeDay?.local_date"
    :day-elevation="dayElevation.state.value"
    :day-elevation-calculation="dayElevationCalculation"
    :day-id="dayId"
    :day-label="dayLabel"
    :draft="shownDraft"
    :editing="editing"
    :first-day="activeDay?.position === 1"
    :geometry-locked="geometryLocked"
    :has-local-version="Boolean(localVersion)"
    :issue="pointAccessIssue || issue || poiIssue || viewIssue"
    :loading="loading"
    :loading-scheme="Boolean(overview && !scheme)"
    :measurement="measurementSummary"
    :mode="editorMode"
    :mode-help="help"
    :other-days="otherDays"
    :pending-object="pendingObject"
    :pending-poi="pendingPoi"
    :photo-source="photoSource"
    :poi-duplicate-on-map="Boolean(duplicateOnMap)"
    :poi-duplicates="poiCreation.model.value"
    :poi-rating-trip-id="poiRatingTripId"
    :poi-replacement="poiReplacement.model.value"
    :poi-replacement-on-map="poiReplacement.onMap.value"
    :poi-replacement-result="poiReplacement.result.value"
    :poi-replacement-source-id="poiReplacement.sourceId.value"
    :poi-search="poiSearch.model.value"
    :point-poi-state="pointPoiState"
    :point-reorder="reorder.model.value"
    :preparing-edit="preparing"
    :preview="preview"
    :read-only="!routeAvailable || readOnly"
    :refresh-poi-rating-context="refreshPoiRatingContext"
    :reorder-preview-ready="Boolean(reorder.preview.value)"
    :route-file-preview="routeFilePreview"
    :scheme-route-id="mapRouteKey"
    :selection="shownSelection"
    :sign-in-required="signInRequired"
    :status="overview ? 'saved' : status"
    :title="loaded?.title ?? t('routeEditor.title')"
    :title-pending="loading && !loaded"
    :track-merge="trackMerge"
    :transport-mode="transportMode"
    :viewing-local="reviewingLocal"
    @accept-poi-duplicate="(match: EditorPoiMatch) => poiCreation.reuse(match.id)"
    @accept-preview="editWorking(editor.acceptPreview)"
    @add-photo="editWorking(() => editor.addPhoto($event))"
    @attach-poi="(match: EditorPoiMatch) => openFoundPoi(match, true)"
    @build-change="buildMode = $event"
    @calculate-day-elevation="calculateDayElevation"
    @cancel-opening="viewport.cancelEdit"
    @cancel-poi="stopPoi"
    @cancel-preview="editor.cancelPreview"
    @cancel-server="editor.cancelServer"
    @change-poi-replacement-target="showReplacementSearch"
    @change-poi-search="changePoiSearch"
    @choose-alternative="editWorking(() => editor.chooseAlternative($event))"
    @clear-measurement="clearMeasurement"
    @clear-route="requestClear"
    @close-day-elevation="dayElevation.close"
    @close-editor="editor.closeEditor"
    @close-poi="closePoi"
    @close-poi-replacement="closePoiReplacement"
    @close-poi-search="poiSearch.close"
    @close-track-merge="trackMerge = undefined"
    @confirm-poi-replacement="poiReplacement.confirm"
    @connect-gap="openGap"
    @create-distinct-poi="poiCreation.createDistinct"
    @create-poi="poiCreation.submit"
    @discard-track-attributes="editor.discardTrackAttributes"
    @dismiss-poi-replacement-result="poiReplacement.dismissResult"
    @edit-poi-fields="poiCreation.backToFields"
    @fit-route="fitRoute"
    @keep-local="editor.keepLocal"
    @load-server="editor.loadServer"
    @locate-poi="(match: EditorPoiMatch) => openFoundPoi(match, false)"
    @locate-poi-duplicate="focusPoiDuplicate"
    @mode-change="setMode"
    @move-point="moveFromScheme"
    @open-day-elevation="dayElevation.open"
    @open-poi-replacement="openPoiReplacement"
    @open-poi-search="openPoiSearch"
    @open-point-poi="checkPointPoi(true)"
    @open-point-reorder="openPointReorder"
    @open-track-merge="openTrackMerge"
    @poi-rating-unavailable="hideUnavailablePoiRating"
    @propose-point-poi="proposePointPoi"
    @redo="editWorking(editor.redo)"
    @reload-day-elevation-route="reloadDayElevationRoute"
    @remove-point="editWorking(() => editor.dropPoint($event))"
    @remove-track="requestTrackDeletion"
    @reorder-cancel="reorder.close"
    @reorder-connection="reorder.connection"
    @reorder-move="reorder.move"
    @reorder-preview="reorder.calculate"
    @reorder-retry-media="reorder.loadMedia"
    @reorder-save="reorder.save"
    @reorder-transfer="reorder.transfer"
    @retry="editor.retry"
    @retry-day-elevation="retryDayElevation"
    @retry-photo="editor.retry"
    @retry-poi-replacement="poiReplacement.retry"
    @retry-poi-search="poiSearch.retry"
    @retry-point-poi="checkPointPoi()"
    @return-to-poi-duplicates="closePoiDuplicateMap"
    @return-to-poi-replacement="returnToPoiReplacement"
    @scheme-visible="schemeVisible = $event"
    @select="focus"
    @select-poi-replacement="choosePoiReplacement"
    @select-poi-replacement-day="poiReplacement.selectDay"
    @show-poi-replacement-map="showPoiReplacementMap"
    @split-track="splitFromScheme"
    @submit-poi-search="poiSearch.submit"
    @submit-track-merge="submitTrackMerge"
    @transport-change="transportMode = $event"
    @undo="editWorking(editor.undo)"
    @undo-poi-replacement="undoPoiReplacement"
    @update-point="editWorking(() => editor.updatePoint($event))"
    @update-track="editWorking(() => editor.changeTrack($event))"
    @use-server="editor.useServer"
  >
    <template #route-files>
      <input
        ref="routeFileInput"
        accept=".gpx,.geojson,.json"
        aria-label="Файл маршрута"
        hidden
        type="file"
        @change="selectedRouteFile"
      >
      <RouteFileImportPanel
        v-if="routeFiles.state.value"
        :conflict="routeFiles.state.value.conflict"
        :file-name="routeFiles.state.value.fileName"
        :gaps="routeFiles.gaps.value"
        :ignored="routeFiles.state.value.preview?.ignored"
        :issue="routeFiles.state.value.issue"
        :loading="routeFiles.state.value.status === 'loading'"
        :locked="routeFiles.state.value.locked"
        :saving="routeFiles.state.value.status === 'saving'"
        :segments="routeFiles.state.value.preview?.segments.length"
        :transport="routeFiles.state.value.transport"
        @choose="chooseRouteFile"
        @close="closeRouteFile"
        @confirm="routeFiles.confirm"
        @transport="routeFiles.changeTransport"
      />
      <section v-else-if="!unboundDay && (canImportRouteFile || routeFileExportTarget || routeCopy.pending.value)" :aria-label="t('routeEditor.fileActions')" class="route-file-actions">
        <p v-if="routeFiles.exportIssue.value" class="route-file-export-issue" role="alert">{{ routeFiles.exportIssue.value }}</p>
        <UiButton
          v-if="canImportRouteFile"
          ref="routeFileLauncher"
          variant="ghost"
          @click="chooseRouteFile"
        >Импорт маршрута</UiButton>
        <template v-if="routeFileExportTarget">
          <span aria-hidden="true" class="route-file-short-label route-file-download-label">{{ t('routeEditor.download') }}</span>
          <UiButton
            :aria-label="t('routeEditor.downloadGpx')"
            :disabled="Boolean(routeFiles.exporting.value)"
            :loading="routeFiles.exporting.value === 'gpx'"
            variant="ghost"
            @click="exportRouteFile('gpx')"
          >
            <span class="route-file-long-label">{{ t('routeEditor.downloadGpx') }}</span>
            <span class="route-file-short-label">GPX</span>
          </UiButton>
          <UiButton
            :aria-label="t('routeEditor.downloadGeojson')"
            :disabled="Boolean(routeFiles.exporting.value)"
            :loading="routeFiles.exporting.value === 'geojson'"
            variant="ghost"
            @click="exportRouteFile('geojson')"
          >
            <span class="route-file-long-label">{{ t('routeEditor.downloadGeojson') }}</span>
            <span class="route-file-short-label">GeoJSON</span>
          </UiButton>
        </template>
        <UiButton
          v-if="!systemError && routeCopySource && (routeFileExportTarget || routeCopy.pending.value)"
          ref="routeCopyLauncher"
          :aria-label="t(routeCopy.pending.value ? 'routeEditor.checkRouteCopy' : 'routeEditor.duplicateRoute')"
          class="route-file-copy-action"
          :disabled="!routeCopy.canOpen.value"
          variant="ghost"
          @click="routeCopy.open"
        >
          <template v-if="routeCopy.pending.value">{{ t('routeEditor.checkRouteCopy') }}</template>
          <template v-else>
            <span class="route-file-long-label">{{ t('routeEditor.duplicateRoute') }}</span>
            <span class="route-file-short-label">{{ t('routeEditor.duplicateRouteShort') }}</span>
          </template>
        </UiButton>
      </section>
      <UiStatus v-if="copyNotice" class="route-copy-notice" tone="warning">{{ copyNotice }}</UiStatus>
    </template>
    <template #map>
      <ClientOnly>
        <RouteMap
          ref="routeMap"
          basemap-chooser
          :bounds="poiReplacement.onMap.value ? undefined : overview?.bounds"
          :center="center"
          compass
          :focus="markerFocus"
          :hint="mapHint"
          kit-zoom
          :layered-points="Boolean(overview)"
          loading-view="surface"
          :measurement="measurement ?? undefined"
          :mobile-inline-controls="reordering"
          :mode="mapMode"
          :place="systemError || signIn || poiReplacement.onMap.value ? null : locatedPlace"
          :points="mapPoints"
          :pois="systemError || signIn ? [] : mapPois"
          :report-viewport="Boolean(overview) && !poiReplacement.onMap.value"
          :route-key="sceneRouteKey"
          :selected-track="poiReplacement.onMap.value ? undefined : viewport.selectedTrack.value"
          :selection="mapSelection"
          :style-url="config.public.routeMapStyle || undefined"
          :terrain-pilot="showTerrainPilot"
          :track-double-click="!reordering && !poiReplacement.onMap.value && workingReady && (canSplitTrack || pendingSplitTrackIds.size > 0)"
          :tracks="mapTracks"
          @coordinate="pickCoordinate"
          @point-drag-end="moveFromMap"
          @select="pickMapItem"
          @track-double-click="splitFromMap"
          @viewport="observeMap"
        />
      </ClientOnly>
    </template>
    <template v-if="!loading && !ready && !systemError && !routeFilePreview" #unavailable>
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
        <UiButton v-if="canImportRouteFile" ref="routeFileLauncher" @click="chooseRouteFile">Импорт маршрута</UiButton>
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
      <UiButton v-if="routeCopy.pending.value" ref="routeCopyLauncher" @click="routeCopy.open">Проверить копию маршрута</UiButton>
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

  <RouteChangeDialogs
    v-model:build-mode="gapBuildMode"
    v-model:transport-mode="gapTransportMode"
    :busy="busy"
    :connection="gapConnection && { label: gapConnection.label, issue: connectionSubmitted ? issue ?? undefined : undefined, canRetry: canRetryGap }"
    :deletion="deletionDialog"
    @cancel-connection="closeGap"
    @cancel-deletion="closeTrackDeletion"
    @confirm-connection="connectGap"
    @confirm-deletion="deleteTrack"
    @retry-connection="editor.retry"
    @retry-deletion="loadTrackDeletion"
  />

  <DraftCopyDialog
    v-if="routeCopy.state.value"
    pending-label="Копируем маршрут…"
    photo-label="Перенести мои фото"
    refresh-label="Обновить маршрут"
    :state="routeCopy.state.value"
    title="Дублировать маршрут"
    @close="closeRouteCopy"
    @confirm="routeCopy.confirm"
    @open="openCopiedRoute(routeCopy.state.value.result)"
    @photos="routeCopy.changePhotos"
    @refresh="reload"
  >
    Маршрут и программа этого дня попадут в новый приватный черновик. Местное время встреч сохранится. Даты нужно будет указать заново.
  </DraftCopyDialog>

  <UiDialog
    v-if="ready"
    v-model="confirmingClear"
    class="route-clear-dialog"
    layout="confirmation"
    :subtitle="loaded && dayLabel ? t('routeEditor.clearContext', { day: dayLabel, title: loaded.title }) : undefined"
    :title="t('routeEditor.clearTitle')"
  >
    <p class="route-clear-message">{{ t('routeEditor.clearMessage') }}</p>
    <div class="route-clear-actions">
      <UiButton autofocus @click="confirmingClear = false">{{ t('identity.cancel') }}</UiButton>
      <UiButton variant="danger" @click="clearRoute">{{ t('routeEditor.clearAction') }}</UiButton>
    </div>
  </UiDialog>
</template>

<style scoped>
.route-clear-dialog :deep(.tk-dialog-header > div) {
  min-inline-size: 0;
}

.route-clear-dialog :deep(.tk-dialog-header > button) {
  align-self: flex-start;
}

.route-clear-dialog :deep(.tk-dialog-header p) {
  margin-block-start: var(--tk-space-1);
  font-size: var(--tk-text-sm);
  overflow-wrap: anywhere;
}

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

.route-clear-actions > .tk-ui-button {
  inline-size: auto;
  min-inline-size: var(--tk-target);
}

@media (max-width: 399px) {
  .route-clear-actions > .tk-ui-button {
    --tk-control-font: var(--tk-text-sm);
    --tk-control-padding: var(--tk-space-2);
  }

  .route-clear-actions > .tk-ui-button:first-child {
    flex: 1 1 auto;
  }
}

.route-file-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--tk-space-1);
}

.route-file-actions > .tk-ui-button {
  inline-size: auto;
}

.route-file-short-label { display: none; }

.route-file-export-issue {
  margin: 0;
  color: var(--tk-warning);
  overflow-wrap: anywhere;
}

.route-copy-notice {
  justify-self: start;
}

.route-load-error {
  display: grid;
  place-items: safe center;
  overflow: auto;
  background: var(--tk-canvas);
  color: var(--tk-ink);
}

@media (max-width: 767px) {
  .route-file-actions {
    justify-content: flex-start;
    padding-inline: var(--tk-space-3);
  }

  .route-file-actions > .tk-ui-button {
    --tk-control-font: var(--tk-text-sm);
    --tk-control-padding: var(--tk-space-2);
    min-inline-size: var(--tk-target);
    min-block-size: var(--tk-target);
  }

  .route-file-long-label { display: none; }
  .route-file-short-label { display: inline; }
  .route-file-download-label {
    color: var(--tk-muted);
    font-size: var(--tk-text-sm);
    font-weight: 600;
  }
  .route-file-copy-action { margin-inline-start: auto; }
  .route-file-export-issue { flex-basis: 100%; }
}
</style>
