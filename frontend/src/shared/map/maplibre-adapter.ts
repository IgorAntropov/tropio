import 'maplibre-gl/dist/maplibre-gl.css';
import {
  AttributionControl,
  LngLatBounds,
  Map,
  Marker,
  NavigationControl,
  ScaleControl,
} from 'maplibre-gl';
import type {
  ErrorEvent,
  FilterSpecification,
  GeoJSONSource,
  LineLayerSpecification,
  MapMouseEvent,
  MapSourceDataEvent,
  MapTouchEvent,
  StyleSpecification,
} from 'maplibre-gl';
import {
  type OpenFreeMapBasemap,
  openFreeMapBasemaps,
  openFreeMapResource,
  openFreeMapSource,
  openFreeMapStyleUrl,
  prepareOpenFreeMapBasemapLayers,
  prepareOpenFreeMapStyle,
} from './open-free-map';
import {
  type ClusterLabels,
  PointClusters,
} from './point-clusters';
import {
  type BoundedTrack,
  boundTrack,
  coordinateBounds,
  nearestPointOnTrack,
  nearestTrack,
  trackRuns,
  visibleRoutePoints,
} from './route-overview';
import { TripFlightCamera } from './trip-flight';
import {
  TerrainPilot,
  type TerrainPilotState,
} from './terrain-pilot';
import { TrackClickSequence } from './track-click-sequence';
import {
  geodesicTrack,
  midpointOnTrack,
} from './geodesic-track';
import { PointDragGesture } from './point-drag-gesture';
import { pointDragCoordinates } from './point-drag-preview';
import {
  frameMapBounds,
  normalizeMapBounds,
} from './viewport';
import {
  continuousTrack,
  nearestWorld,
} from './world-coordinates';
import {
  pilotBasemap,
  tomskCenter,
  tomskZoom,
} from './basemap';
import type {
  MapBounds,
  MapCoordinate,
  MapFlightPhase,
  MapFocus,
  MapPoint,
  MapPosition,
  MapRendererAdapter,
  MapScene,
  MapSelection,
  MapTrack,
  MapTripFlight,
  MapViewport,
} from './types';

type MapEvents = {
  coordinate(position: MapPosition): void;
  select(selection: MapSelection, position: MapPosition): void;
  trackDoubleClick(id: string, position: MapPosition): void;
  pointDragEnd(id: string, position: MapPosition): void;
  ready(): void;
  flightEnd(): void;
  viewport?(): boolean;
  viewportChanged?(viewport: MapViewport): void;
  tools?(host: HTMLElement): void;
  zoomAvailability?(canZoomIn: boolean, canZoomOut: boolean): void;
  bearingChanged?(bearing: number): void;
  terrainChanged?(state: TerrainPilotState): void;
};

type MarkerRecord = { marker: Marker; button: HTMLButtonElement; label?: HTMLElement; feature: MapPoint; selection: MapSelection };
type RouteLayers = { source: GeoJSONSource; layers: readonly string[] };
type RouteFeature = Extract<Parameters<GeoJSONSource['setData']>[0], { type: 'FeatureCollection' }>['features'][number];
type DragTarget = { point: MapPoint; marker?: Marker; offset: { x: number; y: number } };
type DragPreview = { point: MapPoint; marker: Marker; temporary: boolean; tracks: MapTrack[]; position: MapPosition };

const layerPrefix = 'tropio-editor-';
const linesSource = layerPrefix + 'tracks';
const highlightSource = layerPrefix + 'highlight';
const hintsSource = layerPrefix + 'hint';
const measurementSource = layerPrefix + 'measurement';
const measurementLayers = [layerPrefix + 'measurement-casing', layerPrefix + 'measurement-line', layerPrefix + 'measurement-point'] as const;
const pointDragSource = layerPrefix + 'point-drag';
const pointsSource = layerPrefix + 'points';
const pointsLayer = layerPrefix + 'route-points';
const pointHitLayer = layerPrefix + 'point-hit';
const hitLayer = layerPrefix + 'track-hit';
const overviewHitLayer = layerPrefix + 'overview-hit';
const selectedLayer = layerPrefix + 'selected';
const trackLayers = [layerPrefix + 'track-casing', layerPrefix + 'track', layerPrefix + 'dashed', hitLayer, overviewHitLayer];
const trackHitWidth = 25;
const domPointLimit = 100;
const openFreeMapBootstrapTimeout = 15_000;

const ordinal = new Intl.NumberFormat('ru-RU');

function coords(position: MapPosition): MapCoordinate {
  return [position.lon, position.lat];
}

function duration(): number {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 230;
}

function collection<T>(features: T[]) {
  return { type: 'FeatureCollection' as const, features };
}

function line(coordinates: MapCoordinate[], properties: Record<string, string | boolean | number>) {
  return {
    type: 'Feature' as const,
    geometry: { type: 'LineString' as const, coordinates },
    properties,
  };
}

function point(position: MapPosition, kind: string) {
  return {
    type: 'Feature' as const,
    geometry: { type: 'Point' as const, coordinates: coords(position) },
    properties: { kind },
  };
}

function usesPointLayer(scene: MapScene) {
  return !scene.tripMarkers && !scene.clusterPoints && (scene.layeredPoints || scene.points.length > domPointLimit);
}

function sameSelection(left: MapSelection | undefined | null, right: MapSelection) {
  return left?.id === right.id && left.kind === right.kind;
}

function localResource(path?: string): string | undefined {
  if (!path) {
    return undefined;
  }
  try {
    const url = new URL(path, window.location.href);
    return url.origin === window.location.origin && !url.username && !url.password ? url.href : undefined;
  }
  catch {
    return undefined;
  }
}

type Rect = { x: number; y: number; width: number; height: number };
type LabelAnchor = { label: HTMLElement; point: { x: number; y: number } };

function overlap(a: Rect, b: Rect) {
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
}

function placeTripLabels(container: HTMLElement, items: LabelAnchor[]) {
  if (!items.length || !container.clientWidth) {
    return;
  }
  const viewport = container.getBoundingClientRect();
  const frame = container.closest('[data-map-frame]') ?? container;
  const controls = frame.querySelectorAll('[data-map-overlay], .maplibregl-ctrl');
  const occupied: Rect[] = Array.from(controls, (element) => {
    const rect = element.getBoundingClientRect();
    return {
      x: rect.left - viewport.left - 3,
      y: rect.top - viewport.top - 3,
      width: rect.width + 6,
      height: rect.height + 6,
    };
  });
  const visible = items.filter(({ point }) => point.x >= 0 && point.y >= 0 && point.x <= viewport.width && point.y <= viewport.height);
  for (const { point } of visible) {
    occupied.push({
      x: point.x - 11,
      y: point.y - 23,
      width: 22,
      height: 25,
    });
  }
  for (const { label, point } of visible) {
    const width = label.offsetWidth;
    const height = label.offsetHeight;
    const centered = point.x - width / 2;
    const below = point.y + 7;
    const choices = [
      [centered, below], [centered - width / 4, below], [centered + width / 4, below],
      [centered, below + 8], [point.x - width + 12, below], [point.x - 12, below],
    ] as const;
    let best: Rect | undefined;
    let penalty = Infinity;
    for (const [left, top] of choices) {
      const x = Math.max(4, Math.min(left, viewport.width - width - 4));
      const y = top;
      const rect = {
        x,
        y,
        width,
        height,
      };
      const score = occupied.reduce((sum, other) => sum + overlap(rect, other), 0) + Math.abs(x - left) + Math.abs(y - top);
      if (score < penalty) {
        best = rect;
        penalty = score;
      }
      if (!score) {
        break;
      }
    }
    if (best) {
      label.style.setProperty('--label-x', Math.round(best.x - point.x) + 'px');
      label.style.setProperty('--label-y', Math.round(best.y - point.y) + 'px');
      occupied.push(best);
    }
  }
}

