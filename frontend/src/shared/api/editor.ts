import type {
  components,
  operations,
} from './openapi';
import { isResourceId } from './resource-id';
import {
  browserSession,
  reportSessionFailure,
  sessionEvents,
} from './session-store';

type Schemas = components['schemas'];
type Operation = keyof operations;
type Input<Name extends Operation> = NonNullable<operations[Name]['requestBody']> extends {
  content: { 'application/json': infer Body };
} ? Body : never;
type Output<Name extends Operation> = Extract<operations[Name]['responses'][keyof operations[Name]['responses']], {
  content: { 'application/json': unknown };
}>['content']['application/json'];

export type AccountTripQuery = NonNullable<operations['listAccountTrips']['parameters']['query']>;
export type AccountTripCollection = NonNullable<AccountTripQuery['collection']>;
export type AccountTripStatus = NonNullable<AccountTripQuery['status']>;
export type AccountTripPage = Schemas['AccountTripPage'];
export type AccountTripCard = Schemas['AccountTripCard'];
export type TripListQuery = NonNullable<operations['listMyTripDrafts']['parameters']['query']>;
export type PoiListQuery = operations['listPois']['parameters']['query'];
export type EditorRequest = { csrf: string; signal?: AbortSignal };
export type EditorCommand = EditorRequest & { key: string };
export type AiDialogInterpretation = Output<'interpretAiTripDialog'>;
export type AiTripPreviewRequest = Input<'previewAiTrip'>;
export type AiTripPreview = Output<'previewAiTrip'>;
export type AiTripSuggestedPlace = NonNullable<AiTripPreview['days'][number]['suggestions']>[number];
export type AiTripPlaceFacts = Output<'readAiTripPreviewPlaces'>['places'][number];

export type TravelDraft = Schemas['TripDraft'];
export type TripCompletion = Schemas['TripCompletion'];
export type TripDraft = TravelDraft;
export type DraftDay = Schemas['DraftDay'];
export type TripDraftSummary = Schemas['TripDraftSummary'];
export type MyTripDraftList = Schemas['MyTripDraftList'];
export type CreateTripDraftRequest = Input<'createTripDraft'>;
export type TripDraftCopyInput = Input<'copyTripDraft'>;
export type TripDraftCopyResult = Output<'copyTripDraft'>;
export type EquipmentLibraryItem = Schemas['EquipmentLibraryItem'];
export type UpdateTripDraftRequest = Input<'updateTripDraft'>;
export type PublishCommand = Input<'publishTrip'>;
export type UnpublishCommand = Input<'unpublishTrip'>;
export type PublicationOperation = Schemas['PublicationOperation'];
export type PublicTrip = Schemas['PublicTrip'];
export type PublicTripSummary = Schemas['PublicTripSummary'];
export type PublicTripPage = Schemas['PublicTripPage'];
export type TripInvitation = Schemas['TripInvitation'];
export type TripInvitationLink = Schemas['TripInvitationLink'];
export type CatalogFilterOptions = Output<'getCatalogFilterOptions'>;
export type CatalogQuery = NonNullable<operations['listPublicTrips']['parameters']['query']>;
export type EnsureTripDayRouteRequest = Input<'ensureTripDayRoute'>;

