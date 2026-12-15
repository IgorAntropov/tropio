import type {
  RoutePoint,
  Track,
} from '@fsd/shared/api';
import type { Poi } from '@fsd/shared/api/editor';
import type { EditorPointReorderModel } from './model/reorder-panel';

export type EditorPosition = { lon: number; lat: number };
export type EditorTransportMode = 'car' | 'bicycle' | 'foot';
export type EditorBuildMode = 'automatic' | 'straight';
export type EditorMode = 'view' | 'draw' | 'poi' | 'split' | 'move' | 'measure';
export type EditorSelection = { type: 'point' | 'track'; id: string };
export type EditorStatus = 'idle' | 'saving' | 'saved' | 'offline' | 'conflict' | 'error';

export type EditorPoint = {
  point_id: string;
  position: EditorPosition;
  requested_position?: EditorPosition;
  poi_id?: string;
  name?: string;
  description?: string;
  schedule?: RoutePoint['schedule'] | null;
};

export type EditorTrack = {
  track_id: string;
  start_point_id: string;
  end_point_id: string;
  transport_mode: Track['transport_mode'];
  build_mode: Track['build_mode'];
  status?: 'ready' | 'needs_rebuild';
  geometry_preserved?: boolean;
  ferry?: Track['ferry'];
  distance_m?: number;
  elevation_profile?: Track['elevation_profile'];
  difficulty?: Track['difficulty'];
  surface_override?: Track['surface_override'];
  name?: string;
  description?: string;
};

export type EditorElevationProfile = Pick<NonNullable<Track['elevation_profile']>,
  'profile' | 'min_elevation_m' | 'max_elevation_m' | 'ascent_m' | 'descent_m'>;

export type EditorElevationTrack = Pick<Track, 'distance_m' | 'status'>
  & Partial<Pick<Track, 'start_point_id' | 'end_point_id'>>
  & { elevation_profile?: EditorElevationProfile };

export type EditorDayElevation
  = | { status: 'loading' }
    | { status: 'error'; issue: string }
    | { status: 'ready'; tracks: readonly EditorElevationTrack[] };

export type EditorDayElevationCalculation = {
  hasCandidates: boolean;
  enabled: boolean;
  busy: boolean;
  canRetry: boolean;
  issue?: string | null;
  result?: 'updated' | 'no-data';
};

export type EditorDraft = {
  points: readonly EditorPoint[];
  tracks: readonly EditorTrack[];
  trip_type?: EditorTrack['transport_mode'] | 'combined' | null;
};

export type EditorDay = { id: string; label: string; to: string };

export type EditorConflict = {
  status: 'idle' | 'loading' | 'error' | 'ready';
  server?: EditorDraft | null;
  local?: EditorDraft | null;
  error?: string | null;
};

export type EditorPreviewEnd = {
  requested: EditorPosition;
  snapped: EditorPosition | null;
  distance_m: number | null;
};

export type EditorPreview = {
  status: 'available' | 'unavailable';
  label?: string;
  canKeepUnbuilt?: boolean;
  reason?: 'outside_coverage' | 'disconnected' | 'no_edge';
  from: EditorPreviewEnd;
  to: EditorPreviewEnd;
  distance_m: number | null;
  elevation_profile?: { ascent_m: number | null; descent_m: number | null };
  alternatives: readonly {
    build_mode: EditorBuildMode;
    transport_mode: EditorTransportMode;
    distance_m: number;
    connection?: 'snapped_finish';
    warning?: 'unverified_passability';
  }[];
};

export type EditorPointChange = {
  id: string;
  position: EditorPosition;
  name: string;
  description: string;
  schedule?: RoutePoint['schedule'] | null;
};
export type EditorTrackChange = {
  id: string;
  name: string;
  description: string;
  transport_mode: EditorTrack['transport_mode'];
  build_mode: EditorTrack['build_mode'];
  difficulty?: EditorTrack['difficulty'];
  surface_override?: EditorTrack['surface_override'];
  rebuildPreservedGeometry?: boolean;
};

export type EditorTrackMerge = {
  routeId: string;
  revisionId: string;
  point: EditorPoint;
  pointIndex: number;
  previous: EditorTrack;
  next: EditorTrack;
  outerPointsCoincide: boolean;
};

export type EditorTrackMergeChange = {
  name: string;
  description: string;
  transport_mode: EditorTransportMode;
  build_mode: EditorBuildMode;
  media_ids: string[];
};