export class MapLibreRenderer implements MapRendererAdapter {
  private readonly map: Map;
  private readonly basemap: StyleSpecification;
  private readonly attribution = new AttributionControl({ compact: false });
  private readonly markers = new globalThis.Map<string, MarkerRecord>();
  private placeMarker?: Marker;
  private layerPoints = new globalThis.Map<string, MapPoint>();
  private visiblePointIds = new Set<string>();
  private pointGeneration = 0;
  private readonly overviewTracks = new globalThis.Map<number, BoundedTrack[]>();
  private readonly exactTracks = new globalThis.Map<string, BoundedTrack[]>();
  private readonly recentTrackHits: BoundedTrack[] = [];
  private readonly pendingRouteLayers = new globalThis.Map<string, RouteLayers>();
  private trackGeneration = 0;
  private highlightedTrack?: { id: string; coordinates: MapCoordinate[][] };
  private highlightGeneration = 0;
  private scene: MapScene = {
    points: [],
    tracks: [],
    pois: [],
    mode: 'view',
  };

  private clusters?: PointClusters;
  private readonly flight: TripFlightCamera;
  private readonly pointGesture: PointDragGesture<DragTarget>;
  private readonly terrain?: TerrainPilot;
  private draggedPoint?: DragPreview;
  private dragFrame?: number;
  private styleUrl?: string;
  private readonly localBasemap: boolean;
  private fallbackActive = false;
  private bootstrapTimer?: number;
  private basemapRequest?: AbortController;
  private hoveredPoint: string | null = null;
  private hoveredTrack: string | null = null;

  constructor(
    container: HTMLElement,
    private readonly events: MapEvents,
    options: { baseURL: string; center?: MapPosition; styleUrl?: string; localBasemap?: boolean; clusterLabels?: ClusterLabels },
  ) {
    this.basemap = pilotBasemap(options.baseURL);
    this.styleUrl = localResource(options.styleUrl);
    this.localBasemap = options.localBasemap === true;
    this.map = new Map({
      container,
      center: coords(options.center ?? tomskCenter),
      zoom: tomskZoom,
      maxZoom: 20,
      pitchWithRotate: false,
      dragRotate: Boolean(events.bearingChanged),
      ...(events.bearingChanged || events.terrainChanged ? { maxPitch: 0, touchPitch: false } : {}),
      renderWorldCopies: false,
      attributionControl: false,
      transformRequest: (url) => {
        const resource = this.terrain?.resource(url)
          ?? (this.localBasemap || this.styleUrl || this.fallbackActive ? localResource(url) : openFreeMapResource(url));
        return { url: resource ?? 'about:blank', credentials: 'same-origin' };
      },
      locale: {
        'NavigationControl.ZoomIn': 'Приблизить',
        'NavigationControl.ZoomOut': 'Отдалить',
        'Map.Title': 'Карта маршрута',
        'ScaleControl.Kilometers': 'км',
        'ScaleControl.Meters': 'м',
        'AttributionControl.ToggleAttribution': 'Источники карты',
      },
    });
    this.flight = new TripFlightCamera(this.map, events.flightEnd);
    this.pointGesture = new PointDragGesture(this.map.getCanvasContainer(), {
      pick: this.pickDragTarget,
      start: this.beginPointDrag,
      move: this.moveDraggedPoint,
      end: this.dropDraggedPoint,
      cancel: this.clearPointDrag,
    });
    const { terrainChanged } = events;
    if (terrainChanged) {
      this.terrain = new TerrainPilot(this.map, options.baseURL, (state) => {
        terrainChanged(state);
        this.syncMarkers();
        this.updateCursor();
      });
    }
    if (options.clusterLabels) {
      this.clusters = new PointClusters(this.map, options.clusterLabels, () => this.syncMarkers());
    }
    this.map.on('moveend', (event) => {
      this.positionLabels();
      if (this.map.getPitch()) {
        this.updatePointVisibility();
      }
      if (!('tripFlight' in event) && !('tripReturn' in event) && !('fitRoute' in event) && events.viewport?.()) {
        events.viewportChanged?.(this.getViewport());
      }
    });
    this.map.on('resize', this.positionLabels);
    this.map.on('zoomend', () => this.updatePointVisibility());
    this.map.on('pitchend', () => this.updatePointVisibility());
    const { bearingChanged } = events;
    if (bearingChanged) {
      const updateBearing = () => bearingChanged(this.map.getBearing());
      this.map.on('rotate', updateBearing);
      updateBearing();
    }
    else {
      this.map.touchZoomRotate.disableRotation();
    }
    const { zoomAvailability } = events;
    if (zoomAvailability) {
      const updateZoom = () => {
        const zoom = this.map.getZoom();
        zoomAvailability(zoom < this.map.getMaxZoom(), zoom > this.map.getMinZoom());
      };
      this.map.on('zoom', updateZoom);
      updateZoom();
    }
    else {
      this.map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    }
    if (events.tools) {
      const host = document.createElement('div');
      host.className = 'maplibregl-ctrl route-map-tools';
      this.map.addControl({ onAdd: () => host, onRemove: () => host.remove() }, 'top-right');
      events.tools(host);
    }
    this.map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');
    this.map.addControl(this.attribution);
    this.map.on('styledata', this.prepareStyle);
    this.map.on('sourcedata', this.showRouteLayers);
    this.map.on('error', this.fallbackStyle);
    this.map.on('click', this.handleClick);
    this.map.on('mousedown', this.preventMapPanForPointDrag);
    this.map.on('touchstart', this.preventMapPanForPointDrag);
    this.map.on('movestart', () => {
      this.trackClicks.cancel();
      this.cancelPointDrag();
    });
    this.map.on('mousemove', this.handleMove);
    this.map.on('mouseout', this.handleLeave);
    this.map.getCanvas().addEventListener('keydown', this.handleKeyboard);
    this.applyStyle();
  }

  setStyle(styleUrl?: string): boolean {
    const style = localResource(styleUrl);
    if (this.styleUrl === style) {
      return false;
    }
    this.styleUrl = style;
    this.basemapRequest?.abort();
    this.fallbackActive = false;
    this.applyStyle();
    return true;
  }

  canSwitchBasemap(): boolean {
    return !this.localBasemap && !this.styleUrl && !this.fallbackActive && Boolean(this.map.getSource(openFreeMapSource));
  }