export type RouteDraft = Schemas['RouteDraft'];
export type RouteDraftView = Schemas['RouteDraftView'];
export type RouteDraftOverview = Schemas['RouteDraftOverview'];
export type RouteDraftScheme = Schemas['RouteDraftScheme'];
export type RouteDraftGeometry = Schemas['RouteDraftGeometry'];
export type ReadableRouteDraft = Schemas['ReadableRouteDraft'];
export type ReplaceRouteDraft = Input<'replaceRouteDraft'>;
export type RouteFileInput = Input<'previewRouteFile'>;
export type RouteFilePreview = Output<'previewRouteFile'>;
export type RouteFileImport = Input<'importRouteFile'>;
export type RouteFileFormat = RouteFileImport['format'];
export type RouteDayCopyInput = Input<'copyRouteDay'>;
export type RouteDayCopyResult = Output<'copyRouteDay'>;
export type UpdateRouteObjectText = Input<'updateRouteObjectText'>;
export type UpdatedRouteObjectText = Output<'updateRouteObjectText'>;
export type RestoreRouteDraft = Input<'restoreRouteDraft'>;
export type RouteTrackPreviewRequest = Input<'previewRouteTrack'>;
export type RouteTrackPreview = Output<'previewRouteTrack'>;
export type RoutePreviewAlternative = Schemas['RoutePreviewAlternative'];
export type RoutePoint = Schemas['RoutePoint'];
export type Track = Schemas['Track'];
export type VehicleFerrySchedule = Schemas['VehicleFerrySchedule'];
export type RoutePointInput = Schemas['RoutePointInput'];
export type RouteTrackInput = Schemas['RouteTrackInput'];
export type GeoBuildMode = Schemas['GeoBuildMode'];
export type GeoTransportMode = Schemas['GeoTransportMode'];
export type LonLat = Schemas['LonLat'];
export type Position = LonLat;
export type SplitCommand = Input<'splitTrack'>;
export type SplitResult = Output<'splitTrack'>;
export type MergeCommand = Input<'mergeTracks'>;
export type MergeResult = Output<'mergeTracks'>;
export type ReorderCommand = Input<'reorderRoutePoints'>;
export type ReorderPreview = Output<'previewRouteReorder'>;
export type TrackDeletionPreview = Output<'previewRouteTrackDeletion'>;
type TrackDeletionCommand = Input<'deleteRouteTrack'>;
type ConnectRouteGapCommand = Input<'connectRouteGap'>;
type RouteElevationCommand = Input<'recalculateRouteElevation'>;

export type Poi = Schemas['Poi'];
export type PoiCategories = Output<'listPoiCategories'>;
export type PoiPage = Output<'listPois'>;
export type CreatePoiRequest = Input<'createPoi'>;
export type PoiSearchQuery = operations['searchPois']['parameters']['query'];
export type PoiSearchHit = Schemas['PoiSearchHit'];
export type TripPlaceSearchHit = Schemas['TripPlaceSearch']['items'][number];
export type TripPlaceSearchStatus = Schemas['TripPlaceSearch']['external_status'];
export type PoiDuplicateHit = Schemas['PoiDuplicateHit'];
export type PoiDuplicateCheck = Output<'checkPoiDuplicates'>;
export type PoiReplacementPair = Input<'previewTripPoiReplacement'>;
export type PoiReplacementPreview = Output<'previewTripPoiReplacement'>;
export type PoiReplacementResult = Output<'replaceTripPoi'>;

export class EditorResponseError extends Error {
  readonly code: string;
  readonly requestId: string | undefined;
  readonly currentRouteRevisionId: string | undefined;
  readonly currentTripRevisionId: string | undefined;
  readonly currentPoiRevisionId: string | undefined;
  readonly blockedDayNumber: number | undefined;
  readonly destinationOptions: string[];
  readonly routeConnection: Schemas['RouteConnectionProblemDetails'] | undefined;

  constructor(readonly status: number, problem: unknown, headerRequestId?: string) {
    const code = problemField(problem, 'code') ?? '';
    super(`${status} ${code}`);
    this.name = 'EditorResponseError';
    this.code = code;
    this.requestId = problemField(problem, 'request_id') ?? headerRequestId;
    this.currentRouteRevisionId = problemField(problem, 'current_route_revision_id');
    this.currentTripRevisionId = problemField(problem, 'current_trip_revision_id');
    this.currentPoiRevisionId = problemField(problem, 'current_poi_revision_id');
    const blockedDay = responseObject(problem) ? problem.blocked_day_number : undefined;
    this.blockedDayNumber = isDayNumber(blockedDay) ? blockedDay : undefined;
    const connection = responseObject(problem) ? problem.route_connection : undefined;
    if (responseObject(connection) && isResourceId(connection.start_point_id) && isResourceId(connection.end_point_id)
      && (connection.reason === 'coincident_points' || connection.reason === 'snap_required' || connection.reason === 'unavailable')) {
      this.routeConnection = {
        start_point_id: connection.start_point_id,
        end_point_id: connection.end_point_id,
        reason: connection.reason,
      };
    }
    const options = code === 'AI_DESTINATION_AMBIGUOUS' && responseObject(problem) ? problem.destination_options : undefined;
    this.destinationOptions = Array.isArray(options)
      ? [...new Set(options.filter((value): value is string => typeof value === 'string').map(value => value.trim()).filter(Boolean))]
      : [];
  }
}

