<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiSelect,
  UiStatus,
} from '@fsd/shared/ui/kit';
import '@fsd/shared/ui/kit/kit.css';
import RouteMapState from './RouteMapState.vue';
import type { OpenFreeMapBasemap } from './open-free-map';
import type { TerrainPilotState } from './terrain-pilot';
import type {
  MapBounds,
  MapCoordinate,
  MapFlightPhase,
  MapFocus,
  MapHint,
  MapMode,
  MapPlace,
  MapPoi,
  MapPoint,
  MapPosition,
  MapRendererAdapter,
  MapScene,
  MapSelection,
  MapTrack,
  MapTrackHighlight,
  MapTripFlight,
  MapViewport,
} from './types';

const props = withDefaults(defineProps<{
  points?: readonly MapPoint[];
  tracks?: readonly MapTrack[];
  pois?: readonly MapPoi[];
  place?: MapPlace | null;
  selection?: MapSelection | null;
  focus?: MapFocus | null;
  hint?: MapHint | null;
  measurement?: readonly MapCoordinate[];
  mode?: MapMode;
  center?: MapPosition;
  styleUrl?: string;
  localBasemap?: boolean;
  clusterPoints?: boolean;
  tripMarkers?: boolean;
  kitZoom?: boolean;
  compass?: boolean;
  mobileInlineControls?: boolean;
  basemapChooser?: boolean;
  terrainPilot?: boolean;
  loadingView?: 'label' | 'mosaic' | 'surface';
  unavailableText?: string;
  routeKey?: string;
  tripFlight?: MapTripFlight | null;
  bounds?: MapBounds;
  selectedTrack?: MapTrackHighlight | null;
  layeredPoints?: boolean;
  reportViewport?: boolean;
  keepCamera?: boolean;
  trackDoubleClick?: boolean;
}>(), {
  points: () => [],
  tracks: () => [],
  pois: () => [],
  place: null,
  selection: null,
  focus: null,
  hint: null,
  measurement: undefined,
  mode: 'view',
  center: undefined,
  styleUrl: undefined,
  loadingView: 'label',
  unavailableText: 'Карта недоступна в этом браузере. Открой схему маршрута.',
  routeKey: undefined,
  tripFlight: null,
  bounds: undefined,
  selectedTrack: null,
});

const emit = defineEmits<{
  coordinate: [position: MapPosition];
  select: [selection: MapSelection, position: MapPosition];
  trackDoubleClick: [id: string, position: MapPosition];
  pointDragEnd: [id: string, position: MapPosition];
  ready: [];
  viewport: [viewport: MapViewport, routeKey: string | undefined];
}>();
const slots = defineSlots<{ tools?(props: { fitRoute: () => void; ready: boolean }): unknown }>();

const container = ref<HTMLElement>();
const loading = ref(true);
const unavailable = ref(false);
const canZoomIn = ref(false);
const canZoomOut = ref(false);
const bearing = ref(0);
const attributionHeight = ref(0);
const basemap = ref<OpenFreeMapBasemap>('liberty');
const basemapAvailable = ref(false);
const basemapPending = ref(false);
const basemapFailed = ref(false);
const terrainState = ref<TerrainPilotState>('outside');
const terrainEnabled = computed(() => terrainState.value === 'active' || terrainState.value === 'loading');
const showBasemap = computed(() => props.basemapChooser && basemapAvailable.value && props.mode === 'view');
const showTerrain = computed(() => props.terrainPilot && !loading.value && !unavailable.value && props.mode === 'view');
const basemapOptions = [
  { value: 'liberty', label: 'Liberty', icon: 'layers' },
  { value: 'positron', label: 'Positron', icon: 'layers' },
] as const;
const toolsHost = shallowRef<HTMLElement>();
const flightPhase = ref<MapFlightPhase>();
const { app: { baseURL } } = useRuntimeConfig();
const { t } = useI18n();
let renderer: MapRendererAdapter | undefined;
let resize: ResizeObserver | undefined;
let disposed = false;
let fitted = false;
let pendingFocus: MapFocus | null | undefined;
let lastFocus: MapFocus | null | undefined;
let lastRouteKey: string | undefined;
let flightId: string | undefined;
let publicationId: string | undefined;
const emptyScene: MapScene = {
  points: [],
  tracks: [],
  pois: [],
  mode: 'view',
};

