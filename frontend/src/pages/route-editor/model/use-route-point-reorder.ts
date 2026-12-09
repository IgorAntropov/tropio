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
  ReadableRouteDraft,
  ReorderCommand,
  ReorderPreview,
  RouteMediaItem,
  RoutePoint,
} from '@fsd/shared/api';
import {
  describeEditorError,
  editorProblemCode,
} from '@fsd/features/edit-route';
import {
  isReorderTrackTextValid,
  reorderPhotoLimit,
} from '@fsd/widgets/route-editor';
import type {
  EditorBuildMode,
  EditorPointReorderModel,
  EditorTransportMode,
  ReorderPanelPatch,
} from '@fsd/widgets/route-editor';
import {
  planRouteReorder,
  routePair,
} from './route-reorder-plan';

type Source = { route: ReadableRouteDraft; firstDay: boolean; defaults: { transportMode: EditorTransportMode; buildMode: EditorBuildMode } };
type Options = {
  request: (send: (csrf: string) => Promise<ReorderPreview>, signal: AbortSignal) => Promise<ReorderPreview>;
  save: (command: ReorderCommand, rejected: (error: unknown) => void) => Promise<void>;
  reload: () => void;
  saving: () => boolean;
  canEdit: () => boolean;
};

const dateFormat = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeZone: 'UTC' });

function gathering(point: RoutePoint, label: string) {
  const schedule = point.schedule;
  if (!schedule) {
    return `${label} · без точного времени`;
  }
  const date = schedule.local_date ? `${dateFormat.format(new Date(schedule.local_date))}, ` : '';
  return `${label} · ${date}${schedule.local_time.slice(0, 5)}`;
}

