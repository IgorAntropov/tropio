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
import { RouteMap } from '@fsd/shared/map';
import type {
  MapFocus,
  MapSelection,
} from '@fsd/shared/map';
import {
  canRetryRead,
  editorApi,
  identityApi,
  readFailureStatus,
} from '@fsd/shared/api';
import type {
  DraftDay,
  Poi,
  PoiCategories,
  Position,
  TravelDraft,
} from '@fsd/shared/api';
import {
  describeEditorError,
  editorProblemCode,
  useRouteEditor,
} from '@fsd/features/edit-route';
import type { EditSelection } from '@fsd/features/edit-route';
import { useCreatedTripDay } from '@fsd/features/trip-draft-dialog';
import {
  UiBackLink,
  UiDialog,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import '@fsd/shared/ui/kit/kit.css';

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
const markerFocus = shallowRef<MapFocus | null>(null);
const pois = shallowRef<Poi[]>([]);
const activePoi = shallowRef<Poi | null>(null);
const pendingPoi = shallowRef<{ position: Position; categories: PoiCategories['items'] } | null>(null);
const poiIssue = ref('');
const poiBusy = ref(false);
const ready = ref(false);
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
} = editor;
const routeAvailable = computed(() => ready.value && !loading.value);
const canClear = computed(() => routeAvailable.value && canEdit.value && !poiBusy.value && draft.value.points.length > 0);

const activeDay = computed(() => loaded.value?.days.find(item => item.day_id === props.dayId));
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
const mapMode = computed(() => mode.value === 'draw' ? 'build' as const : mode.value);
const mapSelection = computed(() => selection.value ? { kind: selection.value.type, id: selection.value.id } : null);
const mapPoints = computed(() => draft.value.points.map((point, index) => ({
  id: point.point_id,
  position: point.position,
  label: point.name || `Точка ${index + 1}`,
  number: index + 1,
})));
const mapTracks = computed(() => draft.value.tracks.map(track => ({
  id: track.track_id,
  coordinates: track.coordinates,
  transportMode: track.transport_mode,
  dashed: track.status !== 'ready' || track.build_mode === 'straight',
})));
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
  const data = await editorApi.getRoute(day.value.route_id, signal);
  signal.throwIfAborted();
  editor.resetDraft(data);
  ready.value = true;
  loading.value = false;
  void loadPois(signal);
}

function resetDay() {
  request.abort();
  request = new AbortController();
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

function focus(item: EditSelection, openDetails: boolean) {
  if (!routeAvailable.value) {
    return;
  }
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
  await editor.clearRoute();
}

function beginPositionEdit(type: 'point' | 'track', id: string) {
  if (!routeAvailable.value || busy.value || readOnly.value) {
    return;
  }
  selection.value = { type, id };
  editor.setMode(type === 'point' ? 'move' : 'split');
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
  if (!routeAvailable.value || busy.value || readOnly.value) {
    return;
  }
  const item = selection.value;
  if (mode.value === 'draw') {
    await editor.add(position);
  }
  else if (mode.value === 'move' && item?.type === 'point') {
    await editor.move(item.id, position);
  }
  else if (mode.value === 'split' && item?.type === 'track') {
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

async function pickMapItem(item: MapSelection) {
  if (!routeAvailable.value) {
    return;
  }
  closePoi();
  if (item.kind !== 'poi') {
    editor.select({ type: item.kind, id: item.id });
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
  if (!pendingPoi.value || poiBusy.value) {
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
  if (!changed.value && !busy.value) {
    return;
  }
  event.preventDefault();
  event.returnValue = '';
}

function confirmRouteChange() {
  return (!changed.value && !busy.value)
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
    :busy="busy || poiBusy"
    :can-clear="canClear"
    :can-fit-route="canFitRoute"
    :can-redo="canRedo"
    :can-undo="canUndo"
    :conflict="conflict"
    :day-id="dayId"
    :day-label="dayLabel"
    :draft="draft"
    :editing="editing"
    :has-local-version="Boolean(localVersion)"
    :issue="issue || poiIssue"
    :loading="loading"
    :mode="mode"
    :mode-help="help"
    :other-days="otherDays"
    :pending-poi="pendingPoi"
    :preview="preview"
    :read-only="!routeAvailable || readOnly"
    :selection="selection"
    :sign-in-required="signInRequired"
    :status="status"
    :title="loaded?.title ?? t('routeEditor.title')"
    :title-pending="loading && !loaded"
    :transport-mode="transportMode"
    :viewing-local="reviewingLocal"
    @accept-preview="editor.acceptPreview"
    @build-change="buildMode = $event"
    @cancel-poi="stopPoi"
    @cancel-preview="editor.cancelPreview"
    @cancel-server="editor.cancelServer"
    @choose-alternative="editor.chooseAlternative"
    @clear-route="requestClear"
    @close-editor="editor.closeEditor"
    @close-poi="closePoi"
    @create-poi="createPoi"
    @fit-route="map?.fitRoute()"
    @keep-local="editor.keepLocal"
    @load-server="editor.loadServer"
    @mode-change="editor.setMode"
    @move-point="beginPositionEdit('point', $event)"
    @redo="editor.redo"
    @remove-point="editor.dropPoint"
    @retry="editor.retry"
    @select="focus"
    @split-track="beginPositionEdit('track', $event)"
    @transport-change="transportMode = $event"
    @undo="editor.undo"
    @update-point="editor.updatePoint"
    @update-track="editor.changeTrack"
    @use-server="editor.useServer"
  >
    <template #map>
      <ClientOnly>
        <RouteMap
          ref="routeMap"
          :center="center"
          :focus="markerFocus"
          :hint="mapHint"
          kit-zoom
          loading-view="surface"
          :mode="mapMode"
          :points="mapPoints"
          :pois="systemError || signIn ? [] : mapPois"
          :route-key="routeAvailable ? day?.route_id || undefined : undefined"
          :selection="mapSelection"
          :style-url="config.public.routeMapStyle || undefined"
          :tracks="mapTracks"
          @coordinate="pickCoordinate"
          @select="pickMapItem"
        />
      </ClientOnly>
    </template>
    <template v-if="!loading && !ready && !systemError" #unavailable>
      <p v-if="loadIssue" role="alert">{{ loadIssue }}</p>
      <NuxtLink v-if="signIn" class="tk-button tk-button-primary" :to="{ path: '/login', query: { returnTo: route.fullPath } }">{{ t('identity.login.submit') }}</NuxtLink>
      <button
        v-else-if="day && !day.route_id"
        class="tk-button tk-button-primary"
        type="button"
        @click="startRoute"
      >Начать маршрут · {{ dayLabel }}</button>
      <button
        v-else-if="loadIssue"
        class="tk-button"
        type="button"
        @click="reload"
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