  async switchBasemap(basemap: OpenFreeMapBasemap): Promise<boolean> {
    if (this.basemapRequest || !this.canSwitchBasemap()) {
      return false;
    }

    const request = new AbortController();
    this.basemapRequest = request;
    const timeout = window.setTimeout(() => request.abort(), openFreeMapBootstrapTimeout);
    try {
      const response = await fetch(openFreeMapBasemaps[basemap], {
        signal: request.signal,
        credentials: 'omit',
        redirect: 'error',
      });
      if (!response.ok) {
        return false;
      }

      const style: StyleSpecification = await response.json();
      if (request.signal.aborted || !this.canSwitchBasemap()) {
        return false;
      }

      const current = this.map.getStyle();
      const layers = prepareOpenFreeMapBasemapLayers(current, style);
      if (!layers) {
        return false;
      }
      const routeLayers = current.layers.filter(layer => layer.id.startsWith(layerPrefix));
      const nextLayers = [...(this.terrain?.basemapLayers(layers) ?? layers), ...routeLayers];
      this.map.setStyle({ ...current, layers: nextLayers });

      const appliedLayers = this.map.getStyle().layers;
      return appliedLayers.length === nextLayers.length && appliedLayers.every((layer, index) => layer.id === nextLayers[index]?.id);
    }
    catch {
      return false;
    }
    finally {
      window.clearTimeout(timeout);
      this.basemapRequest = undefined;
    }
  }

  approachTrip(flight: MapTripFlight, scene: MapScene): MapFlightPhase {
    return this.flight.update(flight, scene);
  }

  leaveTrip(): boolean {
    return this.flight.leave();
  }

  private applyStyle(): void {
    this.terrain?.disable();
    this.trackClicks.cancel();
    this.cancelPointDrag();
    this.cancelBootstrapTimeout();
    this.map.off('idle', this.events.ready);
    const overrideStyle = this.fallbackActive ? undefined : this.styleUrl;
    this.attribution.options.customAttribution = overrideStyle
      ? '<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>'
      : undefined;
    if (this.localBasemap || this.fallbackActive || overrideStyle) {
      this.map.setStyle(overrideStyle ?? this.basemap, { diff: false });
      return;
    }
    if (!this.map.getStyle()) {
      this.map.setStyle(null);
    }
    this.bootstrapTimer = window.setTimeout(() => this.usePilotBasemap(), openFreeMapBootstrapTimeout);
    this.map.setStyle(openFreeMapStyleUrl, { diff: false, transformStyle: prepareOpenFreeMapStyle });
  }

  private cancelBootstrapTimeout(): void {
    window.clearTimeout(this.bootstrapTimer);
    this.bootstrapTimer = undefined;
  }

  private usePilotBasemap(): void {
    this.fallbackActive = true;
    this.applyStyle();
  }

  private fallbackStyle = (event: ErrorEvent & { sourceId?: string; tile?: unknown }): void => {
    if (this.fallbackActive || event.tile) {
      return;
    }
    const styleFailed = 'style' in event && !this.map.getStyle();
    const tileJsonFailed = !this.styleUrl && event.sourceId === openFreeMapSource;
    if (styleFailed || tileJsonFailed) {
      this.usePilotBasemap();
    }
  };

