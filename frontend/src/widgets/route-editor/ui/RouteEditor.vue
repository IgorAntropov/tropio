<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useId,
  useTemplateRef,
  watch,
} from 'vue';
import type { ImageUpload } from '@fsd/shared/image-file';
import {
  UiBackLink,
  UiButton,
  UiScrollArea,
  UiSegmented,
  UiSelect,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import { UiIcon } from '@fsd/shared/ui/icon';
import type { SchemeScrollPosition } from '@fsd/shared/ui/route-scheme';
import type { ReorderPanelPatch } from '../model/reorder-panel';
import type {
  EditorBuildMode,
  EditorMode,
  EditorObject,
  EditorPoiChange,
  EditorPoiMatch,
  EditorPointChange,
  EditorPoiSearchCriteria,
  EditorProps,
  EditorSelection,
  EditorStatus,
  EditorTrackChange,
  EditorTrackMergeChange,
  EditorTransportMode,
} from '../types';
import EditorConflict from './EditorConflict.vue';
import EditorDayElevation from './EditorDayElevation.vue';
import EditorIssue from './EditorIssue.vue';
import EditorObjectForm from './EditorObjectForm.vue';
import EditorObjectLoading from './EditorObjectLoading.vue';
import EditorPlaceSearch from './EditorPlaceSearch.vue';
import EditorPoiDetails from './EditorPoiDetails.vue';
import EditorPoiForm from './EditorPoiForm.vue';
import EditorPoiReplacement from './EditorPoiReplacement.vue';
import EditorPoiSearch from './EditorPoiSearch.vue';
import EditorPointReorder from './EditorPointReorder.vue';
import EditorRoutePreview from './EditorRoutePreview.vue';
import EditorTimeline from './EditorTimeline.vue';
import EditorTrackMerge from './EditorTrackMerge.vue';
import {
  distanceLabel,
  routableTransportModes,
  routeDistance,
  transportIcons,
  useEditorCopy,
} from './presentation';

const props = defineProps<EditorProps>();
const emit = defineEmits<{
  'mode-change': [mode: EditorMode];
  'fit-route': [];
  'clear-measurement': [];
  'transport-change': [mode: EditorTransportMode];
  'build-change': [mode: EditorBuildMode];
  'select': [selection: EditorSelection, openDetails: boolean];
  'scheme-visible': [shown: boolean];
  'close-editor': [];
  'open-day-elevation': [];
  'close-day-elevation': [];
  'calculate-day-elevation': [];
  'retry-day-elevation': [];
  'reload-day-elevation-route': [];
  'cancel-opening': [];
  'update-point': [change: EditorPointChange];
  'update-track': [change: EditorTrackChange];
  'move-point': [id: string];
  'remove-point': [id: string];
  'remove-track': [id: string];
  'connect-gap': [startPointId: string, endPointId: string];
  'split-track': [id: string];
  'open-track-merge': [id: string];
  'close-track-merge': [];
  'submit-track-merge': [change: EditorTrackMergeChange];
  'open-point-reorder': [];
  'reorder-move': [id: string, index: number];
  'reorder-connection': [id: string, patch: ReorderPanelPatch];
  'reorder-transfer': [id: string, target: string | undefined];
  'reorder-retry-media': [];
  'reorder-preview': [];
  'reorder-save': [];
  'reorder-cancel': [];
  'undo': [];
  'redo': [];
  'clear-route': [];
  'retry': [];
  'discard-track-attributes': [];
  'accept-preview': [];
  'choose-alternative': [index: number];
  'cancel-preview': [];
  'load-server': [];
  'cancel-server': [];
  'use-server': [];
  'keep-local': [];
  'create-poi': [change: EditorPoiChange];
  'cancel-poi': [];
  'close-poi': [];
  'poi-rating-unavailable': [id: string];
  'open-poi-search': [];
  'close-poi-search': [];
  'change-poi-search': [criteria: EditorPoiSearchCriteria];
  'retry-poi-search': [];
  'submit-poi-search': [];
  'locate-poi': [match: EditorPoiMatch];
  'attach-poi': [match: EditorPoiMatch];
  'accept-poi-duplicate': [match: EditorPoiMatch];
  'locate-poi-duplicate': [match: EditorPoiMatch];
  'return-to-poi-duplicates': [];
  'create-distinct-poi': [reason: string];
  'edit-poi-fields': [];
  'propose-point-poi': [id: string];
  'open-point-poi': [];
  'retry-point-poi': [];
  'open-poi-replacement': [sourcePoiId: string];
  'select-poi-replacement': [match: EditorPoiMatch];
  'select-poi-replacement-day': [routeId: string];
  'show-poi-replacement-map': [];
  'return-to-poi-replacement': [];
  'change-poi-replacement-target': [];
  'retry-poi-replacement': [];
  'confirm-poi-replacement': [];
  'close-poi-replacement': [];
  'undo-poi-replacement': [];
  'dismiss-poi-replacement-result': [];
  'add-photo': [ImageUpload];
  'retry-photo': [];
}>();

const { t } = useEditorCopy();
const view = ref('map');
const comparison = ref(false);
const schemePanel = useTemplateRef<HTMLElement>('schemePanel');
const schemeArea = useTemplateRef<InstanceType<typeof UiScrollArea>>('schemeArea');
const timeline = useTemplateRef<InstanceType<typeof EditorTimeline>>('timeline');
const reorderButton = useTemplateRef<InstanceType<typeof UiButton>>('reorderButton');
const reorderHeading = useTemplateRef<HTMLElement>('reorderHeading');
const reorderMapStatus = useTemplateRef<HTMLElement>('reorderMapStatus');
const reorderMapGuidance = useTemplateRef<HTMLElement>('reorderMapGuidance');
const reorderMapGuidanceHeight = ref(0);
const dayScrollPositions = new Map<string, { routeId: string; position: SchemeScrollPosition }>();
const restoringDay = ref<string>();
const measureButton = useTemplateRef<InstanceType<typeof UiButton>>('measureButton');
const mobileToolsButton = useTemplateRef<InstanceType<typeof UiButton>>('mobileToolsButton');
const placeSearchControls = useTemplateRef<InstanceType<typeof EditorPlaceSearch>>('placeSearchControls');
const placeSearch = computed(() => props.poiReplacementSourceId ? null : props.poiSearch);
const poiMapReturn = useTemplateRef<InstanceType<typeof UiButton>>('poiMapReturn');
const replacementMapReturn = useTemplateRef<InstanceType<typeof UiButton>>('replacementMapReturn');
const mapToolsId = useId();
const mapToolsOpen = ref(false);
const schemeVisible = ref(false);
const waitingScheme = computed(() => props.loading || props.loadingScheme);
let objectInvoker: HTMLElement | undefined;
let replacementInvoker: { view: string; element?: HTMLElement } | undefined;
let elevationInvoker: HTMLElement | undefined;
let pointMoveOrigin: string | undefined;
let trackMergeOrigin: { pointId: string; dayId?: string; routeId?: string } | undefined;
let schemeObserver: ResizeObserver | undefined;
let hiddenScheme: { dayId: string; selection: EditorSelection | null | undefined } | undefined;

onMounted(() => {
  const panel = schemePanel.value;
  const launcher = mobileToolsButton.value?.$el as HTMLButtonElement | undefined;
  if (!panel) {
    return;
  }
  schemeObserver = new ResizeObserver(() => {
    schemeVisible.value = panel.clientWidth > 0 && panel.clientHeight > 0;
    emit('scheme-visible', schemeVisible.value);
    if (launcher && !launcher.offsetWidth && mapToolsOpen.value) {
      mapToolsOpen.value = false;
      if (document.activeElement === document.body || document.activeElement === launcher) {
        const tools = document.getElementById(mapToolsId);
        const button = tools?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? tools?.querySelector('button');
        button?.focus({ preventScroll: true });
      }
    }
  });
  schemeObserver.observe(panel);
  if (launcher) {
    schemeObserver.observe(launcher);
  }
});
onBeforeUnmount(() => schemeObserver?.disconnect());

function rememberSchemeScroll(dayId: string | undefined, routeId: string | undefined) {
  const host = schemeArea.value?.viewport;
  if (!dayId || !routeId || dayId === restoringDay.value || !host?.clientHeight || !timeline.value) {
    return;
  }
  const position = timeline.value.captureScroll(host);
  if (position) {
    dayScrollPositions.set(dayId, { routeId, position });
  }
}

watch([restoringDay, waitingScheme, schemeVisible, timeline, () => props.schemeRouteId],
  async ([dayId, waiting, visible, list, routeId], _, onCleanup) => {
    const host = schemeArea.value?.viewport;
    if (!dayId || !routeId || waiting || !visible || !host?.clientHeight || dayId !== props.dayId) {
      return;
    }
    const restore = new AbortController();
    onCleanup(() => restore.abort());
    const saved = dayScrollPositions.get(dayId);
    if (saved && saved.routeId === routeId && list) {
      await list.restoreScroll(host, saved.position, restore.signal);
    }
    else {
      host.scrollTop = 0;
    }
    if (!restore.signal.aborted && dayId === props.dayId) {
      restoringDay.value = undefined;
    }
  }, { flush: 'post' });

function selectFromTimeline(item: EditorSelection, openDetails: boolean, invoker: EventTarget | null) {
  if (openDetails && invoker instanceof HTMLElement) {
    objectInvoker = invoker;
  }
  emit('select', item, openDetails);
}

async function closeObjectForm() {
  const invoker = objectInvoker;
  objectInvoker = undefined;
  if (props.pendingObject) {
    emit('cancel-opening');
  }
  else {
    emit('close-editor');
  }
  await nextTick();
  invoker?.focus({ preventScroll: true });
}

function showDayElevation(event: MouseEvent) {
  if (event.currentTarget instanceof HTMLElement) {
    elevationInvoker = event.currentTarget;
  }
  emit('open-day-elevation');
}

async function closeDayElevation() {
  emit('close-day-elevation');
  await nextTick();
  elevationInvoker?.focus({ preventScroll: true });
  elevationInvoker = undefined;
}

watch(() => props.editing, (editing) => {
  if (!editing) {
    objectInvoker = undefined;
  }
});

const viewOptions = computed(() => [{ value: 'map', label: t('map') }, { value: 'scheme', label: t('scheme') }]);

function startTrackSplit(id: string) {
  view.value = 'map';
  emit('split-track', id);
}

function startTrackMerge(id: string) {
  trackMergeOrigin = { pointId: id, dayId: props.dayId, routeId: props.schemeRouteId };
  emit('open-track-merge', id);
}

watch(() => Boolean(props.pointReorder), async (open) => {
  view.value = 'scheme';
  mapToolsOpen.value = false;
  await nextTick();
  if (open) {
    reorderHeading.value?.focus({ preventScroll: true });
  }
  else {
    reorderButton.value?.$el.focus({ preventScroll: true });
  }
});

watch(() => props.reorderPreviewReady, async (ready) => {
  if (ready && props.pointReorder) {
    view.value = 'map';
    await nextTick();
    if (reorderMapStatus.value?.offsetWidth) {
      reorderMapStatus.value.focus({ preventScroll: true });
    }
  }
});

watch(reorderMapGuidance, (guidance, _, onCleanup) => {
  if (!guidance) {
    reorderMapGuidanceHeight.value = 0;
    return;
  }
  const measure = () => {
    reorderMapGuidanceHeight.value = guidance.getBoundingClientRect().height;
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(guidance);
  onCleanup(() => observer.disconnect());
}, { flush: 'post' });

watch(() => props.pointReorder?.issue, (issue) => {
  if (issue) {
    view.value = 'scheme';
  }
});

function cancelReorder() {
  if (!props.pointReorder?.saving) {
    emit('reorder-cancel');
  }
}

async function showReorderScheme() {
  view.value = 'scheme';
  await nextTick();
  reorderHeading.value?.focus({ preventScroll: true });
}

watch(
  [() => props.trackMerge, () => props.pendingObject],
  async ([merge, pending], [previous, wasPending]) => {
    const origin = trackMergeOrigin;
    if (!origin || merge || pending || (!previous && !wasPending)) {
      return;
    }
    trackMergeOrigin = undefined;
    await nextTick();
    const panel = schemePanel.value;
    if (!panel || origin.dayId !== props.dayId || origin.routeId !== props.schemeRouteId) {
      return;
    }
    if (previous && props.status === 'saved' && !props.draft.points.some(point => point.point_id === origin.pointId)) {
      panel.querySelector<HTMLElement>('li[data-selected="true"] > .route-scheme-row')?.focus({ preventScroll: true });
      return;
    }
    const key = CSS.escape('point:' + origin.pointId);
    const row = panel.querySelector(`[data-row-key="${key}"]`);
    row?.querySelector<HTMLElement>('.route-scheme-row')?.focus({ preventScroll: true });
    row?.querySelector<HTMLElement>('[data-merge-point-id]')?.focus({ preventScroll: true });
  },
  { flush: 'post' },
);

function startPointMove(id: string) {
  pointMoveOrigin = id;
  view.value = 'map';
  emit('move-point', id);
}

async function returnToMoveAction(id: string | undefined) {
  if (!id) {
    return;
  }
  view.value = 'scheme';
  await nextTick();
  schemePanel.value?.querySelector<HTMLElement>(`[data-move-point-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}

function cancelPositionPick() {
  if (!props.preparingEdit && (props.busy || props.preview || (props.mode !== 'move' && props.mode !== 'split'))) {
    return;
  }
  const origin = pointMoveOrigin;
  emit('mode-change', 'view');
  void returnToMoveAction(origin);
}

function cancelRoutePreview() {
  const origin = pointMoveOrigin;
  emit('cancel-preview');
  void returnToMoveAction(origin);
}

async function finishMeasurement() {
  emit('mode-change', 'view');
  mapToolsOpen.value = false;
  await nextTick();
  const launcher = mobileToolsButton.value?.$el as HTMLButtonElement | undefined;
  (launcher?.offsetWidth ? launcher : measureButton.value?.$el)?.focus({ preventScroll: true });
}

async function closeMapTools(restoreFocus = true) {
  if (!mapToolsOpen.value) {
    return;
  }
  mapToolsOpen.value = false;
  if (restoreFocus) {
    await nextTick();
    mobileToolsButton.value?.$el.focus({ preventScroll: true });
  }
}

function selectMapMode(mode: EditorMode) {
  emit('mode-change', mode);
  void closeMapTools();
}

function openPoiSearch() {
  void closeMapTools(false);
  emit('open-poi-search');
}

function locateFoundPlace(match: EditorPoiMatch) {
  view.value = 'map';
  emit('locate-poi', match);
}

async function closePlaceSearch(restoreFocus = true) {
  emit('close-poi-search');
  if (restoreFocus) {
    await nextTick();
    placeSearchControls.value?.focusLauncher();
  }
}

function dismissPlaceSearch(event: MouseEvent) {
  if (!placeSearch.value || !(event.target instanceof Element) || event.target.closest('.editor-place-search')) {
    return;
  }
  const mapClick = Boolean(event.target.closest('.editor-map-surface'));
  if (mapClick) {
    event.preventDefault();
    event.stopPropagation();
  }
  if (!placeSearch.value.pendingId) {
    void closePlaceSearch(mapClick);
  }
}

async function closePoiReplacement() {
  const invoker = replacementInvoker;
  replacementInvoker = undefined;
  emit('close-poi-replacement');
  if (invoker?.element?.isConnected) {
    view.value = invoker.view;
  }
  await nextTick();
  if (!props.activePoi && !props.editing) {
    const launcher = mobileToolsButton.value?.$el as HTMLButtonElement | undefined;
    const target = invoker?.element?.offsetWidth ? invoker.element : launcher?.offsetWidth ? launcher : undefined;
    if (target) {
      target.focus({ preventScroll: true });
    }
    else {
      placeSearchControls.value?.focusLauncher();
    }
  }
}

function openPoiReplacement(sourceId: string) {
  replacementInvoker = { view: view.value, element: props.editing ? objectInvoker : undefined };
  emit('open-poi-replacement', sourceId);
}

watch(() => props.poiDuplicateOnMap, async (showing) => {
  if (showing) {
    view.value = 'map';
    await nextTick();
    poiMapReturn.value?.$el.focus({ preventScroll: true });
  }
});

watch(() => props.poiReplacementOnMap, async (showing) => {
  if (showing) {
    view.value = 'map';
    mapToolsOpen.value = false;
    await nextTick();
    replacementMapReturn.value?.$el.focus({ preventScroll: true });
  }
});

function toggleMeasurement() {
  if (props.mode === 'measure') {
    void finishMeasurement();
  }
  else {
    emit('mode-change', 'measure');
    void closeMapTools(false);
  }
}

function escapeMapTool(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || !(event.target instanceof Element) || event.target.closest('dialog')) {
    return;
  }
  if (placeSearch.value) {
    event.preventDefault();
    if (!placeSearch.value.pendingId) {
      void closePlaceSearch();
    }
  }
  else if (props.poiDuplicateOnMap) {
    emit('return-to-poi-duplicates');
  }
  else if (props.poiReplacementOnMap) {
    event.preventDefault();
    emit('return-to-poi-replacement');
  }
  else if (props.pointReorder) {
    cancelReorder();
  }
  else if (mapToolsOpen.value) {
    void closeMapTools();
  }
  else if (props.mode === 'measure') {
    void finishMeasurement();
  }
  else {
    cancelPositionPick();
  }
}

const tools = [
  {
    mode: 'view',
    label: 'view',
    shortLabel: 'viewShort',
    icon: 'hand',
  },
  {
    mode: 'draw',
    label: 'draw',
    shortLabel: 'drawShort',
    icon: 'route',
  },
  {
    mode: 'poi',
    label: 'poi',
    shortLabel: 'poi',
    icon: 'addLocation',
  },
] as const;
const statusTones: Record<EditorStatus, 'success' | 'pending' | 'muted' | 'warning' | 'danger'> = {
  idle: 'muted',
  saving: 'pending',
  saved: 'success',
  offline: 'warning',
  conflict: 'warning',
  error: 'danger',
};
const help = computed(() => {
  if (props.modeHelp) {
    return props.modeHelp;
  }
  if (props.busy && props.status !== 'saving' && props.mode === 'draw') {
    return t('calculating');
  }
  if (props.mode === 'draw') {
    return t(props.draft.points.length ? 'drawNext' : 'drawStart');
  }
  if (props.mode === 'move') {
    return t('moveHint');
  }
  if (props.mode === 'split') {
    return t('splitHint');
  }
  if (props.mode === 'poi') {
    return t('poiHint');
  }
  if (props.geometryLocked) {
    return t('ferryGeometryLocked');
  }
  return '';
});

const transportOptions = computed(() => routableTransportModes.map(value => ({
  value,
  label: t(value),
  icon: transportIcons[value],
})));
const buildOptions = computed(() => [
  { value: 'automatic', label: t('automatic') },
  { value: 'straight', label: t('straight') },
]);
const blocked = computed(() => props.busy || props.readOnly || props.loading || props.canDiscardTrackAttributes);
const isBuild = computed(() => props.mode === 'draw');
const dayIndex = computed(() => props.otherDays?.findIndex(day => props.dayId ? day.id === props.dayId : day.label === props.dayLabel) ?? -1);
const dayHeaderLabel = computed(() => {
  const total = props.otherDays?.length ?? 0;
  return props.dayLabel && dayIndex.value >= 0 && total > 1
    ? t('dayWithTotal', { dayLabel: props.dayLabel, total })
    : props.dayLabel;
});
const poiReplacementDay = computed(() => props.poiReplacement?.days?.find(day => day.routeId === props.poiReplacement?.selectedRouteId)
  ?? props.poiReplacement?.days?.[0]);

const object = computed<EditorObject | null>(() => {
  const selection = props.selection;
  if (!selection) {
    return null;
  }
  if (selection.type === 'point') {
    const point = props.draft.points.find(item => item.point_id === selection.id);
    return point ? { type: 'point', point } : null;
  }
  const track = props.draft.tracks.find(item => item.track_id === selection.id);
  return track ? { type: 'track', track } : null;
});

function pointTitle(pointId: string) {
  const index = props.draft.points.findIndex(point => point.point_id === pointId);
  return index === -1 ? '' : props.draft.points[index]?.name || t('point', { number: index + 1 });
}

const objectSubtitle = computed(() => {
  if (object.value?.type === 'track') {
    return t('trackBetween', {
      from: pointTitle(object.value.track.start_point_id),
      to: pointTitle(object.value.track.end_point_id),
    });
  }
  return undefined;
});

function openComparison() {
  comparison.value = true;
  if (props.conflict?.status !== 'ready') {
    emit('load-server');
  }
}

function closeComparison() {
  comparison.value = false;
  if (props.conflict?.status === 'loading') {
    emit('cancel-server');
  }
  emit('keep-local');
}

watch(() => props.mode, (mode) => {
  if (mode === 'move' || mode === 'split' || mode === 'poi' || mode === 'draw' || mode === 'measure') {
    view.value = 'map';
  }
  if (mode !== 'move') {
    pointMoveOrigin = undefined;
  }
});

watch(view, (value) => {
  if (value === 'scheme') {
    mapToolsOpen.value = false;
    if (placeSearch.value && !placeSearch.value.pendingId) {
      void closePlaceSearch(false);
    }
    if (hiddenScheme && hiddenScheme.dayId === props.dayId && hiddenScheme.selection === props.selection
      && !restoringDay.value && dayScrollPositions.has(hiddenScheme.dayId)) {
      restoringDay.value = hiddenScheme.dayId;
    }
    if (props.mode === 'measure') {
      emit('mode-change', 'view');
    }
  }
  else {
    rememberSchemeScroll(props.dayId, props.schemeRouteId);
    hiddenScheme = props.dayId ? { dayId: props.dayId, selection: props.selection } : undefined;
  }
});

watch([() => props.dayId, () => props.schemeRouteId], ([dayId, routeId], [previousDay, previousRoute]) => {
  if (dayId !== previousDay) {
    rememberSchemeScroll(previousDay, previousRoute);
    trackMergeOrigin = undefined;
    restoringDay.value = dayId;
    mapToolsOpen.value = false;
    hiddenScheme = undefined;
  }
  else if (dayId && routeId) {
    const saved = dayScrollPositions.get(dayId);
    if (saved && saved.routeId !== routeId) {
      restoringDay.value = dayId;
    }
  }
});

watch(() => props.readOnly && !props.viewingLocal, (restricted) => {
  if (restricted) {
    comparison.value = false;
  }
});
watch(() => props.routeFilePreview, (shown) => {
  if (shown) {
    view.value = 'map';
    mapToolsOpen.value = false;
  }
});
</script>

<template>
  <main
    class="workspace-frame route-editor"
    :data-file-route-preview="routeFilePreview || undefined"
    :data-poi-replacement-map="poiReplacementOnMap || undefined"
    :data-reordering="Boolean(pointReorder) || undefined"
    data-scroll-region="route-editor"
    :data-view="view"
    @click.capture="dismissPlaceSearch"
    @keydown.esc="escapeMapTool"
  >
    <span class="tk-sr-only" role="status">{{ loading ? t('loading') : loadingScheme && schemeVisible && !preparingEdit ? t('loadingScheme') : '' }}</span>
    <span class="tk-sr-only" role="status">
      {{ mode === 'move' ? t('moveWithKeyboard') : mode === 'measure' ? t('measureKeyboard') : '' }}
    </span>
    <header class="editor-header" :inert="poiDuplicateOnMap || poiReplacementOnMap">
      <div class="editor-page-title">
        <UiBackLink
          v-if="backTo"
          :aria-label="backLabel ?? t('back')"
          class="tk-button tk-icon-button editor-back"
          :to="backTo"
        >
          <span aria-hidden="true">←</span>
        </UiBackLink>
        <div class="editor-title-copy">
          <p v-if="!poiReplacementOnMap && (dayHeaderLabel || titlePending)">
            <UiSkeleton v-if="titlePending" class="editor-day-skeleton" />
            <template v-else>{{ dayHeaderLabel }}</template>
          </p>
          <h1>
            <template v-if="titlePending">
              <span class="tk-sr-only">{{ title }}</span>
              <UiSkeleton class="editor-title-skeleton" />
            </template>
            <template v-else>{{ title }}</template>
          </h1>
        </div>
      </div>
      <div v-if="!poiReplacementOnMap" class="editor-mobile-switch" :inert="routeFilePreview">
        <UiSegmented v-model="view" :label="t('mapScheme')" :options="viewOptions" />
      </div>
      <div v-if="!poiReplacementOnMap" class="editor-status-group">
        <UiSkeleton v-if="loading" class="editor-status-skeleton" />
        <UiStatus v-else-if="preparingEdit" tone="pending">{{ t('preparingEdit') }}</UiStatus>
        <UiStatus v-else-if="pointReorder?.dirty && !pointReorder.saving" tone="warning">Не сохранено</UiStatus>
        <UiStatus v-else-if="!$slots.unavailable" :tone="viewingLocal ? 'warning' : statusTones[status]">{{ t(viewingLocal ? 'local' : status) }}</UiStatus>
        <button
          v-if="viewingLocal"
          class="tk-button tk-button-text editor-status-action"
          type="button"
          @click="emit('use-server')"
        >{{ t('useServer') }}</button>
        <button
          v-else-if="status === 'conflict'"
          class="tk-button tk-button-text editor-status-action"
          type="button"
          @click="openComparison"
        >{{ t('compare') }}</button>
        <button
          v-else-if="(status === 'offline' || status === 'error') && !readOnly"
          class="tk-button tk-button-text editor-status-action"
          :disabled="mode === 'measure'"
          type="button"
          @click="emit('retry')"
        >{{ t('retry') }}</button>
        <button
          v-else-if="hasLocalVersion"
          class="tk-button tk-button-text editor-status-action"
          type="button"
          @click="emit('keep-local')"
        >{{ t('keepLocal') }}</button>
        <button
          v-if="canDiscardTrackAttributes"
          class="tk-button tk-button-text editor-status-action"
          type="button"
          @click="emit('discard-track-attributes')"
        >{{ t('discardTrackAttributes') }}</button>
        <button
          :aria-label="t('clearRoute')"
          class="tk-button tk-button-text tk-icon-button editor-clear"
          :disabled="blocked || !canClear || mode === 'measure' || Boolean(pointReorder)"
          :title="t('clearRoute')"
          type="button"
          @click="emit('clear-route')"
        ><UiIcon name="trash" /></button>
      </div>
    </header>

    <EditorIssue v-if="issue && !pendingPoi && !editing" :issue="issue" :sign-in-required="signInRequired" />
    <slot name="route-files" />

    <section
      v-if="poiReplacementResult && !poiReplacement && !poiReplacementSourceId"
      aria-label="Результат замены POI"
      class="editor-poi-replacement-result"
    >
      <p role="status">{{ poiReplacementResult.message }}</p>
      <div class="editor-poi-replacement-result-actions">
        <UiButton
          v-if="poiReplacementResult.canUndo"
          :disabled="poiReplacementResult.busy"
          :loading="poiReplacementResult.busy"
          variant="secondary"
          @click="emit('undo-poi-replacement')"
        >Отменить замену</UiButton>
        <UiButton
          aria-label="Закрыть результат замены"
          :disabled="poiReplacementResult.busy"
          icon-only
          variant="ghost"
          @click="emit('dismiss-poi-replacement-result')"
        ><UiIcon name="close" /></UiButton>
      </div>
      <EditorIssue v-if="poiReplacementResult.issue" compact :issue="poiReplacementResult.issue" />
    </section>

    <div class="editor-workspace">
      <section
        :aria-busy="loading"
        :aria-label="t('map')"
        class="editor-map"
        :data-mode="mode"
        :style="reorderMapGuidanceHeight ? { '--editor-reorder-guidance-height': `${reorderMapGuidanceHeight}px` } : undefined"
      >
        <div class="editor-map-surface"><slot :map-visible="view === 'map'" name="map" /></div>
        <EditorPlaceSearch
          v-if="!poiReplacementSourceId && (canSearchPoi || placeSearch)"
          ref="placeSearchControls"
          :model="placeSearch"
          @attach="emit('attach-poi', $event)"
          @change="emit('change-poi-search', $event)"
          @close="closePlaceSearch()"
          @locate="locateFoundPlace"
          @open="openPoiSearch"
          @retry="emit('retry-poi-search')"
          @submit="emit('submit-poi-search')"
        />
        <span v-if="mode === 'split' || mode === 'move' || mode === 'measure'" aria-hidden="true" class="editor-position-reticle" />
        <div v-if="!poiDuplicateOnMap && !poiReplacementOnMap && !pointReorder && !loading && (help || measurement || (isBuild && !readOnly))" class="editor-map-guidance">
          <section v-if="measurement" :aria-label="t('measure')" class="editor-measurement">
            <p class="editor-measurement-title">{{ t('measure') }}</p>
            <p class="editor-measurement-hint">{{ t('measureHint') }}</p>
            <dl aria-live="polite" class="editor-measurement-distances">
              <div>
                <dt>{{ t('measureLast') }}</dt>
                <dd>{{ measurement.last === null ? '—' : distanceLabel(measurement.last) }}</dd>
              </div>
              <div>
                <dt>{{ t('measureTotal') }}</dt>
                <dd>{{ measurement.last === null ? '—' : distanceLabel(measurement.total) }}</dd>
              </div>
            </dl>
            <div class="editor-measurement-actions">
              <UiButton :disabled="!measurement.pointCount" variant="ghost" @click="emit('clear-measurement')">
                {{ t('measureClear') }}
              </UiButton>
              <UiButton @click="finishMeasurement">{{ t('measureDone') }}</UiButton>
            </div>
          </section>
          <div v-if="isBuild && !readOnly" :aria-label="t('segmentMode')" class="editor-build-options">
            <UiSelect
              :disabled="blocked"
              :label="t('transport')"
              :model-value="[transportMode]"
              :options="transportOptions"
              @update:model-value="$event[0] && emit('transport-change', $event[0] as EditorTransportMode)"
            />
            <UiSelect
              :disabled="blocked"
              :label="t('segmentMode')"
              :model-value="[buildMode]"
              :options="buildOptions"
              @update:model-value="$event[0] && emit('build-change', $event[0] as EditorBuildMode)"
            />
          </div>
          <div v-if="help" class="editor-map-hint">
            <div v-if="mode === 'split' || mode === 'move'" class="editor-position-help">
              <div>
                <p>{{ help }}</p>
                <p class="editor-position-keyboard-hint">{{ t(mode === 'move' ? 'moveWithKeyboard' : 'splitWithKeyboard') }}</p>
              </div>
              <UiButton :disabled="busy" @click="cancelPositionPick">{{ t('cancel') }}</UiButton>
            </div>
            <UiStatus v-else-if="busy && status !== 'saving' && isBuild" tone="pending">
              {{ help }}
            </UiStatus>
            <p v-else>
              {{ help }}
              <span v-if="isBuild && canSplitTrack && draft.tracks.some(track => track.status === 'ready')" class="editor-double-click-hint">
                {{ t('splitByDoubleClick') }}
              </span>
            </p>
          </div>
        </div>

        <div v-if="pointReorder" ref="reorderMapGuidance" class="editor-map-guidance">
          <div class="editor-map-hint editor-reorder-map">
            <p ref="reorderMapStatus" aria-live="polite" tabindex="-1">
              <template v-if="reorderPreviewReady">
                Предпросмотр
                <span class="editor-reorder-legend">
                  <span><span class="tk-sr-only">Сплошная линия. </span>Без изменений</span>
                  <span class="editor-reorder-legend-new"><span class="tk-sr-only">Пунктирная линия. </span>Новые</span>
                </span>
              </template>
              <template v-else-if="pointReorder.pending">Строим новые соединения…</template>
              <template v-else>Текущий маршрут. Рассчитай новые соединения в схеме.</template>
            </p>
            <div class="editor-reorder-map-actions">
              <UiButton variant="ghost" @click="showReorderScheme">К схеме</UiButton>
              <UiButton :disabled="pointReorder.saving" variant="ghost" @click="cancelReorder">Отмена</UiButton>
              <UiButton :disabled="!pointReorder.canSave" variant="primary" @click="emit('reorder-save')">Сохранить</UiButton>
            </div>
          </div>
        </div>

        <div v-if="poiDuplicateOnMap" class="editor-map-guidance">
          <UiButton
            ref="poiMapReturn"
            class="editor-poi-map-return"
            @click="emit('return-to-poi-duplicates')"
          >К сравнению POI</UiButton>
        </div>

        <div v-if="poiReplacementOnMap" class="editor-map-guidance">
          <section aria-label="Предпросмотр замены POI" class="editor-poi-replacement-map-card">
            <h2>{{ poiReplacementDay?.label ?? 'Метка поездки' }}</h2>
            <dl class="editor-poi-replacement-map-places">
              <div v-if="poiReplacement?.source">
                <dt>Исходное</dt>
                <dd :title="poiReplacement.source.name">{{ poiReplacement.source.name }}</dd>
              </div>
              <div v-if="poiReplacement?.target">
                <dt>Выбранное</dt>
                <dd :title="poiReplacement.target.name">{{ poiReplacement.target.name }}</dd>
              </div>
            </dl>
            <div
              v-if="poiReplacementDay?.hasTrackChanges"
              aria-label="Линии предпросмотра"
              class="editor-poi-replacement-legend"
              role="group"
            >
              <span class="editor-poi-replacement-key">Текущий трек</span>
              <span class="editor-poi-replacement-key editor-poi-replacement-key-new">Новый трек</span>
            </div>
          </section>
          <UiButton
            ref="replacementMapReturn"
            class="editor-poi-map-return"
            @click="emit('return-to-poi-replacement')"
          >К предпросмотру замены</UiButton>
        </div>

        <UiButton
          v-show="!pointReorder && !poiDuplicateOnMap && !poiReplacementOnMap"
          ref="mobileToolsButton"
          :aria-controls="mapToolsId"
          :aria-expanded="mapToolsOpen"
          :aria-label="t('tools')"
          class="editor-mobile-tools-button tk-map-controls-surface tk-icon-button"
          icon-only
          :title="t('tools')"
          @click="mapToolsOpen = !mapToolsOpen"
        ><UiIcon :name="mapToolsOpen ? 'close' : 'tools'" /></UiButton>
        <div
          v-show="!pointReorder && !poiDuplicateOnMap && !poiReplacementOnMap"
          :id="mapToolsId"
          :aria-label="t('tools')"
          class="editor-tools tk-map-controls tk-map-controls-surface"
          :data-open="mapToolsOpen"
          role="group"
        >
          <button
            v-for="tool in tools"
            :key="tool.mode"
            :aria-label="t(tool.label)"
            :aria-pressed="mode === tool.mode"
            class="tk-button tk-icon-button editor-tool editor-tool-mode"
            :class="{ 'editor-tool-active': mode === tool.mode }"
            :disabled="(tool.mode !== 'view' && blocked) || (tool.mode === 'draw' && geometryLocked)"
            :title="t(tool.label)"
            type="button"
            @click="selectMapMode(tool.mode)"
          >
            <UiIcon :name="tool.icon" />
            <span aria-hidden="true" class="editor-tool-label">{{ t(tool.shortLabel) }}</span>
          </button>
          <UiButton
            ref="measureButton"
            :aria-label="t('measure')"
            :aria-pressed="mode === 'measure'"
            class="tk-icon-button editor-tool"
            :class="{ 'editor-tool-active': mode === 'measure' }"
            :disabled="!canMeasure"
            icon-only
            :title="t('measure')"
            variant="ghost"
            @click="toggleMeasurement"
          ><UiIcon name="ruler" /></UiButton>
          <button
            :aria-label="t('fitRoute')"
            class="tk-button tk-icon-button editor-tool"
            :disabled="!canFitRoute"
            :title="t('fitRoute')"
            type="button"
            @click="emit('fit-route'); closeMapTools()"
          ><UiIcon name="fit" /></button>
          <span aria-hidden="true" class="editor-tools-rule" />
          <button
            :aria-label="t('undo')"
            class="tk-button tk-icon-button editor-tool"
            :disabled="blocked || !canUndo || mode === 'measure'"
            :title="t('undo')"
            type="button"
            @click="emit('undo'); closeMapTools()"
          ><UiIcon name="undo" /></button>
          <button
            :aria-label="t('redo')"
            class="tk-button tk-icon-button editor-tool"
            :disabled="blocked || !canRedo || mode === 'measure'"
            :title="t('redo')"
            type="button"
            @click="emit('redo'); closeMapTools()"
          ><UiIcon name="redo" /></button>
        </div>
      </section>

      <aside
        v-show="!poiReplacementOnMap && !routeFilePreview"
        ref="schemePanel"
        :aria-busy="waitingScheme"
        :aria-label="t('scheme')"
        class="editor-scheme"
        :inert="poiDuplicateOnMap || poiReplacementOnMap"
      >
        <header v-if="pointReorder" class="editor-scheme-heading">
          <h2 ref="reorderHeading" tabindex="-1">Изменить порядок</h2>
        </header>
        <div
          v-else
          class="editor-scheme-toolbar"
          :class="{ 'editor-scheme-toolbar-paired': canShowDayElevation && canReorderPoints }"
        >
          <header class="editor-scheme-heading editor-scheme-overview">
            <div class="editor-scheme-meta">
              <div class="editor-scheme-summary">
                <h2>{{ t('route') }}</h2>
                <p v-if="waitingScheme || !$slots.unavailable">
                  <UiSkeleton v-if="waitingScheme" class="editor-summary-skeleton" />
                  <template v-else>
                    <b>{{ distanceLabel(routeDistance(draft.tracks)) }}</b>
                    <template v-if="draft.trip_type"> · {{ t(draft.trip_type) }}</template>
                  </template>
                </p>
              </div>
              <UiButton
                v-if="canShowDayElevation"
                class="editor-day-elevation-trigger"
                :disabled="loading || busy"
                variant="ghost"
                @click="showDayElevation"
              >{{ t('elevationProfile') }}</UiButton>
            </div>
            <nav v-if="otherDays && otherDays.length > 1 && dayIndex >= 0" :aria-label="t('dayNavigation')">
              <NuxtLink
                v-if="!loading && otherDays[dayIndex - 1]"
                :aria-label="`${t('previousDay')} · ${otherDays[dayIndex - 1]!.label}`"
                class="tk-button tk-icon-button"
                :to="otherDays[dayIndex - 1]!.to"
              >‹</NuxtLink>
              <button
                v-else
                :aria-label="t('previousDay')"
                class="tk-button tk-icon-button"
                disabled
                type="button"
              >‹</button>
              <NuxtLink
                v-if="!loading && otherDays[dayIndex + 1]"
                :aria-label="`${t('openDay')} · ${otherDays[dayIndex + 1]!.label}`"
                class="tk-button tk-icon-button"
                :to="otherDays[dayIndex + 1]!.to"
              >›</NuxtLink>
              <button
                v-else
                :aria-label="t('openDay')"
                class="tk-button tk-icon-button"
                disabled
                type="button"
              >›</button>
            </nav>
          </header>
          <div v-if="canReorderPoints" class="editor-reorder-launcher">
            <UiButton
              ref="reorderButton"
              :disabled="blocked || preparingEdit"
              variant="ghost"
              @click="emit('open-point-reorder')"
            >Изменить порядок</UiButton>
          </div>
        </div>
        <EditorPointReorder
          v-if="pointReorder"
          :model="pointReorder"
          @cancel="cancelReorder"
          @connection="(id, patch) => emit('reorder-connection', id, patch)"
          @move="(id, index) => emit('reorder-move', id, index)"
          @preview="emit('reorder-preview')"
          @retry-media="emit('reorder-retry-media')"
          @save="emit('reorder-save')"
          @transfer="(id, target) => emit('reorder-transfer', id, target)"
        />
        <UiScrollArea
          v-show="!pointReorder"
          ref="schemeArea"
          class="editor-scheme-body"
          :data-scroll-local="dayId && dayScrollPositions.has(dayId) ? 'true' : undefined"
          :data-scroll-pending="waitingScheme"
          data-scroll-region="route-scheme"
        >
          <div v-if="waitingScheme" aria-hidden="true" class="editor-scheme-skeleton">
            <div v-for="row in 12" :key="row" class="editor-scheme-skeleton-row">
              <UiSkeleton class="editor-scheme-skeleton-icon" />
              <div class="editor-scheme-skeleton-copy">
                <UiSkeleton />
                <UiSkeleton />
              </div>
            </div>
          </div>
          <EditorTimeline
            v-else-if="!$slots.unavailable && draft.points.length"
            ref="timeline"
            :can-connect-gap="canConnectGap && !blocked && !preparingEdit && mode !== 'measure'"
            :can-merge="canMergeTrack && !blocked && !preparingEdit && mode !== 'measure'"
            :can-move="canMovePoint && !blocked && !preparingEdit"
            :can-split="canSplitTrack && !blocked && !preparingEdit && mode !== 'measure'"
            :draft="draft"
            interactive
            :read-only="readOnly || preparingEdit || mode === 'measure'"
            :restoring-scroll="Boolean(restoringDay) && restoringDay === dayId"
            :selection="selection"
            :view="view"
            @connect-gap="(startPointId, endPointId) => emit('connect-gap', startPointId, endPointId)"
            @merge="startTrackMerge"
            @move="startPointMove"
            @select="selectFromTimeline"
            @split="startTrackSplit"
          />
          <div v-else-if="!$slots.unavailable && readOnly" class="editor-scheme-empty">
            <span aria-hidden="true" class="editor-scheme-empty-icon"><UiIcon name="routeCombined" /></span>
            <h3>{{ t('readonlyEmpty') }}</h3>
          </div>
          <UiEmptyState
            v-else-if="!$slots.unavailable"
            :description="t('emptyHelp')"
            heading="h3"
            illustration="route"
            size="compact"
            :title="t('empty')"
          >
            <button
              class="tk-button editor-open-map"
              type="button"
              @click="view = 'map'; emit('mode-change', 'draw')"
            >{{ t('openMap') }}</button>
          </UiEmptyState>
        </UiScrollArea>
      </aside>
      <section v-if="!loading && $slots.unavailable" class="editor-unavailable">
        <slot name="unavailable" />
      </section>
    </div>

    <EditorConflict
      v-if="comparison"
      :conflict="conflict"
      :draft="draft"
      @close="closeComparison"
      @reload="emit('load-server')"
      @server="comparison = false; emit('use-server')"
    />
    <EditorRoutePreview
      v-else-if="preview"
      :disabled="blocked"
      :preview="preview"
      @accept="emit('accept-preview')"
      @choose="emit('choose-alternative', $event)"
      @close="cancelRoutePreview"
    />
    <EditorPoiForm
      v-else-if="pendingPoi"
      :busy="busy"
      :data="pendingPoi"
      :disabled="blocked"
      :duplicates="poiDuplicates"
      :issue="issue"
      :on-map="poiDuplicateOnMap"
      :sign-in-required="signInRequired"
      @accept="emit('accept-poi-duplicate', $event)"
      @close="emit('cancel-poi')"
      @distinct="emit('create-distinct-poi', $event)"
      @edit="emit('edit-poi-fields')"
      @locate="emit('locate-poi-duplicate', $event)"
      @save="emit('create-poi', $event)"
    />
    <EditorPoiSearch
      v-else-if="poiSearch && poiReplacementSourceId"
      :model="poiSearch"
      :replacement-source-id="poiReplacementSourceId"
      @change="emit('change-poi-search', $event)"
      @close="closePoiReplacement"
      @retry="emit('retry-poi-search')"
      @select="emit('select-poi-replacement', $event)"
      @submit="emit('submit-poi-search')"
    />
    <EditorPoiReplacement
      v-else-if="poiReplacement"
      :model="poiReplacement"
      :on-map="poiReplacementOnMap"
      @change-target="emit('change-poi-replacement-target')"
      @close="closePoiReplacement"
      @confirm="emit('confirm-poi-replacement')"
      @retry="emit('retry-poi-replacement')"
      @select-day="emit('select-poi-replacement-day', $event)"
      @show-map="emit('show-poi-replacement-map')"
    />
    <EditorPoiDetails
      v-else-if="activePoi"
      :can-replace="canReplaceActivePoi && !blocked"
      :poi="activePoi"
      :rating-trip-id="poiRatingTripId"
      :refresh-rating-context="refreshPoiRatingContext"
      @close="emit('close-poi')"
      @rating-unavailable="emit('poi-rating-unavailable', $event)"
      @replace="openPoiReplacement"
    />
    <EditorObjectLoading v-else-if="pendingObject" :kind="pendingObject" @close="closeObjectForm" />
    <EditorTrackMerge
      v-else-if="trackMerge"
      :busy="busy"
      :can-retry="canRetryTrackMerge"
      :data="trackMerge"
      :issue="issue"
      :sign-in-required="signInRequired"
      @close="emit('close-track-merge')"
      @retry="emit('retry')"
      @submit="emit('submit-track-merge', $event)"
    />
    <EditorDayElevation
      v-else-if="dayElevation"
      :calculation="dayElevationCalculation"
      :day-label="dayLabel"
      :state="dayElevation"
      @calculate="emit('calculate-day-elevation')"
      @close="closeDayElevation"
      @reload-route="emit('reload-day-elevation-route')"
      @retry="emit('open-day-elevation')"
      @retry-calculation="emit('retry-day-elevation')"
    />
    <EditorObjectForm
      v-else-if="editing && object"
      :key="selection?.id"
      :can-add-photo="canAddPhoto"
      :can-edit="!readOnly"
      :can-edit-track-attributes="canEditTrackAttributes"
      :can-propose-poi="canProposePointPoi"
      :can-remove="!geometryLocked && draft.points.length > 1"
      :can-remove-track="canRemoveTrack"
      :can-replace-poi="canReplacePointPoi"
      :can-retry-photo="canRetryPhoto"
      :day-date="dayDate"
      :disabled="blocked || pointPoiState === 'checking' || pointPoiState === 'opening'"
      :geometry-locked="geometryLocked"
      :issue="issue"
      :meeting-point="firstDay && object.type === 'point' && object.point.point_id === draft.points[0]?.point_id"
      :object="object"
      :photo-source="photoSource"
      :point-poi-state="pointPoiState"
      :sign-in-required="signInRequired"
      :subtitle="objectSubtitle"
      @close="closeObjectForm"
      @open-poi="emit('open-point-poi')"
      @point="emit('update-point', $event)"
      @propose-poi="emit('propose-point-poi', $event)"
      @remove="emit('remove-point', $event)"
      @replace-poi="openPoiReplacement"
      @request-track-removal="emit('remove-track', $event)"
      @retry-photo="emit('retry-photo')"
      @retry-poi="emit('retry-point-poi')"
      @track="emit('update-track', $event)"
      @upload="emit('add-photo', $event)"
    />
  </main>
</template>

<style src="./editor.css"></style>

<style scoped>
.editor-poi-replacement-result {
  display: flex;
  flex: none;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--tk-space-2);
  margin-block-end: var(--tk-space-3);
  padding: var(--tk-space-2) var(--tk-space-3);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
}

.editor-poi-replacement-result p {
  flex: 1 1 12rem;
  margin: 0;
  overflow-wrap: anywhere;
}

.editor-poi-replacement-result-actions {
  display: flex;
  align-items: center;
  gap: var(--tk-space-1);
}

.editor-poi-replacement-result :deep(.editor-form-issue) {
  inline-size: 100%;
}

.route-editor[data-poi-replacement-map] .editor-workspace {
  grid-template-columns: minmax(0, 1fr);
}

.editor-poi-replacement-map-card {
  display: grid;
  min-inline-size: 0;
  max-inline-size: 100%;
  gap: var(--tk-space-1);
  padding: var(--tk-space-2) var(--tk-space-3);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
  font-size: var(--tk-text-sm);
}

.editor-poi-replacement-map-card h2 {
  margin: 0;
  font-size: var(--tk-text-base);
  overflow-wrap: anywhere;
}

.editor-poi-replacement-map-places {
  display: grid;
  min-inline-size: 0;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--tk-space-2);
  margin: 0;
}

.editor-poi-replacement-map-places div {
  min-inline-size: 0;
}

.editor-poi-replacement-map-places dt {
  color: var(--tk-muted);
  font-size: var(--tk-text-xs);
}

.editor-poi-replacement-map-places dd {
  margin: 0;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.editor-poi-replacement-legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--tk-space-1) var(--tk-space-3);
}

.editor-poi-replacement-key {
  display: inline-flex;
  align-items: center;
  gap: var(--tk-space-2);
}

.editor-poi-replacement-key::before {
  content: "";
  inline-size: 1.5rem;
  border-block-start: 3px solid currentColor;
}

.editor-poi-replacement-key-new::before {
  border-block-start-style: dashed;
}
</style>