function problemField(problem: unknown, field: keyof Schemas['Problem']): string | undefined {
  if (!problem || typeof problem !== 'object' || !Object.hasOwn(problem, field)) {
    return undefined;
  }
  const value = (problem as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : undefined;
}

function queryPath(path: string, query: Record<string, string | number | readonly number[] | undefined> = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) {
      params.set(key, String(value));
    }
  }
  return params.size ? `${path}?${params.toString()}` : path;
}

async function readConfirmation<T>(response: Response, accepts: (value: unknown) => value is T, signal?: AbortSignal, status = 200): Promise<T> {
  const value: unknown = await response.json().catch(() => null);
  signal?.throwIfAborted();
  if (response.status !== status || !accepts(value)) {
    throw new EditorResponseError(503, { code: 'DEPENDENCY_UNAVAILABLE' }, response.headers.get('x-request-id') ?? undefined);
  }
  return value;
}

async function call<T>(path: string, options: {
  method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: object;
  csrf?: string;
  key?: string;
  signal?: AbortSignal;
  credentials?: RequestCredentials;
  changesOverview?: boolean | ((result: T) => boolean);
  acceptsConfirmation?: (value: unknown) => value is T;
  confirmationStatus?: number;
} = {}): Promise<T> {
  const { body, csrf, key, method = 'GET', signal } = options;
  const headers = new Headers({ accept: 'application/json, application/problem+json' });
  if (body !== undefined) {
    headers.set('content-type', 'application/json');
  }
  if (csrf !== undefined) {
    headers.set('x-csrf-token', csrf);
  }
  if (key !== undefined) {
    headers.set('idempotency-key', key);
  }

  const revision = browserSession?.revision();
  const accountId = browserSession?.profile.value?.id;
  const response = await fetch(`/api/v1${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers,
    signal,
    cache: 'no-store',
    credentials: options.credentials ?? 'same-origin',
  });
  if (!response.ok) {
    const problem: unknown = await response.json().catch(() => null);
    signal?.throwIfAborted();
    const error = new EditorResponseError(response.status, problem, response.headers.get('x-request-id') ?? undefined);
    reportSessionFailure(error.status, error.code, revision);
    throw error;
  }
  const result = options.acceptsConfirmation
    ? await readConfirmation(response, options.acceptsConfirmation, signal, options.confirmationStatus)
    : response.status === 204 ? undefined as T : await response.json() as T;
  const changed = options.changesOverview;
  if (accountId === browserSession?.profile.value?.id && (changed === true || (typeof changed === 'function' && changed(result)))) {
    sessionEvents.dispatchEvent(new Event('overview-changed'));
  }
  return result;
}

function published(result: PublicationOperation) {
  return result.status === 'succeeded';
}

function mappedRoute(route: ReadableRouteDraft) {
  return route.tracks.length > 0 && route.points.length === route.tracks.length + 1
    && route.tracks.every(track => track.status === 'ready' && track.distance_m > 0);
}

function responseObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isAiTripConfirmation(value: unknown): value is Output<'confirmAiTripPreview'> {
  return responseObject(value) && isResourceId(value.trip_id) && isResourceId(value.version_id);
}

function isRouteDayCopyConfirmation(value: unknown): value is RouteDayCopyResult {
  return responseObject(value) && ['trip_id', 'day_id', 'route_id', 'route_revision_id'].every(field => isResourceId(value[field]))
    && validCopyCounts(value);
}

function validCopyCounts(value: Record<string, unknown>) {
  return ['omitted_poi_count', 'copied_photo_count', 'omitted_photo_count'].every((field) => {
    const count = value[field];
    return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0;
  });
}

function isDayNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isTripDraftCopyConfirmation(value: unknown): value is TripDraftCopyResult {
  return responseObject(value) && isResourceId(value.trip_id) && validCopyCounts(value)
    && typeof value.cover_copied === 'boolean' && typeof value.cover_omitted === 'boolean'
    && Array.isArray(value.ferry_day_numbers) && value.ferry_day_numbers.every(isDayNumber);
}

function isMergeConfirmation(value: unknown, routeId: string, previousRevision: string): value is MergeResult {
  return responseObject(value) && value.route_id === routeId && isResourceId(value.track_id)
    && isResourceId(value.route_revision_id) && value.route_revision_id.toLowerCase() !== previousRevision.toLowerCase();
}

function isRouteConfirmation(value: unknown, routeId: string): value is ReadableRouteDraft & { route_revision_id: string } {
  return responseObject(value) && value.route_id === routeId && value.availability === 'available'
    && isResourceId(value.route_revision_id) && Array.isArray(value.points) && Array.isArray(value.tracks);
}

function isRouteEditConfirmation(value: unknown, routeId: string, previousRevision: string | null): value is ReadableRouteDraft {
  return isRouteConfirmation(value, routeId) && value.route_revision_id.toLowerCase() !== previousRevision?.toLowerCase();
}

function isPointSchedule(value: unknown) {
  return responseObject(value) && Object.keys(value).length === 3
    && (value.local_date === null || (typeof value.local_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.local_date)))
    && typeof value.local_time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value.local_time)
    && typeof value.timezone === 'string' && /^[A-Za-z][A-Za-z0-9_+/-]{0,99}$/.test(value.timezone);
}

function isTextConfirmation(value: unknown, routeId: string, request: UpdateRouteObjectText): value is UpdatedRouteObjectText {
  if (!responseObject(value) || value.route_id !== routeId || !isResourceId(value.route_revision_id)
    || value.route_revision_id.toLowerCase() === request.route_revision_id.toLowerCase()) {
    return false;
  }
  const { target, changes } = value;
  if (!responseObject(target) || Object.keys(target).length !== 2
    || target.kind !== request.target.kind || target.id !== request.target.id || !responseObject(changes)) {
    return false;
  }
  const fields = Object.keys(request.changes);
  return Object.keys(changes).length === fields.length
    && fields.every((field) => {
      if (!Object.hasOwn(changes, field)) {
        return false;
      }
      if (field === 'schedule') {
        return target.kind === 'point' && (changes.schedule === null || isPointSchedule(changes.schedule));
      }
      if (field === 'difficulty' || field === 'surface_override') {
        return target.kind === 'track' && changes[field] === request.changes[field];
      }
      return changes[field] === null || typeof changes[field] === 'string';
    });
}

export const aiTripApi = {
  interpret: (body: Input<'interpretAiTripDialog'>, options: EditorRequest) =>
    call<AiDialogInterpretation>('/ai/dialog/interpret', { ...options, method: 'POST', body }),
  avoidBorders: (body: Input<'avoidAiTripPreviewBorders'>, options: EditorRequest) =>
    call<AiTripPreview>('/ai/preview/avoid-borders', { ...options, method: 'POST', body }),
  previewRoadTrip: ({ road_trip_token }: Input<'previewAiRoadTrip'>, options: EditorRequest) =>
    call<AiTripPreview>('/ai/preview/road-trip', { ...options, method: 'POST', body: { road_trip_token } }),
  preview: ({ city, country, origin, days, duration_scope, transport_mode, interests, place_types, avoid_borders }: AiTripPreviewRequest, options: EditorRequest) =>
    call<AiTripPreview>('/ai/preview', {
      ...options,
      method: 'POST',
      body: {
        ...(city ? { city } : {}),
        ...(origin ? { origin } : {}),
        ...(country ? { country } : {}),
        days,
        ...(duration_scope ? { duration_scope } : {}),
        transport_mode,
        interests: interests.length ? interests : ['culture', 'city_walks'],
        ...(place_types ? { place_types } : {}),
        ...(avoid_borders ? { avoid_borders } : {}),
      },
    }),
  recalculate: ({ version_token, day, place_id, after_stop_id }: Input<'recalculateAiTripPreview'>, options: EditorRequest) =>
    call<Output<'recalculateAiTripPreview'>>('/ai/preview/recalculate', {
      ...options,
      method: 'POST',
      body: {
        version_token,
        day,
        place_id,
        ...(after_stop_id === undefined ? {} : { after_stop_id }),
      },
    }),
  readPlaces: ({ version_token, day, place_id }: Input<'readAiTripPreviewPlaces'>, options: EditorRequest) =>
    call<Output<'readAiTripPreviewPlaces'>>('/ai/preview/places', { ...options, method: 'POST', body: { version_token, day, place_id } }),
  confirm: ({ version_token }: Input<'confirmAiTripPreview'>, options: EditorRequest) =>
    call<Output<'confirmAiTripPreview'>>('/ai/preview/confirm', {
      ...options,
      method: 'POST',
      body: { version_token },
      acceptsConfirmation: isAiTripConfirmation,
      changesOverview: true,
    }),
};

export const editorApi = {
  getTripRoster: (tripId: string, signal: AbortSignal) =>
    call<Output<'getTripRoster'>>(`/trips/${encodeURIComponent(tripId)}/roster`, { signal }),
  updateTripRoster: (tripId: string, entryId: string, body: Input<'updateTripRoster'>, options: EditorRequest) =>
    call<undefined>(`/trips/${encodeURIComponent(tripId)}/roster/${encodeURIComponent(entryId)}`, { ...options, method: 'PUT', body }),
  getTripInvitationLink: (tripId: string, signal: AbortSignal) =>
    call<Output<'getTripInvitationLink'>>(`/trips/${encodeURIComponent(tripId)}/invitation`, { signal }),
  createTripInvitationLink: (tripId: string, options: EditorCommand) =>
    call<Output<'createTripInvitationLink'>>(`/trips/${encodeURIComponent(tripId)}/invitation`, { ...options, method: 'POST', body: {} }),
  revokeTripInvitationLink: (tripId: string, invitationId: string, options: EditorRequest) =>
    call<undefined>(`/trips/${encodeURIComponent(tripId)}/invitation/${encodeURIComponent(invitationId)}`, { ...options, method: 'DELETE' }),
  getTripInvitation: (invitationId: string, signal: AbortSignal) =>
    call<Output<'getTripInvitation'>>(`/trip-invitations/${encodeURIComponent(invitationId)}`, { signal }),
  acceptTripInvitation: (invitationId: string, body: Input<'acceptTripInvitation'>, options: EditorRequest) =>
    call<Output<'acceptTripInvitation'>>(`/trip-invitations/${encodeURIComponent(invitationId)}/participation`, {
      ...options,
      method: 'POST',
      body,
      changesOverview: result => result.status === 'joined',
    }),
  getCatalogParticipation: (ids: readonly string[], signal: AbortSignal) =>
    call<Output<'getCatalogParticipation'>>(queryPath('/catalog/participation', { trip_ids: ids.join(',') }), { signal }),
  requestTripParticipation: (tripId: string, mode: Schemas['TripAdmissionMode'], options: EditorRequest) =>
    call<Output<'requestTripParticipation'>>(`/trips/${encodeURIComponent(tripId)}/applications`, {
      ...options,
      method: 'POST',
      body: { admission_mode: mode },
      changesOverview: result => result.status === 'joined',
    }),
  listAccountTrips: (query: AccountTripQuery, signal: AbortSignal) =>
    call<AccountTripPage>(queryPath('/me/trips', query), { signal }),
  getTripFavorite: (tripId: string, signal: AbortSignal) =>
    call<Output<'getTripFavorite'>>('/me/favorites/' + encodeURIComponent(tripId), { signal }),
  setTripFavorite: (tripId: string, saved: boolean, options: EditorRequest) =>
    call<Output<'setTripFavorite'>>('/me/favorites/' + encodeURIComponent(tripId), { ...options, method: 'PUT', body: { saved } }),
  listTrips: (query?: TripListQuery, signal?: AbortSignal) =>
    call<MyTripDraftList>(queryPath('/trips', query), { signal }),
  listEquipment: (signal?: AbortSignal) => call<Output<'listEquipmentLibrary'>>('/me/equipment', { signal }),
  createEquipment: (body: Input<'createPersonalEquipment'>, command: EditorCommand) =>
    call<EquipmentLibraryItem>('/me/equipment', { ...command, method: 'POST', body }),
  createTrip: (body: CreateTripDraftRequest, command: EditorCommand) =>
    call<TravelDraft>('/trips', {
      ...command,
      method: 'POST',
      body,
      changesOverview: true,
    }),
  getTrip: (tripId: string, signal?: AbortSignal) =>
    call<TravelDraft>(`/trips/${encodeURIComponent(tripId)}/draft`, { signal }),
  getPublicTrip: (tripId: string, signal?: AbortSignal) =>
    call<PublicTrip>(`/catalog/trips/${encodeURIComponent(tripId)}`, { signal, credentials: 'omit' }),
  updateTrip: (tripId: string, body: UpdateTripDraftRequest, command: EditorCommand) =>
    call<TravelDraft>(`/trips/${encodeURIComponent(tripId)}`, {
      ...command,
      method: 'PATCH',
      body,
      changesOverview: body.visibility === 'private',
    }),
  copyTripDraft: (tripId: string, body: TripDraftCopyInput, command: EditorCommand) =>
    call<TripDraftCopyResult>(`/trips/${encodeURIComponent(tripId)}/copy`, {
      ...command,
      method: 'POST',
      body,
      acceptsConfirmation: (value): value is TripDraftCopyResult => isTripDraftCopyConfirmation(value)
        && value.trip_id.toLowerCase() !== tripId.toLowerCase(),
      confirmationStatus: 201,
      changesOverview: true,
    }),
  tripCompletion: (tripId: string, signal?: AbortSignal) =>
    call<TripCompletion>(`/trips/${encodeURIComponent(tripId)}/completion`, { signal }),
  confirmTripCompletion: (tripId: string, command: EditorRequest) =>
    call<TripCompletion>(`/trips/${encodeURIComponent(tripId)}/completion`, {
      ...command,
      method: 'PUT',
      changesOverview: true,
    }),
  completeTrip: (tripId: string, body: Input<'completeTrip'>, command: EditorCommand) =>
    call<TravelDraft>(`/trips/${encodeURIComponent(tripId)}/complete`, {
      ...command,
      method: 'POST',
      body,
      changesOverview: true,
    }),
  publishTrip: (tripId: string, body: PublishCommand, command: EditorCommand) =>
    call<PublicationOperation>(`/trips/${encodeURIComponent(tripId)}/publish`, {
      ...command,
      method: 'POST',
      body,
      changesOverview: published,
    }),
  getPublicationOperation: (tripId: string, operationId: string, signal?: AbortSignal) =>
    call<PublicationOperation>(`/trips/${encodeURIComponent(tripId)}/publication-operations/${encodeURIComponent(operationId)}`, { signal, changesOverview: published }),
  unpublishTrip: (tripId: string, body: UnpublishCommand, command: EditorCommand) =>
    call<Output<'unpublishTrip'>>(`/trips/${encodeURIComponent(tripId)}/unpublish`, {
      ...command,
      method: 'POST',
      body,
      changesOverview: !!body.publication_id,
    }),
  ensureDayRoute: (dayId: string, body: EnsureTripDayRouteRequest, command: EditorCommand) =>
    call<TravelDraft>(`/days/${encodeURIComponent(dayId)}/route`, { ...command, method: 'PUT', body }),
  getRoute: (routeId: string, signal?: AbortSignal) =>
    call<RouteDraft>(`/routes/${encodeURIComponent(routeId)}`, { signal }),
  getRouteView: (routeId: string, signal?: AbortSignal) =>
    call<RouteDraftView>(`/routes/${encodeURIComponent(routeId)}/route-view`, { signal }),
  getRouteScheme: (routeId: string, revisionId: string, signal?: AbortSignal) =>
    call<RouteDraftScheme>(queryPath(`/routes/${encodeURIComponent(routeId)}/scheme`, { route_revision_id: revisionId }), { signal }),
  getRouteGeometry: (routeId: string, revisionId: string, viewport: { bounds: readonly number[]; zoom: number }, cursor?: string, signal?: AbortSignal, trackId?: string) =>
    call<RouteDraftGeometry>(queryPath(`/routes/${encodeURIComponent(routeId)}/geometry`, {
      route_revision_id: revisionId,
      bbox: viewport.bounds,
      zoom: viewport.zoom,
      cursor,
      track_id: trackId,
    }), { signal }),
  replaceRoute: (routeId: string, body: ReplaceRouteDraft, command: EditorCommand) =>
    call<ReadableRouteDraft>(`/routes/${encodeURIComponent(routeId)}`, {
      ...command,
      method: 'PUT',
      body,
      changesOverview: route => mappedRoute(route) || (!!body.route_revision_id && !body.points.length
        && isRouteEditConfirmation(route, routeId, body.route_revision_id) && !route.points.length && !route.tracks.length),
    }),
  previewRouteFile: (body: RouteFileInput, options: EditorRequest) =>
    call<RouteFilePreview>('/route-files/preview', { ...options, method: 'POST', body }),
  copyRouteDay: (routeId: string, body: RouteDayCopyInput, command: EditorCommand) =>
    call<RouteDayCopyResult>(`/routes/${encodeURIComponent(routeId)}/copy`, {
      ...command,
      method: 'POST',
      body,
      acceptsConfirmation: isRouteDayCopyConfirmation,
      confirmationStatus: 201,
      changesOverview: true,
    }),
  importRouteFile: (routeId: string, body: RouteFileImport, command: EditorCommand) =>
    call<Output<'importRouteFile'>>(`/routes/${encodeURIComponent(routeId)}/file-import`, {
      ...command,
      method: 'POST',
      body,
      acceptsConfirmation: (value): value is ReadableRouteDraft => isRouteEditConfirmation(value, routeId, body.route_revision_id)
        && value.tracks.length > 0,
      changesOverview: mappedRoute,
    }),
  exportRouteFile: (routeId: string, revision: string, format: RouteFileFormat, signal?: AbortSignal) =>
    call<Output<'exportRouteFile'>>(queryPath(`/routes/${encodeURIComponent(routeId)}/file-export`, {
      format,
      route_revision_id: revision,
    }), { signal }),
  updateRouteObjectText: (routeId: string, body: UpdateRouteObjectText, command: EditorCommand) =>
    call<UpdatedRouteObjectText>(`/routes/${encodeURIComponent(routeId)}`, {
      ...command,
      method: 'PATCH',
      body,
      acceptsConfirmation: (value): value is UpdatedRouteObjectText => isTextConfirmation(value, routeId, body),
    }),
  preview: (body: RouteTrackPreviewRequest, options: EditorRequest) =>
    call<RouteTrackPreview>('/routing/calculate', { ...options, method: 'POST', body }),
  splitTrack: (trackId: string, body: SplitCommand, command: EditorCommand) =>
    call<SplitResult>(`/tracks/${encodeURIComponent(trackId)}/split`, { ...command, method: 'POST', body }),
  mergeTracks: (routeId: string, body: MergeCommand, command: EditorCommand) =>
    call<MergeResult>(`/routes/${encodeURIComponent(routeId)}/merge`, {
      ...command,
      method: 'POST',
      body,
      acceptsConfirmation: (value): value is MergeResult => isMergeConfirmation(value, routeId, body.route_revision_id),
    }),
  previewReorder: (routeId: string, body: ReorderCommand, options: EditorRequest) =>
    call<ReorderPreview>(`/routes/${encodeURIComponent(routeId)}/reorder/preview`, { ...options, method: 'POST', body }),
  reorderPoints: (routeId: string, body: ReorderCommand, command: EditorCommand) =>
    call<ReadableRouteDraft>(`/routes/${encodeURIComponent(routeId)}/reorder`, {
      ...command,
      method: 'POST',
      body,
      changesOverview: mappedRoute,
    }),
  previewTrackDeletion: (routeId: string, trackId: string, revisionId: string, signal?: AbortSignal) =>
    call<TrackDeletionPreview>(queryPath(`/routes/${encodeURIComponent(routeId)}/tracks/${encodeURIComponent(trackId)}/deletion-preview`, {
      route_revision_id: revisionId,
    }), { signal }),
  deleteRouteTrack: (routeId: string, body: TrackDeletionCommand, command: EditorCommand) =>
    call<ReadableRouteDraft>(`/routes/${encodeURIComponent(routeId)}/delete-track`, {
      ...command,
      method: 'POST',
      body,
      acceptsConfirmation: (value): value is ReadableRouteDraft => isRouteEditConfirmation(value, routeId, body.route_revision_id)
        && value.tracks.every(track => track.track_id !== body.track_id),
      changesOverview: true,
    }),
  connectRouteGap: (routeId: string, body: ConnectRouteGapCommand, command: EditorCommand) =>
    call<ReadableRouteDraft>(`/routes/${encodeURIComponent(routeId)}/connect-gap`, {
      ...command,
      method: 'POST',
      body,
      acceptsConfirmation: (value): value is ReadableRouteDraft => isRouteEditConfirmation(value, routeId, body.route_revision_id)
        && value.tracks.some(track => track.start_point_id === body.start_point_id && track.end_point_id === body.end_point_id),
      changesOverview: true,
    }),
  recalculateRouteElevation: (routeId: string, body: RouteElevationCommand, command: EditorCommand) =>
    call<ReadableRouteDraft>(`/routes/${encodeURIComponent(routeId)}/recalculate-elevation`, {
      ...command,
      method: 'POST',
      body,
      acceptsConfirmation: (value): value is ReadableRouteDraft => isRouteConfirmation(value, routeId),
    }),
  restoreRoute: (routeId: string, body: RestoreRouteDraft, command: EditorCommand) =>
    call<ReadableRouteDraft>(`/routes/${encodeURIComponent(routeId)}/restore`, {
      ...command,
      method: 'POST',
      body,
      changesOverview: true,
    }),
  listPoiCategories: (signal?: AbortSignal) => call<PoiCategories>('/poi-categories', { signal }),
  listPois: (query: PoiListQuery, signal?: AbortSignal) => call<PoiPage>(queryPath('/pois', query), { signal }),
  searchPois: (query: PoiSearchQuery, signal?: AbortSignal) =>
    call<Output<'searchPois'>>(queryPath('/pois/search', query), { signal }),
  searchTripPlaces: (tripId: string, query: operations['searchTripPlaces']['parameters']['query'], signal?: AbortSignal) =>
    call<Output<'searchTripPlaces'>>(queryPath(`/trips/${encodeURIComponent(tripId)}/place-search`, query), { signal }),
  readTripPlaceSearchPoi: (tripId: string, poiId: string, scope: operations['readTripPlaceSearchPoi']['parameters']['query']['scope'], signal?: AbortSignal) =>
    call<Output<'readTripPlaceSearchPoi'>>(queryPath(`/trips/${encodeURIComponent(tripId)}/place-search/pois/${encodeURIComponent(poiId)}`, { scope }), { signal }),
  checkPoiDuplicates: (body: Input<'checkPoiDuplicates'>, options: EditorRequest) =>
    call<PoiDuplicateCheck>('/pois/duplicate-check', { ...options, method: 'POST', body }),
  attachPoi: (tripId: string, poiId: string, command: EditorCommand, review?: Input<'attachExistingPoi'>) =>
    call<undefined>(`/trips/${encodeURIComponent(tripId)}/pois/${encodeURIComponent(poiId)}`, { ...command, method: 'PUT', body: review }),
  previewPoiReplacement: (tripId: string, body: PoiReplacementPair, request: EditorRequest) =>
    call<PoiReplacementPreview>(`/trips/${encodeURIComponent(tripId)}/poi-replacements/preview`, { ...request, method: 'POST', body }),
  replaceTripPoi: (tripId: string, body: Input<'replaceTripPoi'>, command: EditorCommand) =>
    call<PoiReplacementResult>(`/trips/${encodeURIComponent(tripId)}/poi-replacements`, { ...command, method: 'POST', body }),
  undoTripPoiReplacement: (tripId: string, operationId: string, command: EditorCommand) =>
    call<PoiReplacementResult>(`/trips/${encodeURIComponent(tripId)}/poi-replacements/${encodeURIComponent(operationId)}/undo`, { ...command, method: 'POST' }),
  getPoi: (poiId: string, signal?: AbortSignal, scope?: NonNullable<operations['getPoi']['parameters']['query']>['scope']) =>
    call<Poi>(queryPath(`/pois/${encodeURIComponent(poiId)}`, { scope }), { signal }),
  createPoi: (body: CreatePoiRequest, command: EditorCommand) => call<Poi>('/pois', { ...command, method: 'POST', body }),
};