function updateZoomAvailability(zoomIn: boolean, zoomOut: boolean): void {
  canZoomIn.value = zoomIn;
  canZoomOut.value = zoomOut;
}

async function chooseBasemap(values: readonly string[]): Promise<void> {
  const [next] = values;
  if ((next !== 'liberty' && next !== 'positron') || !renderer || basemapPending.value || next === basemap.value) {
    return;
  }

  basemapFailed.value = false;
  basemapPending.value = true;
  const applied = await renderer.switchBasemap(next);
  if (disposed) {
    return;
  }
  if (applied) {
    basemap.value = next;
  }
  basemapFailed.value = !applied;
  basemapPending.value = false;
}

function fitRoute(): void {
  if (renderer?.fitRoute()) {
    pendingFocus = null;
    fitted = true;
  }
}

function resolveTrack(position: MapPosition, tracks: readonly MapTrack[]): string | undefined {
  return renderer?.resolveTrack(position, tracks);
}

defineExpose({
  focusCanvas: () => renderer?.focusCanvas(),
  getViewport: () => renderer?.getViewport(),
  fitRoute,
  resolveTrack,
  ready: computed(() => !loading.value && !unavailable.value),
});

function updateCamera(): void {
  if (!renderer || !container.value?.clientWidth || !container.value.clientHeight) {
    return;
  }
  if (pendingFocus) {
    if (renderer.focus(pendingFocus)) {
      pendingFocus = null;
      fitted = true;
    }
  }
  else if (!fitted) {
    fitRoute();
  }
}

function syncScene(): void {
  if (!renderer || disposed) {
    return;
  }
  const flight = props.tripFlight;
  const changedRoute = lastRouteKey !== props.routeKey;
  lastRouteKey = props.routeKey;
  if (props.focus !== lastFocus) {
    pendingFocus = props.focus;
  }
  lastFocus = props.focus;
  const scene = {
    routeKey: props.routeKey,
    points: props.points,
    tracks: props.tracks,
    pois: props.pois,
    place: props.place,
    mode: props.mode,
    selection: props.selection,
    hint: props.hint,
    measurement: props.measurement,
    tripMarkers: !flight && props.tripMarkers,
    clusterPoints: !flight && props.clusterPoints,
    bounds: props.bounds,
    selectedTrack: props.selectedTrack,
    layeredPoints: props.layeredPoints,
    trackDoubleClick: props.trackDoubleClick && Boolean(container.value?.clientWidth && container.value.clientHeight),
  };
  if (flight) {
    const wasArrived = flightId === flight.id && publicationId === flight.publicationId && flightPhase.value === 'arrived';
    flightId = flight.id;
    publicationId = flight.publicationId;
    flightPhase.value = renderer.approachTrip(flight, scene);
    if (flightPhase.value !== 'arrived') {
      renderer.setScene(flight.marker
        ? {
            ...emptyScene,
            points: [flight.marker],
            tripMarkers: true,
            interactiveMarkers: false,
          }
        : emptyScene);
      return;
    }
    if (!wasArrived) {
      fitted = true;
    }
    else if (changedRoute && !props.keepCamera) {
      fitted = false;
    }
  }
  else if (flightId) {
    flightId = undefined;
    publicationId = undefined;
    flightPhase.value = undefined;
    pendingFocus = null;
    fitted = renderer.leaveTrip();
  }
  else if (changedRoute) {
    fitted = false;
  }
  renderer.setScene(scene);
  updateCamera();
}

