import type { OpenFreeMapBasemap } from './open-free-map';

export type MapPosition = { lon: number; lat: number };
export type MapCoordinate = [longitude: number, latitude: number];
export type MapBounds = readonly [west: number, south: number, east: number, north: number];
export type MapViewport = { bounds: MapBounds; zoom: number };

export type MapPoint = {
  id: string;
  position: MapPosition;
  label?: string;
  number?: number;
  routeGroup?: number;
  movable?: boolean;
};

export type MapPoi = MapPoint;
export type MapPlace = { position: MapPosition; label: string };

export type MapTripFlight = {
  id: string;
  bottomInset?: number;
  publicationId?: string;
  marker?: MapPoint;
  ready: boolean;
  animate: boolean;
};

export type MapFlightPhase = 'waiting' | 'flying' | 'arrived';

export type MapTrack = {
  id: string;
  startPointId?: string;
  endPointId?: string;
  coordinates: MapCoordinate[];
  transportMode?: 'car' | 'bicycle' | 'foot' | 'ferry';
  dashed?: boolean;
  routeGroup?: number;
  interactive?: boolean;
  doubleClick?: boolean;
  doubleClickKey?: string;
};

export type MapTrackHighlight = { id: string } & ({ coordinates: MapCoordinate[] } | { fragments: MapCoordinate[][] });

export type MapSelection = { kind: 'point' | 'track' | 'poi'; id: string };
export type MapFocus = (MapSelection | { kind: 'place'; id: string; position: MapPosition }) & {
  request?: number;
  position?: MapPosition;
  bounds?: MapBounds;
};
export type MapMode = 'view' | 'build' | 'split' | 'move' | 'poi' | 'measure';

export type MapHint = {
  from?: MapPosition;
  requested: MapPosition;
  snapped?: MapPosition;
  coordinates?: MapCoordinate[];
};

export type MapScene = {
  routeKey?: string;
  points: readonly MapPoint[];
  tracks: readonly MapTrack[];
  pois: readonly MapPoi[];
  place?: MapPlace | null;
  selection?: MapSelection | null;
  mode: MapMode;
  hint?: MapHint | null;
  measurement?: readonly MapCoordinate[];
  tripMarkers?: boolean;
  clusterPoints?: boolean;
  interactiveMarkers?: boolean;
  trackDoubleClick?: boolean;
  layeredPoints?: boolean;
  bounds?: MapBounds;
  selectedTrack?: MapTrackHighlight | null;
};

export interface MapRendererAdapter {
  setScene(scene: MapScene): void;
  getViewport(): MapViewport;
  setStyle(styleUrl?: string): boolean;
  canSwitchBasemap(): boolean;
  switchBasemap(basemap: OpenFreeMapBasemap): Promise<boolean>;
  approachTrip(flight: MapTripFlight, scene: MapScene): MapFlightPhase;
  leaveTrip(): boolean;
  focus(target: MapFocus): boolean;
  focusCanvas(): void;
  cancelPointDrag(): void;
  resolveTrack(position: MapPosition, tracks: readonly MapTrack[]): string | undefined;
  fitRoute(): boolean;
  resetNorth(event: MouseEvent): void;
  toggleTerrain(): void;
  zoomBy(step: -1 | 1, event: MouseEvent): void;
  center(position: MapPosition): void;
  resize(): void;
  destroy(): void;
}