export function useRoutePointReorder(options: Options) {
  const source = shallowRef<Source>();
  const pointIds = ref<string[]>([]);
  const changes = shallowRef<Record<string, ReorderPanelPatch>>({});
  const transfers = shallowRef(new Map<string, string>());
  const media = shallowRef<readonly RouteMediaItem[]>([]);
  const mediaPending = ref(false);
  const mediaIssue = ref('');
  const pending = ref(false);
  const issue = ref('');
  const failedConnection = ref<string>();
  const preview = shallowRef<ReorderPreview>();
  let mediaRequest: AbortController | undefined;
  let previewRequest: AbortController | undefined;

  const dirty = computed(() => source.value?.route.points.some((point, index) => point.point_id !== pointIds.value[index]) ?? false);
  const labels = computed(() => new Map(source.value?.route.points.map((point, index) => [point.point_id, point.name || `Точка ${index + 1}`])));
  const label = (id: string) => labels.value.get(id) ?? '';
  const legLabel = (start: string, end: string) => `${label(start)} → ${label(end)}`;
  const plan = computed(() => source.value && planRouteReorder(pointIds.value, source.value.route.tracks, source.value.defaults));
  const albums = computed(() => {
    const result = new Map<string, { id: string; href: string }[]>();
    for (const photo of media.value) {
      if (photo.source === 'track') {
        const album = result.get(photo.object_id) ?? [];
        album.push({ id: photo.id, href: photo.href });
        result.set(photo.object_id, album);
      }
    }
    return result;
  });
  const sources = computed(() => (plan.value?.disappearing ?? []).map(track => ({
    id: track.track_id,
    label: legLabel(track.start_point_id, track.end_point_id),
    name: track.name,
    description: track.description,
    photos: albums.value.get(track.track_id) ?? [],
    targetId: transfers.value.get(track.track_id),
  })).filter(track => track.name || track.description || track.photos.length));
  const connections = computed(() => (plan.value?.connections ?? []).map((leg) => {
    const assigned = sources.value.filter(source => source.targetId === leg.id);
    const patch = changes.value[leg.id];
    return {
      ...leg,
      ...patch,
      label: legLabel(leg.start, leg.end),
      sourceIds: assigned.map(source => source.id),
      photoCount: assigned.reduce((count, source) => count + source.photos.length, 0),
    };
  }));
  const command = computed<ReorderCommand | undefined>(() => {
    const revision = source.value?.route.route_revision_id;
    if (!revision || !dirty.value || mediaPending.value || mediaIssue.value) {
      return;
    }
    const newConnections: ReorderCommand['connections'] = [];
    for (const leg of connections.value) {
      if (!leg.buildMode || !leg.transportMode || (leg.photoCount > reorderPhotoLimit && !leg.mediaIds)
        || !isReorderTrackTextValid(leg.name ?? '', 120) || !isReorderTrackTextValid(leg.description ?? '', 4000)) {
        return;
      }
      newConnections.push({
        start_point_id: leg.start,
        end_point_id: leg.end,
        build_mode: leg.buildMode,
        transport_mode: leg.transportMode,
        ...(leg.sourceIds.length
          ? {
              source_track_ids: [...leg.sourceIds],
              ...(leg.photoCount > reorderPhotoLimit ? { media_ids: [...leg.mediaIds!] } : {}),
              name: leg.name?.trim(),
              description: leg.description?.trim(),
            }
          : {}),
      });
    }
    return { route_revision_id: revision, point_ids: [...pointIds.value], connections: newConnections };
  });
  const model = computed<EditorPointReorderModel | undefined>(() => {
    const current = source.value;
    if (!current) {
      return;
    }
    const before = current.route.points[0];
    const after = current.firstDay && current.route.points.find(point => point.point_id === pointIds.value[0]);
    const canPreview = Boolean(command.value && options.canEdit() && !pending.value && !options.saving());
    return {
      points: pointIds.value.map(id => ({ id, label: label(id) })),
      connections: connections.value,
      sources: sources.value,
      gathering: before && after && before !== after
        ? {
            before: gathering(before, label(before.point_id)),
            after: gathering(after, label(after.point_id)),
          }
        : undefined,
      mediaPending: mediaPending.value,
      dirty: dirty.value,
      mediaIssue: mediaIssue.value,
      issue: issue.value,
      pending: pending.value,
      saving: options.saving(),
      canPreview,
      canSave: canPreview && Boolean(preview.value?.geometry_fingerprint),
      failedConnection: failedConnection.value,
    };
  });

  function invalidate() {
    previewRequest?.abort();
    preview.value = undefined;
    pending.value = false;
    issue.value = '';
    failedConnection.value = undefined;
  }

  function close() {
    mediaRequest?.abort();
    invalidate();
    source.value = undefined;
    media.value = [];
    mediaPending.value = false;
    mediaIssue.value = '';
  }

  function reject(error: unknown) {
    if (reloadIfChanged(error)) {
      return;
    }
    preview.value = undefined;
    if (editorProblemCode(error) === 'ROUTE_REORDER_PREVIEW_CHANGED') {
      issue.value = 'Геометрия соединений изменилась. Рассчитай предпросмотр заново.';
      return;
    }
    const details = error instanceof EditorResponseError ? error.routeConnection : undefined;
    if (details) {
      const messages = {
        coincident_points: 'Точки слишком близко друг к другу. Поменяй порядок.',
        snap_required: 'Для дорожного соединения нужно сместить точку. Выбери другой транспорт или способ построения.',
        unavailable: 'Не удалось построить соединение. Выбери другой транспорт или способ построения.',
      };
      failedConnection.value = routePair(details.start_point_id, details.end_point_id);
      issue.value = `${legLabel(details.start_point_id, details.end_point_id)}. ${messages[details.reason]}`;
      return;
    }
    issue.value = describeEditorError(error);
  }

  function reloadIfChanged(error: unknown) {
    if (!['ROUTE_REVISION_CONFLICT', 'ROUTE_GEOMETRY_RESTRICTED', 'NOT_FOUND'].includes(editorProblemCode(error))) {
      return false;
    }
    close();
    options.reload();
    return true;
  }

  async function loadMedia() {
    const route = source.value?.route;
    if (!route?.route_revision_id) {
      return;
    }
    mediaRequest?.abort();
    const { signal } = mediaRequest = new AbortController();
    mediaPending.value = true;
    mediaIssue.value = '';
    try {
      const result = await routeMediaApi.list(route.route_id, route.route_revision_id, signal);
      if (!signal.aborted) {
        media.value = result.items;
      }
    }
    catch (error) {
      if (!signal.aborted && !reloadIfChanged(error)) {
        mediaIssue.value = `Не удалось загрузить фото треков. ${describeEditorError(error)}`;
      }
    }
    finally {
      if (!signal.aborted) {
        mediaPending.value = false;
      }
    }
  }

  function open(input: Source) {
    close();
    source.value = input;
    pointIds.value = input.route.points.map(point => point.point_id);
    changes.value = {};
    transfers.value = new Map();
    void loadMedia();
  }

  function move(id: string, index: number) {
    const previous = pointIds.value.indexOf(id);
    if (options.saving() || previous < 0 || previous === index || index < 0 || index >= pointIds.value.length) {
      return;
    }
    const next = pointIds.value.slice();
    next.splice(previous, 1);
    next.splice(index, 0, id);
    pointIds.value = next;
    const activePairs = new Set(plan.value?.connections.map(leg => leg.id));
    const disappearing = new Set(plan.value?.disappearing.map(track => track.track_id));
    for (const [sourceId, target] of transfers.value) {
      if (!disappearing.has(sourceId) || !activePairs.has(target)) {
        transfer(sourceId, undefined);
      }
    }
    changes.value = Object.fromEntries(Object.entries(changes.value).filter(([id]) => activePairs.has(id)));
    invalidate();
  }

  function connection(id: string, patch: ReorderPanelPatch) {
    if (options.saving()) {
      return;
    }
    changes.value = { ...changes.value, [id]: { ...changes.value[id], ...patch } };
    invalidate();
  }

  function transfer(id: string, target: string | undefined) {
    if (options.saving()) {
      return;
    }
    const next = new Map(transfers.value);
    const previous = next.get(id);
    if (target) {
      next.set(id, target);
    }
    else {
      next.delete(id);
    }
    transfers.value = next;
    for (const key of new Set([previous, target])) {
      if (key) {
        connection(key, [...next.values()].includes(key)
          ? { mediaIds: undefined }
          : { name: undefined, description: undefined, mediaIds: undefined });
      }
    }
  }

  async function calculate() {
    const route = source.value?.route;
    const body = command.value;
    if (!route || !body || !model.value?.canPreview) {
      return;
    }
    invalidate();
    const { signal } = previewRequest = new AbortController();
    pending.value = true;
    try {
      const result = await options.request(csrf => editorApi.previewReorder(route.route_id, body, { csrf, signal }), signal);
      if (!signal.aborted) {
        preview.value = result;
      }
    }
    catch (error) {
      if (!signal.aborted) {
        reject(error);
      }
    }
    finally {
      if (!signal.aborted) {
        pending.value = false;
      }
    }
  }

  function save() {
    if (model.value?.canSave && command.value && preview.value?.geometry_fingerprint) {
      return options.save({ ...command.value, preview_geometry_fingerprint: preview.value.geometry_fingerprint }, reject);
    }
  }

  return {
    source,
    dirty,
    model,
    preview,
    open,
    close,
    move,
    connection,
    transfer,
    loadMedia,
    calculate,
    save,
  };
}