export type EditorPoi = Poi;
export type EditorPoiInput = {
  position: EditorPosition;
  categories: readonly { category_id: string; label: string }[];
};
export type EditorPoiChange = { name: string; description: string; category_id: string };
export type EditorPoiScope = 'all' | 'global' | 'mine' | 'trip';
export type EditorPoiMatch = {
  id: string;
  name: string;
  categoryLabel: string;
  distanceMeters?: number;
  inTrip: boolean;
  position: EditorPosition;
  locationLabel?: string;
  source?: 'osm';
};
export type EditorPoiSearchCriteria = {
  query: string;
  scope: EditorPoiScope;
  wholeMap: boolean;
};
export type EditorPoiSearchModel = EditorPoiSearchCriteria & {
  status: 'idle' | 'loading' | 'ready' | 'error';
  externalStatus?: 'ready' | 'partial' | 'unavailable';
  issue?: string;
  items: readonly EditorPoiMatch[];
  pendingId?: string;
  actionIssue?: string;
  suggested?: boolean;
};
export type EditorPoiDuplicates = {
  items: readonly (EditorPoiMatch & { kind: 'likely' | 'similar' })[];
};

export type EditorPoiReplacementDay = {
  routeId: string;
  label: string;
  points: readonly { id: string; name?: string }[];
  hasTrackChanges: boolean;
  issue?: string;
  publicationRestricted: boolean;
};

export type EditorPoiReplacementModel = {
  status: 'loading' | 'ready' | 'error';
  source?: EditorPoiMatch;
  target?: EditorPoiMatch;
  replacesMarker?: boolean;
  days?: readonly EditorPoiReplacementDay[];
  selectedRouteId?: string;
  canConfirm?: boolean;
  busy?: boolean;
  issue?: string;
};

export type EditorPoiReplacementResult = {
  message: string;
  canUndo?: boolean;
  busy?: boolean;
  issue?: string;
};

export type EditorObject = { type: 'point'; point: EditorPoint } | { type: 'track'; track: EditorTrack };
export type EditorPointPoiState = 'checking' | 'ready' | 'opening' | 'unavailable' | 'error';

export type EditorProps = {
  title: string;
  titlePending?: boolean;
  dayLabel: string;
  dayId?: string;
  schemeRouteId?: string;
  firstDay?: boolean;
  dayDate?: string | null;
  backTo?: string;
  backLabel?: string;
  otherDays?: readonly EditorDay[];
  draft: EditorDraft;
  mode: EditorMode;
  modeHelp?: string;
  measurement?: { pointCount: number; last: number | null; total: number } | null;
  transportMode: EditorTransportMode;
  buildMode: EditorBuildMode;
  selection?: EditorSelection | null;
  editing?: boolean;
  status: EditorStatus;
  issue?: string | null;
  signInRequired?: boolean;
  loading?: boolean;
  loadingScheme?: boolean;
  preparingEdit?: boolean;
  pendingObject?: EditorSelection['type'];
  readOnly?: boolean;
  busy?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  canClear?: boolean;
  geometryLocked?: boolean;
  canFitRoute?: boolean;
  canMeasure?: boolean;
  canMovePoint?: boolean;
  canSplitTrack?: boolean;
  canMergeTrack?: boolean;
  canRemoveTrack?: boolean;
  canConnectGap?: boolean;
  canReorderPoints?: boolean;
  pointReorder?: EditorPointReorderModel;
  reorderPreviewReady?: boolean;
  trackMerge?: EditorTrackMerge;
  canRetryTrackMerge?: boolean;
  canShowDayElevation?: boolean;
  dayElevation?: EditorDayElevation | null;
  dayElevationCalculation?: EditorDayElevationCalculation;
  routeFilePreview?: boolean;
  hasLocalVersion?: boolean;
  viewingLocal?: boolean;
  preview?: EditorPreview | null;
  conflict?: EditorConflict | null;
  pendingPoi?: EditorPoiInput | null;
  activePoi?: EditorPoi | null;
  poiRatingTripId?: string;
  refreshPoiRatingContext?: (id: string, signal: AbortSignal) => Promise<boolean>;
  canSearchPoi?: boolean;
  poiSearch?: EditorPoiSearchModel | null;
  poiDuplicates?: EditorPoiDuplicates | null;
  poiDuplicateOnMap?: boolean;
  canReplaceActivePoi?: boolean;
  canReplacePointPoi?: boolean;
  canProposePointPoi?: boolean;
  pointPoiState?: EditorPointPoiState;
  poiReplacementSourceId?: string;
  poiReplacement?: EditorPoiReplacementModel | null;
  poiReplacementOnMap?: boolean;
  poiReplacementResult?: EditorPoiReplacementResult | null;
  photoSource?: { routeId: string; revisionId: string };
  canAddPhoto?: boolean;
  canEditTrackAttributes?: boolean;
  canDiscardTrackAttributes?: boolean;
  canRetryPhoto?: boolean;
};