  private prepareStyle = (): void => {
    if (!this.map.getStyle() || this.map.getSource(linesSource)) {
      return;
    }
    this.clusters?.install();
    this.pendingRouteLayers.clear();
    this.map.addSource(linesSource, { type: 'geojson', data: collection([]) });
    this.map.addSource(highlightSource, { type: 'geojson', data: collection([]), tolerance: 0 });
    this.highlightedTrack = undefined;
    this.map.addSource(hintsSource, { type: 'geojson', data: collection([]) });
    this.map.addSource(pointDragSource, { type: 'geojson', data: collection([]) });
    this.map.addSource(pointsSource, { type: 'geojson', data: collection([]), promoteId: 'id' });
    const transport: NonNullable<LineLayerSpecification['paint']>['line-color'] = [
      'match', ['get', 'transport'], 'bicycle', '#146b6e', 'foot', '#7957a0', 'ferry', '#206bb6', '#a54b25',
    ];
    const layout = { 'line-cap': 'round', 'line-join': 'round' } as const;
    this.map.addLayer({
      id: selectedLayer,
      type: 'line',
      source: highlightSource,
      layout: { ...layout, visibility: 'none' },
      paint: { 'line-color': '#1e575a', 'line-opacity': 0.30, 'line-width': 15 },
    });
    this.map.addLayer({
      id: layerPrefix + 'track-casing',
      type: 'line',
      source: linesSource,
      layout,
      paint: { 'line-color': '#fffaf0', 'line-width': 9 },
    });
    this.map.addLayer({
      id: layerPrefix + 'track',
      type: 'line',
      source: linesSource,
      layout,
      filter: ['!=', ['get', 'dashed'], true],
      paint: { 'line-color': transport, 'line-width': 5.5 },
    });
    this.map.addLayer({
      id: layerPrefix + 'dashed',
      type: 'line',
      source: linesSource,
      layout,
      filter: ['==', ['get', 'dashed'], true],
      paint: { 'line-color': transport, 'line-width': 5.5, 'line-dasharray': [1.3, 1] },
    });
    this.map.addLayer({
      id: hitLayer,
      type: 'line',
      source: linesSource,
      layout,
      paint: { 'line-color': '#fff', 'line-width': trackHitWidth, 'line-opacity': 0 },
    });
    this.map.addLayer({
      id: overviewHitLayer,
      type: 'line',
      source: linesSource,
      layout,
      paint: { 'line-color': '#fff', 'line-width': trackHitWidth, 'line-opacity': 0 },
    });
    this.map.addLayer({
      id: layerPrefix + 'proposal',
      type: 'line',
      source: hintsSource,
      layout,
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: { 'line-color': '#0b666b', 'line-width': 4, 'line-dasharray': [1.4, 1] },
    });
    this.map.addLayer({
      id: layerPrefix + 'proposal-point',
      type: 'circle',
      source: hintsSource,
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-color': ['match', ['get', 'kind'], 'requested', '#f7faf1', '#13767b'],
        'circle-radius': 7,
        'circle-stroke-color': '#0b666b',
        'circle-stroke-width': 2.5,
      },
    });
    this.map.addLayer({
      id: layerPrefix + 'point-drag-casing',
      type: 'line',
      source: pointDragSource,
      layout,
      paint: { 'line-color': '#fffaf0', 'line-width': 9 },
    });
    this.map.addLayer({
      id: layerPrefix + 'point-drag-track',
      type: 'line',
      source: pointDragSource,
      layout,
      paint: { 'line-color': transport, 'line-width': 5.5, 'line-dasharray': [1.3, 1] },
    });
    this.map.addLayer({
      id: pointsLayer,
      type: 'circle',
      source: pointsSource,
      paint: {
        'circle-color': '#9c4824',
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3, 14, 6, 17, 10],
        'circle-opacity': ['case', ['any', ['boolean', ['feature-state', 'selected'], false], ['boolean', ['feature-state', 'dragging'], false]], 0, 1],
        'circle-stroke-opacity': ['case', ['any', ['boolean', ['feature-state', 'selected'], false], ['boolean', ['feature-state', 'dragging'], false]], 0, 1],
        'circle-stroke-color': ['case', ['boolean', ['feature-state', 'hovered'], false], '#104f52', '#fffdf6'],
        'circle-stroke-width': ['case', ['boolean', ['feature-state', 'hovered'], false], 3, 1.5],
      },
    });
    this.map.addLayer({
      id: pointHitLayer,
      type: 'circle',
      source: pointsSource,
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 7, 14, 11, 17, 13], 'circle-opacity': 0 },
    });
    this.updateTracks();
    this.updatePoints();
    this.updateHint();
    this.updateHighlight();
    this.updateMeasurement();
    this.updateCursor();
    this.map.once('idle', this.events.ready);
  };

  setScene(scene: MapScene): void {
    const previous = this.scene;
    if (scene.routeKey !== previous.routeKey || scene.mode !== previous.mode || scene.points !== previous.points
      || scene.tracks !== previous.tracks || scene.selection !== previous.selection) {
      this.cancelPointDrag();
    }
    this.scene = scene;
    if (scene.mode !== 'view' || scene.routeKey !== previous.routeKey) {
      this.terrain?.disable();
    }
    if (scene.mode !== previous.mode) {
      const viewing = scene.mode === 'view';
      const interaction = viewing ? 'enable' : 'disable';
      this.map.doubleClickZoom[interaction]();
      if (this.events.bearingChanged) {
        const rotation = viewing ? 'enableRotation' : 'disableRotation';
        this.map.dragRotate[interaction]();
        this.map.touchZoomRotate[rotation]();
        this.map.keyboard[rotation]();
      }
      if (scene.mode === 'measure') {
        this.handleLeave();
      }
    }
    if (scene.clusterPoints !== previous.clusterPoints || (scene.clusterPoints && scene.points !== previous.points)) {
      this.clusters?.setPoints(scene.clusterPoints ? scene.points : []);
    }
    const layered = usesPointLayer(scene);
    const changedPointLayer = layered !== usesPointLayer(previous);
    const changedTracks = scene.tracks !== previous.tracks || (changedPointLayer && scene.tracks.length > 1);
    if (scene.routeKey !== previous.routeKey || scene.mode !== previous.mode || scene.selection !== previous.selection
      || scene.trackDoubleClick !== previous.trackDoubleClick) {
      this.trackClicks.cancel();
    }
    else if (changedTracks) {
      this.trackClicks.reconcile(scene.tracks);
    }
    if (changedTracks) {
      this.hoveredTrack = null;
      this.updateTracks();
    }
    if (changedPointLayer || (layered && scene.points !== previous.points)) {
      this.updatePoints();
    }
    else if (layered && scene.selection !== previous.selection) {
      this.updatePointSelection(previous.selection);
      if (scene.selection?.kind === 'point' || previous.selection?.kind === 'point') {
        this.updatePointVisibility();
      }
    }
    if (scene.hint !== previous.hint) {
      this.updateHint();
    }
    if (scene.measurement !== previous.measurement) {
      this.updateMeasurement();
    }
    if (changedTracks || scene.selection !== previous.selection || scene.selectedTrack !== previous.selectedTrack) {
      this.updateHighlight();
    }
    this.syncMarkers();
    if (scene.place !== previous.place) {
      this.syncPlaceMarker();
    }
    this.updateCursor();
  }

  private updateTracks(): void {
    const source = this.map.getSource<GeoJSONSource>(linesSource);
    if (!source) {
      return;
    }
    const generation = ++this.trackGeneration;
    const current: FilterSpecification = ['==', ['get', 'generation'], generation];
    const displayed: FilterSpecification = ['==', ['get', 'display'], true];
    this.map.setFilter(layerPrefix + 'track-casing', ['all', current, displayed]);
    this.map.setFilter(layerPrefix + 'track', ['all', current, displayed, ['==', ['get', 'dashed'], false]]);
    this.map.setFilter(layerPrefix + 'dashed', ['all', current, displayed, ['==', ['get', 'dashed'], true]]);
    this.map.setFilter(hitLayer, ['all', current, ['has', 'id']]);
    this.map.setFilter(overviewHitLayer, ['all', current, ['has', 'overview']]);

    this.overviewTracks.clear();
    this.exactTracks.clear();
    this.recentTrackHits.length = 0;
    const active = this.draggedPoint;
    const tracks = active ? this.scene.tracks.filter(track => !active.tracks.includes(track)) : this.scene.tracks;
    const runs = trackRuns(tracks, usesPointLayer(this.scene));
    const worldCopies = this.map.getRenderWorldCopies();
    const lines = runs.flatMap((run, index) => {
      const display = run.tracks.length === 1;
      const style = { transport: run.tracks[0]?.transportMode ?? '', dashed: run.tracks[0]?.dashed ?? false, generation };
      const hit = run.tracks[0]?.interactive !== false;
      const exact = run.tracks.map((track) => {
        const coordinates = worldCopies ? continuousTrack(track.coordinates) : track.coordinates;
        if (!hit) {
          return line(coordinates, { ...style, display });
        }
        const bounded = boundTrack(coordinates === track.coordinates ? track : { ...track, coordinates });
        if (track.doubleClick && track.doubleClickKey) {
          this.recentTrackHits.push(bounded);
        }
        const fragments = this.exactTracks.get(track.id);
        if (fragments) {
          fragments.push(bounded);
        }
        else {
          this.exactTracks.set(track.id, [bounded]);
        }
        return line(coordinates, { ...style, id: track.id, display });
      });
      if (!display) {
        const overview = worldCopies ? continuousTrack(run.coordinates) : run.coordinates;
        if (hit) {
          let start = 0;
          this.overviewTracks.set(index, run.tracks.map((track) => {
            const end = start + track.coordinates.length;
            const coordinates = worldCopies ? overview.slice(start, end) : track.coordinates;
            start = end - 1;
            return boundTrack({ ...track, coordinates });
          }));
        }
        exact.push(line(overview, { ...style, ...(hit ? { overview: index } : {}), display: true }));
      }
      return exact;
    });
    this.setRouteData(source, trackLayers, lines);
  }

  private setRouteData(source: GeoJSONSource, layers: readonly string[], features: RouteFeature[]): void {
    const firstLayer = layers[0]!;
    const hidden = this.map.getLayoutProperty(firstLayer, 'visibility') === 'none';
    if (!features.length && !hidden) {
      for (const layer of layers) {
        this.map.setLayoutProperty(layer, 'visibility', 'none');
      }
    }
    if (features.length && hidden) {
      this.pendingRouteLayers.set(source.id, { source, layers });
    }
    else {
      this.pendingRouteLayers.delete(source.id);
    }
    source.setData(collection(features));
  }

  private showRouteLayers = (event: MapSourceDataEvent): void => {
    if (event.sourceId === openFreeMapSource && event.sourceDataType === 'metadata') {
      this.cancelBootstrapTimeout();
    }
    const pending = this.pendingRouteLayers.get(event.sourceId);
    if (event.sourceDataType !== 'content' || !pending || !pending.source.loaded()
      || this.map.getSource(event.sourceId) !== pending.source) {
      return;
    }
    this.pendingRouteLayers.delete(event.sourceId);
    for (const layer of pending.layers) {
      this.map.setLayoutProperty(layer, 'visibility', 'visible');
    }
  };

  private updatePoints(): void {
    const points = usesPointLayer(this.scene) ? this.scene.points : [];
    this.layerPoints = new globalThis.Map(points.map(point => [point.id, point]));
    this.hoveredPoint = null;

    const source = this.map.getSource<GeoJSONSource>(pointsSource);
    if (!source) {
      return;
    }
    const generation = ++this.pointGeneration;
    this.updatePointVisibility(true);
    this.map.removeFeatureState({ source: pointsSource });
    this.setRouteData(source, [pointsLayer, pointHitLayer], points.map(point => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: coords(point.position) },
      properties: { id: point.id, generation },
    })));
    this.updatePointSelection();
  }

  private updatePointVisibility(rebuild = false): void {
    if (!this.map.getSource(pointsSource)) {
      return;
    }
    const selected = this.scene.selection;
    const visible = visibleRoutePoints(Array.from(this.layerPoints.values()), selected?.kind === 'point' ? selected.id : undefined,
      point => this.map.project(coords(point.position)));
    if (!rebuild && visible.size === this.visiblePointIds.size && [...visible].every(id => this.visiblePointIds.has(id))) {
      return;
    }
    this.visiblePointIds = visible;
    const generation: FilterSpecification = ['==', ['get', 'generation'], this.pointGeneration];
    const filter: FilterSpecification = visible.size === this.layerPoints.size
      ? generation
      : ['all', generation, ['match', ['get', 'id'], [...visible], true, false]];
    this.map.setFilter(pointsLayer, filter);
    this.map.setFilter(pointHitLayer, filter);
    if (this.hoveredPoint && !visible.has(this.hoveredPoint)) {
      this.updatePointHover(null);
      this.updateCursor();
    }
  }

  private updatePointSelection(previous?: MapSelection | null): void {
    if (!this.map.getSource(pointsSource)) {
      return;
    }
    const selected = this.scene.selection;
    if (previous?.kind === 'point' && this.layerPoints.has(previous.id)) {
      this.map.removeFeatureState({ source: pointsSource, id: previous.id }, 'selected');
    }
    if (selected?.kind === 'point' && this.layerPoints.has(selected.id)) {
      this.map.setFeatureState({ source: pointsSource, id: selected.id }, { selected: true });
    }
  }

  private updateHint(): void {
    const source = this.map.getSource<GeoJSONSource>(hintsSource);
    if (!source) {
      return;
    }
    const hint = this.scene.hint;
    const features = [];
    if (hint) {
      if (hint.coordinates && hint.coordinates.length >= 2) {
        features.push(line(hint.coordinates, {}));
      }
      else if (hint.from) {
        features.push(line([coords(hint.from), coords(hint.requested)], {}));
      }
      features.push(point(hint.requested, 'requested'));
      if (hint.snapped) {
        features.push(line([coords(hint.requested), coords(hint.snapped)], {}), point(hint.snapped, 'snapped'));
      }
    }
    this.setRouteData(source, [layerPrefix + 'proposal', layerPrefix + 'proposal-point'], features);
  }

  private updateMeasurement(): void {
    const path = this.scene.measurement ?? [];
    if (!this.map.getSource(measurementSource) && path.length && this.map.getSource(linesSource)) {
      this.map.addSource(measurementSource, { type: 'geojson', data: collection([]) });
      const layout = { 'line-cap': 'round', 'line-join': 'round' } as const;
      const filter: FilterSpecification = ['==', ['geometry-type'], 'LineString'];
      this.map.addLayer({
        id: measurementLayers[0],
        type: 'line',
        source: measurementSource,
        layout,
        filter,
        paint: { 'line-color': '#fffdf6', 'line-width': 7 },
      });
      this.map.addLayer({
        id: measurementLayers[1],
        type: 'line',
        source: measurementSource,
        layout,
        filter,
        paint: { 'line-color': '#194f9a', 'line-width': 3.5 },
      });
      this.map.addLayer({
        id: measurementLayers[2],
        type: 'circle',
        source: measurementSource,
        filter: ['==', ['geometry-type'], 'Point'],
        paint: {
          'circle-color': '#fffdf6',
          'circle-radius': 5.5,
          'circle-stroke-color': '#194f9a',
          'circle-stroke-width': 2.5,
        },
      });
    }
    const source = this.map.getSource<GeoJSONSource>(measurementSource);
    if (!source) {
      return;
    }
    const features: RouteFeature[] = path.map(([lon, lat]) => point({ lon, lat }, 'measurement'));
    if (path.length > 1) {
      features.unshift(line(continuousTrack(geodesicTrack([...path])), {}));
    }
    this.setRouteData(source, measurementLayers, features);
  }

  private updateHighlight(): void {
    const selected = this.scene.selection;
    const activeId = this.hoveredTrack ?? (selected?.kind === 'track' ? selected.id : '');
    const id = this.draggedPoint?.tracks.some(track => track.id === activeId) ? '' : activeId;
    const complete = this.scene.selectedTrack?.id === id ? this.scene.selectedTrack : null;
    const coordinates = complete
      ? ('fragments' in complete ? complete.fragments : [complete.coordinates])
          .map(path => this.map.getRenderWorldCopies() ? continuousTrack(path) : path)
      : this.exactTracks.get(id)?.map(({ track }) => track.coordinates);
    const source = this.map.getSource<GeoJSONSource>(highlightSource);
    const previous = this.highlightedTrack;
    if (!source || (coordinates
      ? previous?.id === id && coordinates.every((path, index) => path === previous.coordinates[index])
      && coordinates.length === previous.coordinates.length
      : !previous)) {
      return;
    }
    this.highlightedTrack = coordinates ? { id, coordinates } : undefined;
    const generation = ++this.highlightGeneration;
    this.map.setFilter(selectedLayer, ['==', ['get', 'generation'], generation]);
    this.setRouteData(source, [selectedLayer], coordinates?.map(path => line(path, { id, generation })) ?? []);
  }

  private trackAt(event: MapMouseEvent): string | undefined {
    if (!this.map.getLayer(hitLayer)) {
      return undefined;
    }
    const hits = this.map.queryRenderedFeatures(event.point, { layers: [hitLayer, overviewHitLayer] });
    const exactIds = new Set<string>();
    const overviewIds = new Set<number>();
    for (const { properties } of hits) {
      if (properties.generation !== this.trackGeneration) {
        continue;
      }
      if (typeof properties.id === 'string') {
        exactIds.add(properties.id);
      }
      if (typeof properties.overview === 'number') {
        overviewIds.add(properties.overview);
      }
    }
    const [firstExact] = exactIds;
    if (!overviewIds.size) {
      return firstExact;
    }
    const candidates = [...exactIds].flatMap(id => this.exactTracks.get(id) ?? [])
      .concat(Array.from(overviewIds).flatMap(id => this.overviewTracks.get(id) ?? []));
    return this.nearestTrack(event.point, candidates) ?? firstExact;
  }

  private nearestTrack(screen: { x: number; y: number }, candidates: readonly BoundedTrack[]) {
    const radius = trackHitWidth / 2;
    const { x, y } = screen;
    const corners = [[x - radius, y - radius], [x + radius, y - radius], [x - radius, y + radius], [x + radius, y + radius]] as const;
    const bounds = coordinateBounds(corners.map(([x, y]) => this.map.unproject([x, y]).toArray()));
    return nearestTrack(candidates, bounds, screen, radius, coordinate => this.map.project(coordinate));
  }

  resolveTrack(position: MapPosition, tracks: readonly MapTrack[]): string | undefined {
    const world = this.map.getRenderWorldCopies();
    const target = world ? nearestWorld(coords(position), this.map.getCenter().lng) : coords(position);
    const candidates = tracks.filter(track => track.coordinates.length >= 2).map((track) => {
      if (!world) {
        return boundTrack(track);
      }
      const coordinates = continuousTrack(track.coordinates);
      const { west, east } = coordinateBounds(coordinates);
      const center = (west + east) / 2;
      const offset = nearestWorld([center, 0], target[0])[0] - center;
      return boundTrack({
        ...track,
        coordinates: offset ? coordinates.map(([lon, lat]) => [lon + offset, lat]) : coordinates,
      });
    });
    return this.nearestTrack(this.map.project(target), candidates);
  }

  private pointAt(pixel: { x: number; y: number }): MapPoint | undefined {
    if (!this.layerPoints.size || !this.map.getLayer(pointHitLayer)) {
      return undefined;
    }
    let nearest: MapPoint | undefined;
    let distance = Infinity;
    for (const hit of this.map.queryRenderedFeatures([pixel.x, pixel.y], { layers: [pointHitLayer] })) {
      if (hit.properties.generation !== this.pointGeneration || typeof hit.id !== 'string' || !this.visiblePointIds.has(hit.id)) {
        continue;
      }
      const point = this.layerPoints.get(hit.id);
      if (point) {
        const projected = this.map.project(coords(point.position));
        const nextDistance = (pixel.x - projected.x) ** 2 + (pixel.y - projected.y) ** 2;
        if (nextDistance < distance) {
          distance = nextDistance;
          nearest = point;
        }
      }
    }
    return nearest;
  }

  private readonly trackClicks = new TrackClickSequence(
    (id, position) => this.events.select({ kind: 'track', id }, position),
    (id, position) => this.events.trackDoubleClick(id, position),
  );

  private splitPosition(id: string, event: MapMouseEvent, fallback: MapPosition): MapPosition {
    const tracks = this.exactTracks.get(id)?.map(({ track }) => track.coordinates) ?? [];
    const target = nearestPointOnTrack(tracks, event.point, trackHitWidth / 2, coordinate => this.map.project(coordinate));
    if (!target) {
      return fallback;
    }
    const { lng, lat } = this.map.unproject([target.x, target.y]).wrap();
    return { lon: lng, lat };
  }

  private canDragPoint(point: MapPoint): boolean {
    const { interactiveMarkers, mode, selection } = this.scene;
    return !this.terrain?.enabled && point.movable === true && interactiveMarkers !== false
      && (mode === 'view' || mode === 'build' || (mode === 'move' && selection?.kind === 'point' && selection.id === point.id));
  }

  private pointerOnMap(event: PointerEvent) {
    const { left, top } = this.map.getCanvas().getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  }

  private pickDragTarget = (event: PointerEvent): DragTarget | undefined => {
    if (this.events.bearingChanged && this.scene.mode === 'view' && event.pointerType === 'mouse' && event.ctrlKey) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const marker = target.closest<HTMLElement>('.route-map-marker');
    const id = marker?.dataset.routePointId;
    const record = id ? this.markers.get('point:' + id) : undefined;
    const pixel = this.pointerOnMap(event);
    const point = record?.feature ?? (target === this.map.getCanvas() ? this.pointAt(pixel) : undefined);
    if (!point || !this.canDragPoint(point)) {
      return;
    }
    const projected = this.map.project(coords(point.position));
    return { point, marker: record?.marker, offset: { x: pixel.x - projected.x, y: pixel.y - projected.y } };
  };

  private preventMapPanForPointDrag = (event: MapMouseEvent | MapTouchEvent): void => {
    if (this.pointGesture.armed) {
      event.preventDefault();
    }
  };

  private beginPointDrag = ({ point, marker }: DragTarget): void => {
    const tracks = this.scene.tracks.filter(track => track.startPointId === point.id || track.endPointId === point.id);
    const temporary = !marker;
    if (!marker) {
      const element = document.createElement('span');
      element.classList.add('route-map-marker', 'route-map-marker--point');
      element.setAttribute('aria-hidden', 'true');
      element.textContent = point.number === undefined ? '' : ordinal.format(point.number);
      marker = new Marker({ element }).setLngLat(coords(point.position)).addTo(this.map);
    }
    marker.getElement().classList.add('route-map-marker--dragging');
    this.draggedPoint = {
      point,
      marker,
      temporary,
      tracks,
      position: point.position,
    };
    if (this.layerPoints.has(point.id)) {
      this.map.setFeatureState({ source: pointsSource, id: point.id }, { dragging: true });
    }
    this.trackClicks.cancel();
    this.updatePointHover(null);
    this.hoveredTrack = null;
    this.updateHighlight();
    if (tracks.length) {
      this.renderDraggedTracks();
      this.updateTracks();
    }
    this.updateCursor();
  };

  private positionOfDraggedPoint(target: DragTarget, event: PointerEvent): MapPosition {
    const pixel = this.pointerOnMap(event);
    const { lng, lat } = this.map.unproject([pixel.x - target.offset.x, pixel.y - target.offset.y]).wrap();
    return { lon: lng, lat };
  }

  private moveDraggedPoint = (target: DragTarget, event: PointerEvent): void => {
    const preview = this.draggedPoint;
    if (!preview) {
      return;
    }
    preview.position = this.positionOfDraggedPoint(target, event);
    preview.marker.setLngLat(coords(preview.position));
    if (preview.tracks.length && this.dragFrame === undefined) {
      this.dragFrame = requestAnimationFrame(() => {
        this.dragFrame = undefined;
        this.renderDraggedTracks();
      });
    }
  };

  private renderDraggedTracks(): void {
    const preview = this.draggedPoint;
    if (preview) {
      const features = preview.tracks.map((track) => {
        const coordinates = pointDragCoordinates(track, preview.point.id, preview.position);
        const path = this.map.getRenderWorldCopies() ? continuousTrack(coordinates) : coordinates;
        return line(path, { transport: track.transportMode ?? '' });
      });
      this.map.getSource<GeoJSONSource>(pointDragSource)?.setData(collection(features));
    }
  }

  private dropDraggedPoint = (target: DragTarget, event: PointerEvent): void => {
    const { left, right, top, bottom } = this.map.getCanvas().getBoundingClientRect();
    const inside = event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom;
    const position = inside ? this.positionOfDraggedPoint(target, event) : undefined;
    this.clearPointDrag();
    if (position) {
      this.events.pointDragEnd(target.point.id, position);
    }
  };

  private clearPointDrag = (): void => {
    const preview = this.draggedPoint;
    if (!preview) {
      return;
    }
    this.draggedPoint = undefined;
    if (this.dragFrame !== undefined) {
      cancelAnimationFrame(this.dragFrame);
      this.dragFrame = undefined;
    }
    if (preview.temporary) {
      preview.marker.remove();
    }
    else {
      preview.marker.setLngLat(coords(preview.point.position));
      preview.marker.getElement().classList.remove('route-map-marker--dragging');
    }
    if (this.layerPoints.has(preview.point.id) && this.map.getSource(pointsSource)) {
      this.map.removeFeatureState({ source: pointsSource, id: preview.point.id }, 'dragging');
    }
    this.map.getSource<GeoJSONSource>(pointDragSource)?.setData(collection([]));
    if (preview.tracks.length) {
      this.updateTracks();
      this.updateHighlight();
    }
    this.updateCursor();
  };

  cancelPointDrag(): void {
    this.pointGesture.cancel();
  }

  private handleClick = (event: MapMouseEvent): void => {
    const position = { lon: event.lngLat.wrap().lng, lat: event.lngLat.lat };
    const mode = this.scene.mode;
    if (mode === 'measure') {
      this.events.coordinate(position);
      return;
    }
    const point = this.pointAt(event.point);
    if (point) {
      this.activateMarker({ kind: 'point', id: point.id }, point.position);
      return;
    }
    if (mode === 'split' || mode === 'move' || mode === 'poi') {
      const target = this.scene.selection;
      this.events.coordinate(mode === 'split' && target?.kind === 'track' ? this.splitPosition(target.id, event, position) : position);
      return;
    }
    let trackId = this.trackAt(event);
    if (mode === 'build' && this.scene.trackDoubleClick) {
      if (!trackId && this.recentTrackHits.length && this.map.getLayer(hitLayer)) {
        trackId = this.nearestTrack(event.point, this.recentTrackHits);
      }
      const track = trackId ? this.exactTracks.get(trackId)?.[0]?.track : undefined;
      const { originalEvent } = event;
      const pointer = originalEvent instanceof PointerEvent ? originalEvent.pointerType : '';
      if (track?.doubleClick && originalEvent.detail
        && (pointer ? pointer === 'mouse' : window.matchMedia('(pointer: fine) and (hover: hover)').matches)) {
        const target = originalEvent.detail === 2 ? this.splitPosition(track.id, event, position) : position;
        this.trackClicks.click(track.id, target, originalEvent.detail, track.doubleClickKey);
        return;
      }
    }
    const continuedTrackClick = this.trackClicks.awaitingClick && event.originalEvent.detail > 1;
    this.trackClicks.cancel();
    if (trackId) {
      this.events.select({ kind: 'track', id: trackId }, position);
    }
    else if (mode === 'build' && !continuedTrackClick) {
      this.events.coordinate(position);
    }
  };

  private handleMove = (event: MapMouseEvent): void => {
    if (this.draggedPoint || this.scene.mode === 'measure') {
      return;
    }
    const target = event.originalEvent.target;
    if (target instanceof Element && target.closest('.route-map-marker')) {
      this.handleLeave();
      return;
    }

    const point = this.pointAt(event.point)?.id ?? null;
    const track = point === null ? this.trackAt(event) ?? null : null;
    if (point === this.hoveredPoint && track === this.hoveredTrack) {
      return;
    }
    this.updatePointHover(point);
    this.hoveredTrack = track;
    this.updateHighlight();
    this.updateCursor();
  };

  private handleLeave = (): void => {
    if (this.hoveredTrack === null && this.hoveredPoint === null) {
      return;
    }
    this.updatePointHover(null);
    this.hoveredTrack = null;
    this.updateHighlight();
    this.updateCursor();
  };

  private updatePointHover(point: string | null): void {
    if (point === this.hoveredPoint) {
      return;
    }
    if (this.map.getSource(pointsSource)) {
      if (this.hoveredPoint !== null) {
        this.map.removeFeatureState({ source: pointsSource, id: this.hoveredPoint }, 'hovered');
      }
      if (point !== null) {
        this.map.setFeatureState({ source: pointsSource, id: point }, { hovered: true });
      }
    }
    this.hoveredPoint = point;
  }

  private updateCursor(): void {
    const { mode } = this.scene;
    const selectingTrack = this.hoveredTrack && (mode === 'view' || mode === 'build');
    const point = this.hoveredPoint && this.layerPoints.get(this.hoveredPoint);
    const cursor = this.hoveredPoint !== null || selectingTrack ? 'pointer' : mode === 'view' ? '' : 'crosshair';
    this.map.getCanvas().style.cursor = this.draggedPoint ? 'grabbing' : point && this.canDragPoint(point) ? 'grab' : cursor;
  }

  private handleKeyboard = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' || this.scene.mode === 'view') {
      return;
    }
    this.trackClicks.cancel();
    event.preventDefault();
    if (this.scene.mode === 'measure') {
      if (!event.repeat) {
        const canvas = this.map.getCanvas();
        const { lng, lat } = this.map.unproject([canvas.clientWidth / 2, canvas.clientHeight / 2]).wrap();
        this.events.coordinate({ lon: lng, lat });
      }
      return;
    }
    const { lng, lat } = this.map.getCenter().wrap();
    this.events.coordinate({ lon: lng, lat });
  };

  private activateMarker(selection: MapSelection, position: MapPosition): void {
    this.trackClicks.cancel();
    const mode = this.scene.mode;
    if (mode === 'split' || mode === 'move' || mode === 'poi') {
      this.events.coordinate(position);
    }
    else {
      this.events.select(selection, position);
    }
  }

  private addMarker(feature: MapPoint, selection: MapSelection): MarkerRecord {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'button');
    button.classList.add('route-map-marker', 'route-map-marker--' + selection.kind);
    if (selection.kind === 'point') {
      button.dataset.routePointId = feature.id;
    }
    const label = this.scene.tripMarkers && selection.kind === 'point' ? document.createElement('span') : undefined;
    if (label) {
      button.classList.add('route-map-marker--trip');
      label.className = 'trip-marker-label';
      button.append(label);
    }
    const marker = new Marker({ element: button }).setLngLat(coords(feature.position)).addTo(this.map);
    const record = {
      marker,
      button,
      feature,
      selection,
      label,
    };
    button.addEventListener('pointerenter', this.handleLeave);
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      this.activateMarker(record.selection, record.feature.position);
    });
    return record;
  }

  private syncMarkers(): void {
    const visible = new Set<string>();
    let points = this.scene.points;
    if (this.scene.clusterPoints && this.clusters) {
      points = this.clusters.visible();
    }
    else if (this.layerPoints.size) {
      const { selection } = this.scene;
      const active = selection?.kind === 'point' ? this.layerPoints.get(selection.id) : undefined;
      points = active ? [active] : [];
    }
    for (const [kind, features] of [['point', points], ['poi', this.scene.pois]] as const) {
      for (const feature of features) {
        const key = (kind === 'point' && this.scene.tripMarkers ? 'trip' : kind) + ':' + feature.id;
        visible.add(key);
        const selection = { kind, id: feature.id };
        const record = this.markers.get(key) ?? this.addMarker(feature, selection);
        this.markers.set(key, record);
        const selected = sameSelection(this.scene.selection, selection);
        record.feature = feature;
        if (this.draggedPoint?.marker !== record.marker) {
          record.marker.setLngLat(coords(feature.position));
        }
        record.button.classList.toggle('route-map-marker--movable', kind === 'point' && this.canDragPoint(feature));
        record.button.classList.toggle('route-map-marker--selected', selected);
        record.button.disabled = this.scene.interactiveMarkers === false || this.scene.mode === 'measure';
        record.button.setAttribute('aria-pressed', String(selected));
        const number = feature.number === undefined ? undefined : ordinal.format(feature.number);
        const label = feature.label || (kind === 'point' ? ('Точка ' + (number ?? '')).trim() : 'Место');
        if (record.label) {
          if (record.label.textContent !== label) {
            record.label.textContent = label;
          }
        }
        else {
          record.button.textContent = kind === 'point' ? number ?? '' : '';
        }
        record.button.title = label;
        record.button.setAttribute('aria-label', label);
      }
    }
    for (const [key, record] of this.markers) {
      if (visible.has(key)) {
        continue;
      }
      record.marker.remove();
      this.markers.delete(key);
    }
    if (this.scene.tripMarkers) {
      this.positionLabels();
    }
  }

  private syncPlaceMarker(): void {
    this.placeMarker?.remove();
    this.placeMarker = undefined;
    const place = this.scene.place;
    if (!place) {
      return;
    }
    const element = document.createElement('span');
    element.className = 'route-map-marker--place';
    element.setAttribute('role', 'img');
    element.setAttribute('aria-label', place.label);
    element.addEventListener('click', event => event.stopPropagation());
    const label = document.createElement('span');
    label.className = 'route-map-place-label';
    label.setAttribute('aria-hidden', 'true');
    label.textContent = place.label;
    element.append(label);
    this.placeMarker = new Marker({ element }).setLngLat(coords(place.position)).addTo(this.map);
  }

  private positionLabels = (): void => {
    if (!this.scene.tripMarkers) {
      return;
    }
    const items = Array.from(this.markers.values()).flatMap(({ marker, label }) =>
      label ? [{ label, point: this.map.project(marker.getLngLat()) }] : []);
    placeTripLabels(this.map.getContainer(), items);
  };

  private fit(positions: MapCoordinate[], useRoutePadding = false, frame?: MapBounds): boolean {
    const parent = this.map.getContainer();
    if ((!frame && !positions.length) || parent.clientWidth === 0 || parent.clientHeight === 0) {
      return false;
    }
    if (useRoutePadding) {
      this.map.resize();
    }
    const style = useRoutePadding ? getComputedStyle(parent) : undefined;
    const fitTop = Number.parseFloat(style?.getPropertyValue('--route-fit-top') ?? '') || 0;
    const fitBottom = Number.parseFloat(style?.getPropertyValue('--route-fit-bottom') ?? '') || 0;
    if (!frame && positions.length === 1 && !fitTop && !fitBottom) {
      this.map.easeTo({ center: positions[0], zoom: Math.max(this.map.getZoom(), 14), duration: duration() });
      return true;
    }
    const bounds = new LngLatBounds();
    const copies = this.map.getRenderWorldCopies();
    if (frame) {
      const [west, south, east, north] = frameMapBounds(frame, this.map.getCenter().lng);
      bounds.extend([west, south]);
      bounds.extend([east, north]);
    }
    else {
      const first = positions[0]![0];
      for (const position of positions) {
        bounds.extend(copies ? nearestWorld(position, first) : position);
      }
    }
    const padding = Math.min(92, Math.floor(Math.min(parent.clientWidth, parent.clientHeight) / 4));
    const top = Math.max(padding, fitTop);
    const bottom = Math.max(padding, fitBottom);
    const verticalScale = Math.min(1, (parent.clientHeight - 1) / Math.max(1, top + bottom));
    this.map.fitBounds(bounds, {
      ...(fitTop || fitBottom ? { pitch: 0 } : {}),
      ...(this.events.bearingChanged ? { bearing: this.map.getBearing() } : {}),
      padding: {
        top: Math.floor(top * verticalScale),
        bottom: Math.floor(bottom * verticalScale),
        left: padding,
        right: fitBottom ? Math.max(82, padding) : padding,
      },
      maxZoom: positions.length === 1 ? 14 : 16,
      duration: duration(),
    }, useRoutePadding ? { fitRoute: true } : undefined);
    return true;
  }

  fitRoute(): boolean {
    const paths = this.scene.tracks.flatMap(track => track.coordinates);
    return this.fit(paths.concat(this.scene.points.map(feature => coords(feature.position))), true, this.scene.bounds);
  }

  getViewport(): MapViewport {
    const bounds = this.map.getBounds();
    return {
      bounds: normalizeMapBounds([bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]),
      zoom: this.map.getZoom(),
    };
  }

  zoomBy(step: -1 | 1, event: MouseEvent): void {
    this.map.zoomTo(this.map.getZoom() + step, {}, { originalEvent: event });
  }

  resetNorth(event: MouseEvent): void {
    if (this.map.getBearing()) {
      this.map.resetNorth({ duration: duration() }, { originalEvent: event });
    }
  }

  toggleTerrain(): void {
    if (this.scene.mode === 'view') {
      this.terrain?.toggle(selectedLayer);
    }
  }

  focus(target: MapFocus): boolean {
    if (target.kind === 'place') {
      this.map.resize();
      this.map.easeTo({
        center: nearestWorld(coords(target.position), this.map.getCenter().lng),
        padding: {
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
        },
        zoom: Math.max(this.map.getZoom(), 14),
        duration: duration(),
      });
      return true;
    }
    if (target.kind === 'track') {
      if (target.bounds) {
        return this.fit([], false, target.bounds);
      }
      const track = this.scene.tracks.find(track => track.id === target.id);
      if (track && this.scene.mode === 'split' && this.scene.selection?.id === target.id) {
        const midpoint = midpointOnTrack(track.coordinates);
        if (midpoint) {
          this.map.jumpTo({
            center: nearestWorld(midpoint, this.map.getCenter().lng),
            zoom: Math.max(this.map.getZoom(), 14),
          });
          return true;
        }
      }
      return track ? this.fit(track.coordinates) : false;
    }
    const features = target.kind === 'point' ? this.scene.points : this.scene.pois;
    const position = target.position ?? features.find(feature => feature.id === target.id)?.position;
    if (!position) {
      return false;
    }
    if (target.kind === 'point' && this.scene.mode === 'move' && this.scene.selection?.id === target.id) {
      this.map.resize();
      this.map.jumpTo({
        center: nearestWorld(coords(position), this.map.getCenter().lng),
        padding: {
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
        },
        zoom: Math.max(this.map.getZoom(), 14),
      });
      this.focusCanvas();
      return true;
    }
    return this.fit([coords(position)]);
  }

  focusCanvas(): void {
    this.map.getCanvas().focus({ preventScroll: true });
  }

  center(position: MapPosition): void {
    this.map.easeTo({ center: coords(position), duration: duration() });
  }

  resize(): void {
    this.map.resize();
  }

  destroy(): void {
    this.terrain?.destroy();
    this.basemapRequest?.abort();
    this.pointGesture.destroy();
    this.trackClicks.cancel();
    this.cancelBootstrapTimeout();
    this.flight.destroy();
    this.map.getCanvas().removeEventListener('keydown', this.handleKeyboard);
    for (const { marker } of this.markers.values()) {
      marker.remove();
    }
    this.markers.clear();
    this.placeMarker?.remove();
    this.layerPoints.clear();
    this.pendingRouteLayers.clear();
    this.clusters?.destroy();
    this.map.remove();
  }
}