watch(() => [
  props.points, props.tracks, props.pois, props.place, props.mode, props.selection, props.hint, props.measurement, props.focus,
  props.routeKey, props.tripFlight, props.clusterPoints, props.tripMarkers, props.bounds, props.selectedTrack, props.layeredPoints, props.keepCamera,
  props.trackDoubleClick,
], syncScene, { flush: 'post' });
watch([() => props.mobileInlineControls, loading], ([inline, pending], _, onCleanup) => {
  const attribution = inline && !pending ? container.value?.querySelector('.maplibregl-ctrl-attrib') : undefined;
  if (!attribution) {
    attributionHeight.value = 0;
    return;
  }
  const measure = () => {
    attributionHeight.value = attribution.getBoundingClientRect().height;
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(attribution);
  onCleanup(() => observer.disconnect());
}, { flush: 'post' });
watch(() => props.styleUrl, (value) => {
  if (renderer?.setStyle(value)) {
    basemapAvailable.value = false;
    basemap.value = 'liberty';
    basemapFailed.value = false;
  }
});
watch(() => props.mode, (value) => {
  if (value === 'split' || value === 'move' || value === 'measure') {
    renderer?.focusCanvas();
  }
}, { flush: 'post' });
watch(() => props.center, (value) => {
  if (value) {
    renderer?.center(value);
  }
});

onMounted(async () => {
  try {
    const { MapLibreRenderer } = await import('./maplibre-adapter');
    if (disposed || !container.value) {
      return;
    }
    renderer = new MapLibreRenderer(container.value, {
      coordinate: position => emit('coordinate', position),
      select: (selection, position) => emit('select', selection, position),
      trackDoubleClick: (id, position) => emit('trackDoubleClick', id, position),
      pointDragEnd: (id, position) => emit('pointDragEnd', id, position),
      flightEnd: () => queueMicrotask(syncScene),
      viewport: () => props.reportViewport && !loading.value && (!props.tripFlight || flightPhase.value === 'arrived')
        && fitted && lastRouteKey === props.routeKey,
      viewportChanged: viewport => emit('viewport', viewport, lastRouteKey),
      tools: slots.tools ? host => toolsHost.value = host : undefined,
      ready: () => {
        basemapAvailable.value = renderer?.canSwitchBasemap() ?? false;
        loading.value = false;
        emit('ready');
      },
      zoomAvailability: props.kitZoom ? updateZoomAvailability : undefined,
      bearingChanged: props.compass
        ? (value) => {
            bearing.value = value;
          }
        : undefined,
      terrainChanged: props.terrainPilot
        ? (state) => {
            terrainState.value = state;
          }
        : undefined,
    }, {
      baseURL,
      center: props.center,
      styleUrl: props.styleUrl,
      localBasemap: props.localBasemap,
      clusterLabels: props.clusterPoints
        ? {
            zoomGroup: count => t('catalog.zoomCluster', { count }),
            groupCount: count => t('catalog.clusterCount', { count }),
          }
        : undefined,
    });
    syncScene();
    if (props.mode === 'split' || props.mode === 'move' || props.mode === 'measure') {
      renderer.focusCanvas();
    }
    resize = new ResizeObserver(() => {
      if (!container.value?.clientWidth || !container.value.clientHeight) {
        renderer?.cancelPointDrag();
        if (props.trackDoubleClick) {
          syncScene();
        }
        return;
      }
      renderer?.resize();
      syncScene();
    });
    resize.observe(container.value);
  }
  catch {
    loading.value = false;
    unavailable.value = true;
  }
});

onBeforeUnmount(() => {
  disposed = true;
  resize?.disconnect();
  renderer?.destroy();
});
</script>

<template>
  <div
    class="route-map"
    :data-map-ready="!loading && !unavailable ? 'true' : undefined"
    :data-mode="mode"
    :data-trip-flight="flightPhase"
  >
    <div
      ref="container"
      :aria-busy="loading"
      class="route-map__canvas"
      :inert="flightPhase === 'flying' || (tripMarkers && loading)"
    />
    <div v-if="showBasemap || showTerrain" class="route-map__options">
      <div class="route-map__option-buttons">
        <UiButton
          v-if="showTerrain"
          :aria-busy="terrainState === 'loading' || undefined"
          :aria-label="t('mapControls.terrain')"
          :aria-pressed="terrainEnabled"
          :disabled="terrainState === 'outside'"
          :title="t(terrainState === 'outside' ? 'mapControls.terrainOutside' : 'mapControls.terrain')"
          :variant="terrainEnabled ? 'primary' : 'secondary'"
          @click="renderer?.toggleTerrain()"
        >3D</UiButton>
        <UiSelect
          v-if="showBasemap"
          class="route-map__basemap"
          :label="t('mapControls.basemap')"
          label-hidden
          :model-value="[basemap]"
          :options="basemapOptions"
          :pending="basemapPending"
          @update:model-value="chooseBasemap"
        />
      </div>
      <UiStatus v-if="showBasemap && basemapFailed" tone="danger">{{ t('mapControls.basemapUnavailable') }}</UiStatus>
      <UiStatus v-if="showTerrain && terrainState === 'failed'" tone="danger">{{ t('mapControls.terrainUnavailable') }}</UiStatus>
    </div>
    <div
      v-if="(kitZoom || compass) && !unavailable"
      class="route-map__controls"
      :data-inline-on-mobile="mobileInlineControls || undefined"
      :inert="flightPhase === 'flying'"
      :style="attributionHeight ? { '--route-attribution-height': `${attributionHeight}px` } : undefined"
    >
      <div v-if="compass" class="route-map__orientation tk-map-controls tk-map-controls-surface">
        <button
          :aria-label="t('mapControls.resetNorth')"
          class="route-map__compass tk-button tk-icon-button"
          :disabled="loading"
          :title="t('mapControls.resetNorth')"
          type="button"
          @click="renderer?.resetNorth($event)"
        ><UiIcon name="northArrow" :style="{ rotate: `${45 - bearing}deg` }" /></button>
      </div>
      <div
        v-if="kitZoom"
        :aria-label="t('mapControls.zoom')"
        class="route-map__zoom tk-map-controls"
        role="group"
      >
        <span aria-hidden="true" class="route-map__zoom-surface tk-map-controls-surface" />
        <button
          :aria-label="t('mapControls.zoomIn')"
          class="tk-button tk-icon-button"
          :disabled="loading || !canZoomIn"
          :title="t('mapControls.zoomIn')"
          type="button"
          @click="renderer?.zoomBy(1, $event)"
        ><span class="route-map__zoom-glyph"><UiIcon name="plus" /></span></button>
        <button
          :aria-label="t('mapControls.zoomOut')"
          class="tk-button tk-icon-button"
          :disabled="loading || !canZoomOut"
          :title="t('mapControls.zoomOut')"
          type="button"
          @click="renderer?.zoomBy(-1, $event)"
        ><span class="route-map__zoom-glyph"><UiIcon name="minus" /></span></button>
      </div>
    </div>
    <RouteMapState
      :error="unavailable ? unavailableText : undefined"
      :loading="loading"
      :view="loadingView"
    />
    <Teleport v-if="toolsHost" :to="toolsHost">
      <slot :fit-route="fitRoute" name="tools" :ready="!loading && !unavailable && flightPhase !== 'flying'" />
    </Teleport>
  </div>
</template>

<style scoped>
.route-map {
  position: relative;
  height: 100%;
  min-height: 12rem;
  overflow: hidden;
  background: #e9ece0;
}

.route-map__canvas {
  position: absolute;
  inset: 0;
}

.route-map__options {
  position: absolute;
  z-index: 4;
  inset-block-start: var(--route-options-top, calc(var(--tk-space-4) + var(--tk-target) + var(--tk-space-2)));
  inset-inline-end: var(--tk-space-4);
  display: grid;
  gap: var(--tk-space-1);
}

.route-map__option-buttons {
  display: flex;
  justify-content: flex-end;
  align-items: start;
  gap: var(--tk-space-2);
}

.route-map__option-buttons > .tk-ui-button {
  inline-size: auto;
}

.route-map__basemap {
  inline-size: 9.5rem;
}

.route-map__controls {
  position: absolute;
  z-index: 3;
  inset-inline-end: 7px;
  inset-block-end: var(--route-control-bottom, 10px);
  display: grid;
  justify-items: center;
  gap: var(--tk-space-1);
}

.route-map__orientation {
  --tk-map-control-icon-size: 1.25rem;
  padding: 0;
}

.route-map__compass {
  block-size: var(--tk-target);
}

.route-map__zoom {
  --tk-map-control-icon-size: 1.1875rem;
  position: relative;
  flex-direction: column;
  gap: 0;
  padding: 0;
}

.route-map__zoom-surface {
  position: absolute;
  inset: .625rem .1875rem;
  pointer-events: none;
}

.route-map__zoom > .tk-icon-button {
  position: relative;
  align-items: flex-start;
}

.route-map__zoom > .tk-icon-button:first-of-type {
  align-items: flex-end;
}

.route-map__zoom-glyph {
  display: grid;
  place-items: center;
  inline-size: 1.75rem;
  block-size: 1.75rem;
  border-radius: 50%;
}

.route-map__zoom > .tk-icon-button:hover:not(:disabled) {
  background: transparent;
}

.route-map__zoom > .tk-icon-button:hover:not(:disabled) .route-map__zoom-glyph {
  background: var(--tk-raised);
}

.route-map__zoom > .tk-icon-button:focus-visible {
  outline: none;
}

.route-map__zoom > .tk-icon-button:focus-visible .route-map__zoom-glyph {
  outline: 2px solid var(--tk-focus);
}

@media (max-width: 767px) {
  .route-map__controls[data-inline-on-mobile] {
    inset-block-end: max(var(--route-control-bottom, 10px), calc(var(--route-attribution-height, 0px) + var(--tk-space-1)));
    display: flex;
    align-items: center;
  }

  .route-map__controls[data-inline-on-mobile] .route-map__zoom {
    flex-direction: row;
  }

  .route-map__controls[data-inline-on-mobile] .route-map__zoom-surface {
    inset: .1875rem .625rem;
  }

  .route-map__controls[data-inline-on-mobile] .route-map__zoom > .tk-icon-button {
    align-items: center;
  }
}

.route-map :deep(.maplibregl-ctrl-top-right) {
  top: 3.25rem;
}

.route-map :deep(.maplibregl-ctrl-group) {
  overflow: hidden;
  border: 1px solid #fffdf3;
  border-radius: 0.75rem;
  background: var(--route-control-background, #f7faf1);
  backdrop-filter: var(--route-control-backdrop, none);
  box-shadow: 0 2px 9px #29443a2a;
}

.route-map :deep(.maplibregl-ctrl-group button) {
  width: 2.75rem;
  height: 2.75rem;
}

.route-map :deep(.maplibregl-ctrl-bottom-left > .maplibregl-ctrl-scale),
.route-map :deep(.maplibregl-ctrl-attrib) {
  margin: 0;
  color: #2c433f;
  background: #fafcf4f0;
  font-size: 11px;
}

.route-map :deep(.maplibregl-ctrl-attrib a) {
  color: inherit;
}

.route-map :deep(.maplibregl-ctrl-bottom-right) {
  max-width: calc(100% - 106px);
}

.route-map :deep(.maplibregl-ctrl-attrib) {
  min-block-size: 20px;
  align-content: center;
  line-height: 14px;
}

.route-map :deep(.maplibregl-ctrl-scale) {
  position: relative;
  border: 0;
}

.route-map :deep(.maplibregl-ctrl-scale::after) {
  position: absolute;
  inset: auto 0 0;
  height: 3px;
  border: 1px solid currentColor;
  border-top: 0;
  content: '';
}

.route-map :deep(.route-map-marker) {
  box-sizing: border-box;
  min-width: 2.75rem;
  min-height: 2.75rem;
  padding: 0;
  border: 0;
  outline: 0;
  display: grid;
  justify-items: center;
  align-items: center;
  isolation: isolate;
  color: #fffdf7;
  background: transparent;
  font: 700 0.75rem/1 Inter, sans-serif;
  cursor: pointer;
}

.route-map[data-mode="measure"] :deep(.route-map-marker) {
  pointer-events: none;
}

.route-map :deep(.route-map-marker::before) {
  z-index: -1;
  position: absolute;
  inset: 0.55rem;
  content: '';
  border: 2px solid #fffdf6;
  border-radius: 50%;
  background: #9c4824;
  box-shadow: 0 1px 4px #26352d40;
}

.route-map :deep(.route-map-marker--movable) {
  cursor: grab;
}

.route-map :deep(.route-map-marker--dragging) {
  cursor: grabbing;
}

.route-map :deep(.route-map-marker--poi::before) {
  background: #075b62;
  border-radius: 52% 52% 52% 0;
  transform: rotate(-45deg);
}

.route-map :deep(.route-map-marker--poi::after) {
  width: 0.475rem;
  height: 0.475rem;
  border-radius: 50%;
  background: #fffff9;
  content: '';
}

.route-map :deep(.route-map-marker--selected::before),
.route-map :deep(.route-map-marker:hover::before),
.route-map :deep(.route-map-marker:focus-visible::before) {
  box-shadow: 0 0 0 3px #104f52, 0 2px 8px #26352d55;
}

.route-map :deep(.route-map-marker:focus-visible),
.route-map :deep(.maplibregl-canvas:focus-visible) {
  outline: 2px solid #075b62;
  outline-offset: -2px;
}

.route-map :deep(.route-map-marker--place) {
  z-index: 1;
  box-sizing: border-box;
  width: 1.5rem;
  height: 1.5rem;
  border: 3px solid var(--tk-surface, #fff);
  border-radius: 50%;
  background: var(--tk-accent, #075b62);
  box-shadow: 0 0 0 2px var(--tk-accent, #075b62);
}

.route-map :deep(.route-map-place-label) {
  position: absolute;
  inset-block-end: 100%;
  inset-inline-start: 50%;
  max-inline-size: min(14rem, 55vw);
  padding: var(--tk-space-1) var(--tk-space-2);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  color: var(--tk-ink);
  background: var(--tk-surface);
  transform: translate(-50%, -5px);
  font-size: var(--tk-text-sm);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.route-map :deep(.route-map-marker--trip) {
  width: 44px;
  height: 44px;
  z-index: 1;
}

.route-map :deep(.route-map-marker--trip::before) {
  inset: auto;
  top: 0;
  width: 21px;
  height: 21px;
  border-radius: 50% 50% 50% 0;
  border: 2px solid white;
  background: var(--tk-accent);
  transform: rotate(-45deg);
}

.route-map :deep(.route-map-marker--trip::after) {
  position: absolute;
  top: 7px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: white;
  content: '';
}

.route-map :deep(.trip-marker-label) {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(var(--label-x, -50%), var(--label-y, 7px));
  width: max-content;
  max-width: 10.5rem;
  padding: .25rem .5rem;
  border: 1px solid rgb(255 255 255 / 70%);
  border-radius: .5rem;
  background: color-mix(in srgb, var(--tk-surface) 64%, transparent);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
  color: var(--tk-ink);
  box-shadow: 0 1px 4px #203c372b;
  font: 650 .75rem/1.25 Inter, sans-serif;
  text-align: center;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.route-map :deep(.route-map-marker--trip:is([aria-pressed="true"], :focus-visible, :hover)) {
  z-index: 2;
}

.route-map :deep(.route-map-marker--trip[aria-pressed="true"] .trip-marker-label) {
  border-color: color-mix(in srgb, var(--tk-accent) 75%, transparent);
  background: color-mix(in srgb, var(--tk-selected) 70%, transparent);
  color: var(--tk-accent);
}

@media (max-width: 620px) {
  .route-map :deep(.maplibregl-ctrl-top-right) {
    top: 4rem;
  }
}
</style>
