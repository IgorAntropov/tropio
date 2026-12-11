import {
  computed,
  ref,
  shallowRef,
} from 'vue';
import {
  editorApi,
  EditorResponseError,
  routeMediaApi,
} from '@fsd/shared/api';
import type {
  EditorCommand,
  MergeCommand,
  MergeResult,
  Position,
  ReadableRouteDraft,
  ReorderCommand,
  RouteDraft,
  RoutePoint,
  RouteTrackPreview,
  Track,
  UpdateRouteObjectText,
} from '@fsd/shared/api';
import type { ImageUpload } from '@fsd/shared/image-file';
import {
  describeEditorError,
  editorProblemCode,
  routeErrorState,
} from './editor-errors';
import {
  addPoint,
  applyPreview,
  applySavedText,
  draftType,
  emptyRoute,
  fromServer,
  isRoutableTrack,
  movePoint,
  removePoint,
  routeGaps,
  routeTextChanges,
  samePosition,
  toReplaceCommand,
  updateTrack,
} from './route-draft';
import type {
  BuildMode,
  TrackPatch,
  TransportMode,
  WorkingRoute,
} from './route-draft';

export type EditMode = 'view' | 'draw' | 'move' | 'split' | 'poi';
export type EditSelection = { type: 'point' | 'track'; id: string };
type Status = 'idle' | 'saving' | 'saved' | 'offline' | 'conflict' | 'error';
type PreviewPlan = { route: WorkingRoute; remaining: number[]; movingPoint?: boolean };
type OfferedPreview = { result: RouteTrackPreview; plan: PreviewPlan; index: number };
type TextTarget = UpdateRouteObjectText['target'];
type RetryAction = {
  run: () => Promise<void>;
  blocksEdit: boolean;
  textTarget?: TextTarget;
  photoTarget?: EditSelection;
  canDiscardTrackAttributes?: boolean;
};
type History = { previous: (string | null)[]; next: (string | null)[] };
type AppendingTracks = {
  indices: ReadonlyMap<string, number>;
  split?: { index: number; position: Position };
};
type EditCommandOptions = {
  textTarget?: TextTarget;
  photoTarget?: EditSelection;
  trackAttributes?: boolean;
  recover?: (error: unknown) => boolean;
  failed?: (error: unknown) => void;
};

export function trackNeedsElevation(track: Track): boolean {
  return track.status === 'ready' && !track.ferry
    && (track.transport_mode === 'foot' || track.transport_mode === 'bicycle' || track.transport_mode === 'car')
    && !track.elevation_profile?.profile.some(sample => Number.isFinite(sample.elevation_m));
}

export function useRouteEditor(routeId: () => string, csrf: () => string, refreshCsrf?: (signal: AbortSignal) => Promise<string>) {
  const saved = shallowRef<ReadableRouteDraft | null>(null);
  const working = shallowRef<WorkingRoute>(emptyRoute);
  const mode = ref<EditMode>('view');
  const selection = shallowRef<EditSelection | null>(null);
  const editing = ref(false);
  const readonlyRoute = ref(false);
  const buildMode = ref<BuildMode>('automatic');
  const transportMode = ref<TransportMode>('car');
  const status = ref<Status>('idle');
  const issue = ref<string | null>(null);
  const busy = ref(false);
  const changed = ref(false);
  const signInRequired = ref(false);
  const preview = shallowRef<OfferedPreview | null>(null);
  const retryAction = shallowRef<RetryAction | null>(null);
  const history = shallowRef<History>({ previous: [], next: [] });
  const appendingTracks = shallowRef<AppendingTracks>();
  const savedTrackKeys = shallowRef<ReadonlyMap<string, string>>(new Map());
  const serverVersion = shallowRef<WorkingRoute | null>(null);
  const localVersion = shallowRef<WorkingRoute | null>(null);
  const reviewingLocal = ref(false);
  const comparison = ref<'idle' | 'loading' | 'error' | 'ready'>('idle');
  const comparisonError = ref<string | null>(null);
  let compareRequest: AbortController | null = null;
  let checkpoint: { route: WorkingRoute; changed: boolean; status: Status } | null = null;
  let routeRequest = new AbortController();

  const visible = computed(() => reviewingLocal.value && localVersion.value ? localVersion.value : working.value);
  const pendingSplitTrackIds = computed(() => appendingTracks.value?.indices ?? new Map<string, number>());
  const draft = computed(() => ({
    ...visible.value,
    trip_type: changed.value || reviewingLocal.value ? draftType(visible.value) : (saved.value?.trip_type ?? draftType(visible.value)),
  }));
  const readOnly = computed(() => readonlyRoute.value || reviewingLocal.value);
  const canEdit = computed(() => !readOnly.value && !busy.value && !preview.value && !retryAction.value?.blocksEdit && status.value !== 'conflict');
  const geometryLocked = computed(() => working.value.tracks.some(track => !isRoutableTrack(track)));
  const hasGaps = computed(() => routeGaps(working.value).length > 0);
  const canUndo = computed(() => canEdit.value && !changed.value && history.value.previous.length > 0);
  const canRedo = computed(() => canEdit.value && !changed.value && history.value.next.length > 0);
  const photoSource = computed(() => {
    const route = saved.value;
    const selected = selection.value;
    if (!route?.route_revision_id || route.route_id !== routeId() || !selected || readOnly.value) {
      return;
    }
    const exists = selected.type === 'point'
      ? route.points.some(point => point.point_id === selected.id)
      : route.tracks.some(track => track.track_id === selected.id);
    if (exists) {
      return { routeId: route.route_id, revisionId: route.route_revision_id };
    }
  });
  const canAddPhoto = computed(() => Boolean(photoSource.value && canEdit.value && !changed.value));
  const canEditTrackAttributes = computed(() => {
    const selected = selection.value;
    return selected?.type === 'track' && Boolean(photoSource.value)
      && canSaveCompact({ kind: 'track', id: selected.id });
  });
  const canRetryPhoto = computed(() => {
    const target = retryAction.value?.photoTarget;
    return Boolean(target && target.id === selection.value?.id && target.type === selection.value.type);
  });
  const canDiscardTrackAttributes = computed(() => !busy.value && retryAction.value?.canDiscardTrackAttributes === true);
  function availableAlternatives(item: OfferedPreview) {
    const track = item.plan.route.tracks[item.index];
    const finish = item.plan.route.points.at(-1);
    const canExtend = !item.plan.movingPoint && finish?.point_id === track?.end_point_id && !finish?.poi_id;
    return item.result.alternatives.filter(option => !option.connection || canExtend);
  }

  function canKeepUnbuilt(item: OfferedPreview) {
    const trackId = item.plan.route.tracks[item.index]?.track_id;
    return !item.plan.movingPoint && Boolean(saved.value?.tracks.some(track => track.track_id === trackId && !track.geometry_preserved));
  }

  const stagedPreview = computed(() => {
    const item = preview.value;
    if (!item) {
      return null;
    }
    const track = item.plan.route.tracks[item.index];
    const startIndex = item.plan.route.points.findIndex(point => point.point_id === track?.start_point_id);
    return {
      ...item.result,
      alternatives: availableAlternatives(item),
      canKeepUnbuilt: item.result.status === 'unavailable' && canKeepUnbuilt(item),
      label: `Точка ${startIndex + 1} → Точка ${startIndex + 2}`,
    };
  });
  const conflict = computed(() => status.value === 'conflict' || reviewingLocal.value
    ? {
        status: comparison.value,
        server: serverVersion.value,
        local: (reviewingLocal.value ? localVersion.value : null) ?? working.value,
        error: comparisonError.value,
      }
    : null);

  function resetDraft(route: RouteDraft | null) {
    readonlyRoute.value = route?.availability === 'geometry_restricted';
    saved.value = route?.availability === 'available' ? route : null;
    working.value = saved.value ? fromServer(saved.value) : emptyRoute;
    changed.value = false;
    signInRequired.value = false;
    issue.value = readonlyRoute.value ? 'Доступ к геометрии ограничен. Связанные координаты скрыты.' : null;
    status.value = saved.value?.route_revision_id ? 'saved' : 'idle';
    retryAction.value = null;
    appendingTracks.value = undefined;
    savedTrackKeys.value = new Map();
    preview.value = null;
    selection.value = null;
    checkpoint = null;
    editing.value = false;
    mode.value = 'view';
  }

  function closeEditor() {
    editing.value = false;
  }

  function rememberDraft() {
    checkpoint = { route: working.value, changed: changed.value, status: status.value };
  }

  function finishPositionEdit() {
    if (mode.value === 'move' || mode.value === 'split') {
      mode.value = 'view';
    }
  }

  function select(item: EditSelection, openDetails = true) {
    if (busy.value || mode.value === 'move' || mode.value === 'split') {
      return;
    }
    selection.value = item;
    editing.value = openDetails && !readOnly.value;
  }

  function setMode(next: EditMode) {
    if ((!canEdit.value && next !== 'view') || (geometryLocked.value && next !== 'view' && next !== 'poi')) {
      return;
    }
    mode.value = next;
    if (next !== 'draw' && appendingTracks.value) {
      appendingTracks.value.split = undefined;
    }
    if (next !== 'view') {
      closeEditor();
    }
  }

  function runFailure(error: unknown, retry?: RetryAction['run'],
    { textTarget, photoTarget, trackAttributes, unconfirmedTrackAttributes }: Pick<EditCommandOptions, 'textTarget' | 'photoTarget' | 'trackAttributes'>
      & { unconfirmedTrackAttributes?: boolean } = {}) {
    const code = editorProblemCode(error);
    signInRequired.value = code === 'SESSION_REQUIRED';
    issue.value = photoTarget && code === 'INVALID_REQUEST'
      ? 'Фото не сохранилось. Проверь файл и количество фото у объекта.'
      : describeEditorError(error);
    status.value = routeErrorState(error);
    if (code === 'ROUTE_GEOMETRY_RESTRICTED') {
      readonlyRoute.value = true;
      working.value = emptyRoute;
      saved.value = null;
      localVersion.value = null;
      serverVersion.value = null;
      newHead = null;
      preview.value = null;
      checkpoint = null;
      selection.value = null;
      editing.value = false;
      changed.value = false;
      reviewingLocal.value = false;
      mode.value = 'view';
    }
    const blocksEdit = status.value === 'offline' || signInRequired.value || code === 'CSRF_REJECTED'
      || (error instanceof EditorResponseError && error.status >= 500);
    const retryText = !!textTarget && changed.value && status.value === 'error';
    const pendingAttributes = !!trackAttributes && retryText;
    retryAction.value = retry && (blocksEdit || retryText)
      ? {
          run: retry,
          blocksEdit: blocksEdit || pendingAttributes,
          textTarget,
          photoTarget,
          canDiscardTrackAttributes: pendingAttributes && !blocksEdit && !unconfirmedTrackAttributes && error instanceof EditorResponseError
            && error.status >= 400 && error.status < 500,
        }
      : null;
    if (status.value === 'conflict') {
      serverVersion.value = null;
      comparison.value = 'idle';
    }
  }

  function applySaved(route: ReadableRouteDraft, revisionHistory: History): undefined {
    saved.value = route;
    working.value = fromServer(route);
    status.value = 'saved';
    signInRequired.value = false;
    issue.value = null;
    changed.value = false;
    retryAction.value = null;
    history.value = revisionHistory;
    checkpoint = null;
    if (selection.value && ![...route.points.map(point => point.point_id), ...route.tracks.map(track => track.track_id)]
      .includes(selection.value.id)) {
      selection.value = null;
    }
    finishPositionEdit();
  }

  function acceptImportedRoute(route: ReadableRouteDraft) {
    applySaved(route, { previous: [...history.value.previous, saved.value?.route_revision_id ?? null], next: [] });
  }

  async function requestWithSession<T>(send: (token: string) => Promise<T>, signal = routeRequest.signal): Promise<T> {
    signal.throwIfAborted();
    try {
      return await send(csrf());
    }
    catch (error) {
      if (editorProblemCode(error) !== 'CSRF_REJECTED' || !refreshCsrf) {
        throw error;
      }
      signal.throwIfAborted();
      const token = await refreshCsrf(signal);
      signal.throwIfAborted();
      return await send(token);
    }
  }

  async function execute<T>(
    command: (signal: AbortSignal) => Promise<T>,
    finish: (result: T) => (() => Promise<void>) | undefined,
    { textTarget, photoTarget, trackAttributes, recover, failed }: EditCommandOptions = {},
  ) {
    const { signal } = routeRequest;
    let unconfirmedTrackAttributes = false;
    const run = async () => {
      busy.value = true;
      status.value = 'saving';
      issue.value = null;
      retryAction.value = null;
      let continueEdit: (() => Promise<void>) | undefined;
      try {
        const result = await command(signal);
        if (!signal.aborted) {
          continueEdit = finish(result);
        }
      }
      catch (error) {
        if (!signal.aborted && !recover?.(error)) {
          if (trackAttributes && (!(error instanceof EditorResponseError) || error.status >= 500 || error.status === 408)) {
            unconfirmedTrackAttributes = true;
          }
          runFailure(error, run, {
            textTarget,
            photoTarget,
            trackAttributes,
            unconfirmedTrackAttributes,
          });
          failed?.(error);
        }
      }
      finally {
        if (!signal.aborted) {
          busy.value = false;
        }
      }
      if (continueEdit && !signal.aborted) {
        await continueEdit();
      }
    };
    await run();
  }

  async function save(next: WorkingRoute) {
    const id = routeId();
    const value = toReplaceCommand(next, saved.value);
    const key = crypto.randomUUID();
    const previous = [...history.value.previous, saved.value?.route_revision_id ?? null];
    const savedCount = saved.value?.tracks.length ?? 0;
    const indices = new Map(next.tracks.slice(savedCount).map((track, offset) => [track.track_id, savedCount + offset]));
    const { signal } = routeRequest;
    await execute(async (signal) => {
      const append: AppendingTracks = { indices };
      if (indices.size) {
        appendingTracks.value = append;
      }
      try {
        const route = await requestWithSession(token => editorApi.replaceRoute(id, value, { csrf: token, key, signal }), signal);
        return { route, append };
      }
      catch (error) {
        if (appendingTracks.value === append) {
          appendingTracks.value = undefined;
        }
        throw error;
      }
    }, ({ route, append }) => {
      if (appendingTracks.value === append) {
        appendingTracks.value = undefined;
      }
      applySaved(route, { previous, next: [] });
      if (route.route_id !== id) {
        return;
      }
      savedTrackKeys.value = new Map(Array.from(indices).flatMap(([localId, index]) => {
        const track = route.tracks[index];
        return track?.status === 'ready' ? [[track.track_id, localId]] : [];
      }));
      const intent = append.split;
      const target = intent && route.tracks[intent.index];
      if (!intent || target?.status !== 'ready') {
        return;
      }
      return async () => {
        if (!signal.aborted && mode.value === 'draw' && routeId() === id && saved.value === route) {
          await split(target.track_id, intent.position);
        }
      };
    }, { recover: cancelRejectedEdit });
  }

  async function saveText(confirmed: ReadableRouteDraft, body: UpdateRouteObjectText) {
    const key = crypto.randomUUID();
    const previous = [...history.value.previous, body.route_revision_id];
    await execute(signal => requestWithSession(
      token => editorApi.updateRouteObjectText(confirmed.route_id, body, { csrf: token, key, signal }), signal,
    ), result => applySaved(applySavedText(confirmed, result), { previous, next: [] }), {
      textTarget: body.target,
      trackAttributes: body.changes.difficulty !== undefined || body.changes.surface_override !== undefined,
    });
  }

  async function addPhoto(upload: ImageUpload) {
    const confirmed = saved.value;
    const selected = selection.value;
    const source = photoSource.value;
    if (!confirmed || !selected || !source || !canAddPhoto.value) {
      return;
    }
    const target = selected.type === 'point' ? { point_id: selected.id } : { track_id: selected.id };
    const key = crypto.randomUUID();
    const previous = [...history.value.previous, source.revisionId];
    await execute(signal => requestWithSession(
      token => routeMediaApi.add(source.routeId, { ...upload, ...target, route_revision_id: source.revisionId }, { csrf: token, key, signal }),
      signal,
    ), result => applySaved({ ...confirmed, route_revision_id: result.route_revision_id }, { previous, next: [] }), { photoTarget: selected });
  }

  async function advance(plan: PreviewPlan) {
    working.value = plan.route;
    const [index, ...remaining] = plan.remaining;
    if (index === undefined) {
      if (plan.route.tracks.length === 0 && !saved.value?.route_revision_id) {
        status.value = 'idle';
        issue.value = null;
        changed.value = plan.route.points.length > 0;
        finishPositionEdit();
        return;
      }
      await save(plan.route);
      return;
    }

    const track = plan.route.tracks[index];
    const start = plan.route.points.find(point => point.point_id === track?.start_point_id);
    const finish = plan.route.points.find(point => point.point_id === track?.end_point_id);
    if (!track || !isRoutableTrack(track) || !start || !finish) {
      return;
    }
    if (track.build_mode === 'straight') {
      await advance({ ...plan, remaining });
      return;
    }

    const { signal } = routeRequest;
    busy.value = true;
    status.value = 'saving';
    issue.value = null;
    retryAction.value = null;
    try {
      const from = start.requested_position ?? start.position;
      const to = finish.requested_position ?? finish.position;
      const result = await requestWithSession(token => editorApi.preview({
        from,
        to,
        build_mode: 'automatic',
        transport_mode: track.transport_mode,
      }, { csrf: token, signal }), signal);
      if (signal.aborted) {
        return;
      }
      signInRequired.value = false;
      if (result.status === 'available') {
        const startOnRoad = result.from.snapped;
        const finishOnRoad = result.to.snapped;
        if (!startOnRoad || !finishOnRoad || !result.geometry || !result.graph_version) {
          throw new EditorResponseError(503, { code: 'DEPENDENCY_UNAVAILABLE' });
        }
        if (samePosition(startOnRoad, start.position) && samePosition(finishOnRoad, finish.position)) {
          await advance({ ...plan, route: applyPreview(plan.route, index, result), remaining });
          return;
        }
      }
      preview.value = { result, index, plan: { ...plan, remaining } };
      status.value = 'idle';
    }
    catch (error) {
      if (!signal.aborted && !cancelRejectedEdit(error)) {
        runFailure(error, () => advance(plan));
        if (editorProblemCode(error) === 'DEPENDENCY_UNAVAILABLE') {
          issue.value = 'Не удалось построить трек по дорогам и тропам. Повтори расчёт.';
        }
      }
    }
    finally {
      if (!signal.aborted) {
        busy.value = false;
      }
    }
  }

  function canSaveCompact(target: TextTarget) {
    const failed = retryAction.value?.textTarget;
    return Boolean(saved.value?.route_revision_id && saved.value.route_id === routeId()
      && (!changed.value || (failed?.kind === target.kind && failed.id === target.id)));
  }

  async function updateDraft(next: WorkingRoute, candidates: number[] = [],
    { textTarget, movingPoint, compactOnly }: { textTarget?: TextTarget; movingPoint?: boolean; compactOnly?: boolean } = {}) {
    if (!canEdit.value || (geometryLocked.value && !textTarget && next.points.length > 0)) {
      return;
    }
    const confirmed = saved.value;
    const revision = confirmed?.route_revision_id;
    const changes = textTarget && confirmed && canSaveCompact(textTarget)
      ? routeTextChanges(confirmed, next, textTarget)
      : null;
    if (compactOnly && !changes) {
      issue.value = 'Сначала сохрани текущие правки маршрута.';
      return;
    }
    rememberDraft();
    closeEditor();
    if (changes && textTarget && confirmed && revision) {
      if (Object.keys(changes).length) {
        changed.value = true;
        working.value = next;
        await saveText(confirmed, { route_revision_id: revision, target: textTarget, changes });
      }
      else if (changed.value) {
        applySaved(confirmed, history.value);
      }
      return;
    }
    if (geometryLocked.value && next.points.length > 0) {
      return;
    }
    retryAction.value = null;
    changed.value = true;
    const indices = [...new Set(candidates)].filter(index => index >= 0 && index < next.tracks.length);
    await advance({ route: next, remaining: indices, movingPoint });
  }

  async function add(position: Position) {
    if (working.value.points.at(-1) && samePosition(working.value.points.at(-1)!.position, position)) {
      return;
    }
    const next = addPoint(working.value, position, crypto.randomUUID(), crypto.randomUUID(), buildMode.value, transportMode.value);
    await updateDraft(next, [next.tracks.length - 1]);
  }

  async function updatePoint(input: { id: string; position: Position; name: string; description: string; schedule?: RoutePoint['schedule'] | null }) {
    const before = working.value.points.find(point => point.point_id === input.id);
    if (!before) {
      return;
    }
    const moved = !samePosition(before.position, input.position);
    const next = moved ? movePoint(working.value, input.id, input.position) : working.value;
    const candidates = moved
      ? next.tracks.flatMap((track, index) =>
          track.start_point_id === input.id || track.end_point_id === input.id ? [index] : [],
        )
      : [];
    await updateDraft({
      ...next,
      points: next.points.map(point => point.point_id === input.id
        ? {
            ...point,
            name: input.name,
            description: input.description,
            ...(input.schedule === undefined ? {} : { schedule: input.schedule }),
          }
        : point),
    }, candidates, moved ? { movingPoint: true } : { textTarget: { kind: 'point', id: input.id } });
  }

  async function move(id: string, coordinate: Position) {
    const point = working.value.points.find(point => point.point_id === id);
    if (!point || point.poi_id) {
      return;
    }
    if (samePosition(point.position, coordinate)) {
      finishPositionEdit();
      return;
    }
    await updatePoint({
      id,
      position: coordinate,
      name: point.name ?? '',
      description: point.description ?? '',
    });
  }

  async function changeTrack(input: TrackPatch & { id: string; rebuildPreservedGeometry?: boolean }) {
    const index = working.value.tracks.findIndex(track => track.track_id === input.id);
    const track = working.value.tracks[index];
    if (!track) {
      return;
    }
    const { id, rebuildPreservedGeometry, ...patch } = input;
    const rebuild = Boolean(rebuildPreservedGeometry && track.geometry_preserved);
    const changedSettings = track.build_mode !== input.build_mode || track.transport_mode !== input.transport_mode;
    const changesGeometry = rebuild || (changedSettings && !track.geometry_preserved);
    const target = { kind: 'track', id } as const;
    const pending = changed.value && saved.value ? routeTextChanges(saved.value, working.value, target) : null;
    const changesAttributes = patch.difficulty !== undefined || patch.surface_override !== undefined
      || pending?.difficulty !== undefined || pending?.surface_override !== undefined;
    if (changesAttributes && (changedSettings || rebuild)) {
      issue.value = 'Сначала сохрани сложность и покрытие. Затем измени параметры построения.';
      return;
    }
    await updateDraft(updateTrack(working.value, id, patch, rebuild), changesGeometry ? [index] : [],
      changedSettings || rebuild ? undefined : { textTarget: target, compactOnly: changesAttributes });
  }

  async function dropPoint(id: string) {
    const trackId = crypto.randomUUID();
    const next = removePoint(working.value, id, trackId);
    if (next === working.value) {
      return;
    }
    await updateDraft(next, [next.tracks.findIndex(track => track.track_id === trackId)]);
  }

  async function clearRoute() {
    if (!canEdit.value || !working.value.points.length) {
      return;
    }
    await updateDraft(emptyRoute);
  }

  async function split(trackId: string, position: Position) {
    const revision = saved.value?.route_revision_id;
    if (!canEdit.value || geometryLocked.value || !revision || changed.value) {
      return;
    }
    const key = crypto.randomUUID();
    const { signal } = routeRequest;
    rememberDraft();
    changed.value = true;
    const pending = { route_id: routeId(), route_revision_id: revision, split_position: position };
    let splitRevision: string | undefined;
    await execute(async (signal) => {
      if (!splitRevision) {
        const result = await requestWithSession(token => editorApi.splitTrack(trackId, pending, { csrf: token, key, signal }), signal);
        splitRevision = result.route_revision_id;
      }
      signal.throwIfAborted();
      const response = await editorApi.getRoute(pending.route_id, signal);
      if (response.availability !== 'available') {
        throw new EditorResponseError(422, { code: 'ROUTE_GEOMETRY_RESTRICTED' });
      }
      return response;
    }, (route) => {
      const wasRevised = route.route_revision_id !== splitRevision;
      applySaved(route, { previous: wasRevised ? [] : [...history.value.previous, revision], next: [] });
      if (wasRevised) {
        issue.value = 'Маршрут обновился после деления. Открыта актуальная версия.';
      }
    }, { recover: error => !splitRevision && cancelRejectedEdit(error) });
    if (!signal.aborted && status.value === 'error' && !retryAction.value && !splitRevision) {
      changed.value = false;
    }
  }

  async function mergeTracks(input: MergeCommand) {
    const revision = saved.value?.route_revision_id;
    if (!canEdit.value || geometryLocked.value || !revision || revision !== input.route_revision_id || changed.value) {
      return;
    }
    const id = routeId();
    const key = crypto.randomUUID();
    const { signal } = routeRequest;
    rememberDraft();
    changed.value = true;
    let merged: MergeResult | undefined;
    await execute(async (signal) => {
      const result = merged ?? await requestWithSession(token => editorApi.mergeTracks(id, input, { csrf: token, key, signal }), signal);
      merged = result;
      signal.throwIfAborted();
      const response = await editorApi.getRoute(id, signal);
      if (response.availability !== 'available') {
        throw new EditorResponseError(422, { code: 'ROUTE_GEOMETRY_RESTRICTED' });
      }
      if (response.route_revision_id === result.route_revision_id && !response.tracks.some(track => track.track_id === result.track_id)) {
        throw new EditorResponseError(503, { code: 'DEPENDENCY_UNAVAILABLE' });
      }
      return { route: response, result };
    }, ({ route, result }) => {
      const wasRevised = route.route_revision_id !== result.route_revision_id;
      applySaved(route, { previous: wasRevised ? [] : [...history.value.previous, revision], next: [] });
      if (wasRevised) {
        issue.value = 'Маршрут обновился после объединения. Открыта актуальная версия.';
      }
      else {
        selection.value = { type: 'track', id: result.track_id };
      }
    }, { recover: error => !merged && cancelRejectedEdit(error) });
    if (!signal.aborted && status.value === 'error' && !retryAction.value && !merged) {
      changed.value = false;
    }
  }

  async function editRevision(
    send: (id: string, revision: string, command: EditorCommand) => Promise<ReadableRouteDraft>,
    actions: { accepted?: (route: ReadableRouteDraft) => void; rejected?: (error: unknown) => void } = {},
  ) {
    const revision = saved.value?.route_revision_id;
    if (!canEdit.value || !revision || changed.value) {
      return;
    }
    const id = routeId();
    const key = crypto.randomUUID();
    const previous = [...history.value.previous, revision];
    rememberDraft();
    changed.value = true;
    await execute(signal => requestWithSession(token => send(id, revision, { csrf: token, key, signal }), signal),
      (route) => {
        actions.accepted?.(route);
        return applySaved(route, route.route_revision_id === revision ? history.value : { previous, next: [] });
      }, {
        recover(error) {
          if (cancelRejectedEdit(error)) {
            if (actions.rejected) {
              issue.value = null;
              actions.rejected(error);
            }
            return true;
          }
          return false;
        },
        failed(error) {
          if (!retryAction.value) {
            changed.value = false;
            checkpoint = null;
            actions.rejected?.(error);
          }
        },
      });
  }

  async function reorderPoints(input: ReorderCommand, rejected: (error: unknown) => void) {
    if (hasGaps.value || saved.value?.route_revision_id !== input.route_revision_id) {
      return;
    }
    await editRevision((id, _, command) => editorApi.reorderPoints(id, input, command), { rejected });
  }

  async function recalculateElevation(expectedRevision: string, accepted: (route: ReadableRouteDraft) => void) {
    const route = saved.value;
    if (!route || route.route_id !== routeId() || route.route_revision_id !== expectedRevision || !route.tracks.some(trackNeedsElevation)) {
      return;
    }
    await editRevision((id, revision, command) => editorApi.recalculateRouteElevation(
      id, { route_revision_id: revision }, command,
    ), { accepted });
  }

  async function deleteTrack(trackId: string, expectedRevision: string) {
    if (saved.value?.route_revision_id !== expectedRevision) {
      issue.value = 'Маршрут изменился. Открой подтверждение удаления заново.';
      return;
    }
    if (!canEdit.value || changed.value || !working.value.tracks.some(track => track.track_id === trackId)) {
      return;
    }
    closeEditor();
    await editRevision((id, revision, command) => editorApi.deleteRouteTrack(id, {
      route_revision_id: revision,
      track_id: trackId,
    }, command));
  }

  async function connectGap(startId: string, endId: string, mode: BuildMode, transport: TransportMode) {
    if (!routeGaps(working.value).some(pair => pair.startPointId === startId && pair.endPointId === endId)) {
      return;
    }
    await editRevision((id, revision, command) => editorApi.connectRouteGap(id, {
      route_revision_id: revision,
      start_point_id: startId,
      end_point_id: endId,
      build_mode: mode,
      transport_mode: transport,
    }, command));
  }

  function requestMapSplit(trackId: string, position: Position) {
    if (mode.value !== 'draw') {
      return;
    }
    const pending = appendingTracks.value;
    const index = pending?.indices.get(savedTrackKeys.value.get(trackId) ?? trackId);
    if (pending && index !== undefined) {
      pending.split ??= { index, position };
      return;
    }
    if (saved.value?.tracks.some(track => track.track_id === trackId && track.status === 'ready')) {
      return split(trackId, position);
    }
  }

  async function reverse(direction: 'undo' | 'redo') {
    if (direction === 'undo' ? !canUndo.value : !canRedo.value) {
      return;
    }
    const { previous, next } = history.value;
    const target = direction === 'undo' ? previous.at(-1) : next.at(-1);
    if (target === undefined) {
      return;
    }
    const current = saved.value?.route_revision_id ?? null;
    const id = routeId();
    const key = crypto.randomUUID();
    rememberDraft();
    changed.value = true;
    await execute(signal => requestWithSession(token => target === null
      ? editorApi.replaceRoute(id, toReplaceCommand(emptyRoute, saved.value), { csrf: token, key, signal })
      : editorApi.restoreRoute(id, { route_revision_id: current, target_revision_id: target }, { csrf: token, key, signal }), signal),
    route => applySaved(route, direction === 'undo'
      ? { previous: previous.slice(0, -1), next: [...next, current] }
      : { previous: [...previous, current], next: next.slice(0, -1) }), {
      recover: cancelRejectedEdit,
      failed() {
        if (!retryAction.value) {
          changed.value = false;
          checkpoint = null;
        }
      },
    });
  }

  async function acceptPreview() {
    const item = preview.value;
    if (!item) {
      return;
    }
    if (item.result.status === 'unavailable' && !canKeepUnbuilt(item)) {
      return;
    }
    preview.value = null;
    await advance({ ...item.plan, route: applyPreview(item.plan.route, item.index, item.result) });
  }

  async function chooseAlternative(index: number) {
    const item = preview.value;
    const option = item && availableAlternatives(item)[index];
    if (!item || !option) {
      return;
    }
    const { route, remaining } = item.plan;
    const track = route.tracks[item.index];
    if (!track) {
      return;
    }
    preview.value = null;
    if (option.connection === 'snapped_finish' && item.result.to.snapped && track.end_point_id === route.points.at(-1)?.point_id) {
      const withRoadEnd = movePoint(route, track.end_point_id, item.result.to.snapped);
      const connected = addPoint(withRoadEnd, item.result.to.requested, crypto.randomUUID(), crypto.randomUUID(),
        option.build_mode, option.transport_mode);
      await advance({ ...item.plan, route: connected, remaining: [item.index, item.index + 1, ...remaining] });
      return;
    }
    const replaced = updateTrack(route, track.track_id, { ...track, build_mode: option.build_mode, transport_mode: option.transport_mode });
    await advance({ ...item.plan, route: replaced, remaining: [item.index, ...remaining] });
  }

  function cancelPreview() {
    preview.value = null;
    if (checkpoint) {
      working.value = checkpoint.route;
      changed.value = checkpoint.changed;
      status.value = checkpoint.status;
      checkpoint = null;
    }
    finishPositionEdit();
  }

  function discardTrackAttributes() {
    if (!canDiscardTrackAttributes.value) {
      return;
    }
    retryAction.value = null;
    issue.value = null;
    cancelPreview();
    closeEditor();
  }

  function cancelRejectedEdit(error: unknown): boolean {
    if (!checkpoint || !(error instanceof EditorResponseError) || error.status !== 422
      || error.code === 'ROUTE_GEOMETRY_RESTRICTED') {
      return false;
    }
    cancelPreview();
    issue.value = `Действие отменено. ${describeEditorError(error)}`;
    return true;
  }

  async function retry() {
    if (busy.value) {
      return;
    }
    if (retryAction.value) {
      await retryAction.value.run();
    }
    else if (changed.value && status.value === 'error' && !readOnly.value) {
      const pending = working.value.tracks.flatMap((track, index) => track.status ? [] : [index]);
      await advance({ route: working.value, remaining: pending });
    }
  }

  async function loadServer() {
    compareRequest?.abort();
    const request = new AbortController();
    compareRequest = request;
    comparison.value = 'loading';
    comparisonError.value = null;
    try {
      const result = await editorApi.getRoute(routeId(), request.signal);
      if (request.signal.aborted) {
        return;
      }
      if (result.availability === 'geometry_restricted') {
        runFailure(new EditorResponseError(422, { code: 'ROUTE_GEOMETRY_RESTRICTED' }));
        return;
      }
      newHead = result;
      serverVersion.value = fromServer(result);
      comparison.value = 'ready';
    }
    catch (error) {
      if (request.signal.aborted) {
        return;
      }
      comparisonError.value = describeEditorError(error);
      comparison.value = 'error';
    }
  }

  let newHead: ReadableRouteDraft | null = null;

  function cancelServer() {
    compareRequest?.abort();
    comparison.value = 'idle';
  }

  function useServer() {
    if (reviewingLocal.value) {
      reviewingLocal.value = false;
      return;
    }
    if (!newHead) {
      return;
    }
    localVersion.value = working.value;
    history.value = { previous: [], next: [] };
    resetDraft(newHead);
  }

  function keepLocal() {
    if (status.value === 'conflict') {
      cancelServer();
      return;
    }
    if (localVersion.value) {
      reviewingLocal.value = true;
      editing.value = false;
    }
  }

  function dispose() {
    routeRequest.abort();
    compareRequest?.abort();
  }

  function resetRoute() {
    dispose();
    routeRequest = new AbortController();
    compareRequest = null;
    newHead = null;
    serverVersion.value = null;
    localVersion.value = null;
    reviewingLocal.value = false;
    comparison.value = 'idle';
    comparisonError.value = null;
    history.value = { previous: [], next: [] };
    busy.value = false;
    buildMode.value = 'automatic';
    transportMode.value = 'car';
    resetDraft(null);
  }

  return {
    draft,
    confirmedRoute: computed(() => saved.value),
    mode,
    selection,
    editing,
    status,
    issue,
    busy,
    changed,
    readOnly,
    buildMode,
    transportMode,
    canEdit,
    geometryLocked,
    hasGaps,
    canUndo,
    canRedo,
    photoSource,
    canAddPhoto,
    canEditTrackAttributes,
    canDiscardTrackAttributes,
    canRetryPhoto,
    pendingSplitTrackIds,
    savedTrackKeys,
    localVersion,
    reviewingLocal,
    signInRequired,
    preview: stagedPreview,
    conflict,
    resetDraft,
    resetRoute,
    add,
    select,
    setMode,
    closeEditor,
    updatePoint,
    changeTrack,
    addPhoto,
    move,
    dropPoint,
    deleteTrack,
    connectGap,
    clearRoute,
    recalculateElevation,
    split,
    mergeTracks,
    reorderPoints,
    acceptImportedRoute,
    requestMapSplit,
    requestWithSession,
    undo: () => reverse('undo'),
    redo: () => reverse('redo'),
    retry,
    acceptPreview,
    chooseAlternative,
    cancelPreview,
    discardTrackAttributes,
    loadServer,
    cancelServer,
    useServer,
    keepLocal,
    dispose,
  };
}
