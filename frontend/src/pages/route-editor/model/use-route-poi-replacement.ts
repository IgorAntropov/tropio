import {
  computed,
  shallowRef,
} from 'vue';
import {
  describeEditorError,
  editorProblemCode,
} from '@fsd/features/edit-route';
import { editorApi } from '@fsd/shared/api';
import type {
  PoiReplacementPair,
  PoiReplacementPreview,
  PoiReplacementResult,
} from '@fsd/shared/api';
import type {
  EditorPoiReplacementModel,
  EditorPoiReplacementResult,
} from '@fsd/widgets/route-editor';
import type { PoiSessionRequest } from './use-route-poi-creation';
import { editorPoiMatch } from './use-route-poi-search';

type Options = {
  tripId: () => string;
  routeId: () => string | null | undefined;
  dayLabel: (routeId: string) => string;
  signal: () => AbortSignal;
  request: PoiSessionRequest;
  hasPublication?: () => boolean;
  refreshDays?: (routeIds: string[], signal: AbortSignal) => Promise<void>;
  finish: (result: PoiReplacementResult, undo: boolean) => void;
};

const connectionIssues = {
  coincident_points: 'После замены соседние остановки совпадут.',
  snap_required: 'Для нового трека нужно изменить положение соседней опоры.',
  unavailable: 'Не удалось построить новое соединение с прежними настройками.',
};

function connectionIssue(day: PoiReplacementPreview['days'][number]) {
  if (!day.issue) {
    return undefined;
  }
  const pair = day.issue_points?.map(point => point.name || `Остановка ${point.number}`).join(' — ');
  return [pair, connectionIssues[day.issue.reason]].filter(Boolean).join('. ');
}

export function useRoutePoiReplacement(options: Options) {
  const sourceId = shallowRef<string>();
  const pair = shallowRef<PoiReplacementPair>();
  const preview = shallowRef<PoiReplacementPreview>();
  const selectedRouteId = shallowRef<string>();
  const status = shallowRef<EditorPoiReplacementModel['status']>('loading');
  const issue = shallowRef<string>();
  const busy = shallowRef(false);
  const onMap = shallowRef(false);
  const receipt = shallowRef<PoiReplacementResult>();
  const notice = shallowRef<string>();
  const undoIssue = shallowRef<string>();
  let previewRequest: AbortController | undefined;
  let applyCommand: { token: string; key: string } | undefined;
  let undoKey: string | undefined;

  const selectedDay = computed(() => preview.value?.days.find(day => day.route_id === selectedRouteId.value));
  const model = computed<EditorPoiReplacementModel | null>(() => pair.value
    ? {
        status: status.value,
        source: preview.value && editorPoiMatch(preview.value.source),
        target: preview.value && editorPoiMatch(preview.value.target),
        replacesMarker: preview.value?.replaces_marker,
        days: preview.value?.days.map(day => ({
          routeId: day.route_id,
          label: options.dayLabel(day.route_id),
          points: day.points.map(point => ({ id: point.point_id, name: point.name })),
          hasTrackChanges: day.tracks.length > 0,
          publicationRestricted: day.publication_restricted,
          issue: connectionIssue(day),
        })),
        selectedRouteId: selectedRouteId.value,
        canConfirm: Boolean(preview.value?.preview_token) && status.value === 'ready',
        issue: issue.value,
        busy: busy.value,
      }
    : null);
  const result = computed<EditorPoiReplacementResult | null>(() => notice.value
    ? {
        message: notice.value,
        canUndo: Boolean(receipt.value),
        issue: undoIssue.value,
        busy: busy.value,
      }
    : null);

  function clearPreview() {
    previewRequest?.abort();
    previewRequest = undefined;
    preview.value = undefined;
    onMap.value = false;
    issue.value = undefined;
    applyCommand = undefined;
  }

  function close() {
    clearPreview();
    pair.value = undefined;
    sourceId.value = undefined;
  }

  function start(id: string) {
    close();
    sourceId.value = id;
  }

  function changeTarget() {
    clearPreview();
    pair.value = undefined;
  }

  async function calculate(input: PoiReplacementPair, changed = false) {
    clearPreview();
    pair.value = input;
    status.value = 'loading';
    const request = previewRequest = new AbortController();
    const signal = AbortSignal.any([options.signal(), request.signal]);
    try {
      const current = await options.request(csrf => editorApi.previewPoiReplacement(options.tripId(), input, { csrf, signal }), signal);
      await options.refreshDays?.(current.days.map(day => day.route_id), signal);
      signal.throwIfAborted();
      const prefer = selectedRouteId.value ?? options.routeId();
      selectedRouteId.value = current.days.find(day => day.route_id === prefer)?.route_id ?? current.days[0]?.route_id;
      preview.value = current;
      status.value = 'ready';
      if (changed) {
        issue.value = 'Данные поездки изменились. Проверь новый предпросмотр.';
      }
    }
    catch (error) {
      if (!signal.aborted) {
        status.value = 'error';
        issue.value = describeEditorError(error);
      }
    }
  }

  function selectTarget(id: string) {
    if (sourceId.value && id !== sourceId.value && !busy.value) {
      return calculate({ source_poi_id: sourceId.value, target_poi_id: id });
    }
  }

  function retry() {
    if (pair.value && !busy.value) {
      return calculate(pair.value);
    }
  }

  function selectDay(id: string) {
    if (preview.value?.days.some(day => day.route_id === id)) {
      selectedRouteId.value = id;
    }
  }

  async function confirm() {
    const { preview_token } = preview.value ?? {};
    const input = pair.value;
    if (!input || !preview_token || busy.value) {
      return;
    }
    if (applyCommand?.token !== preview_token) {
      applyCommand = { token: preview_token, key: crypto.randomUUID() };
    }
    const { key } = applyCommand;
    const signal = options.signal();
    busy.value = true;
    issue.value = undefined;
    try {
      const saved = await options.request(csrf => editorApi.replaceTripPoi(options.tripId(), { ...input, preview_token }, { csrf, key, signal }), signal);
      signal.throwIfAborted();
      close();
      receipt.value = saved;
      undoKey = undefined;
      undoIssue.value = undefined;
      const message = saved.replaced_stops ? `Место заменено. Обновлено остановок — ${saved.replaced_stops}.` : 'Метка в поездке заменена.';
      notice.value = options.hasPublication?.() ? `${message} Чтобы показать изменения в публикации, опубликуй поездку заново.` : message;
      options.finish(saved, false);
    }
    catch (error) {
      if (!signal.aborted) {
        const code = editorProblemCode(error);
        if (code === 'POI_REPLACEMENT_PREVIEW_CHANGED') {
          await calculate(input, true);
        }
        else {
          if (['NOT_FOUND', 'SESSION_REQUIRED', 'POI_SCOPE_RESTRICTED', 'ROUTE_GEOMETRY_RESTRICTED'].includes(code)) {
            clearPreview();
            status.value = 'error';
          }
          issue.value = describeEditorError(error);
        }
      }
    }
    finally {
      busy.value = false;
    }
  }

  function dismissResult() {
    notice.value = undefined;
    receipt.value = undefined;
    undoIssue.value = undefined;
    undoKey = undefined;
  }

  async function undo() {
    const id = receipt.value?.operation_id;
    if (!id || busy.value) {
      return;
    }
    const signal = options.signal();
    const key = undoKey ??= crypto.randomUUID();
    busy.value = true;
    undoIssue.value = undefined;
    try {
      const saved = await options.request(csrf => editorApi.undoTripPoiReplacement(options.tripId(), id, { csrf, key, signal }), signal);
      signal.throwIfAborted();
      dismissResult();
      notice.value = 'Замена места отменена.';
      options.finish(saved, true);
    }
    catch (error) {
      if (!signal.aborted) {
        undoIssue.value = editorProblemCode(error) === 'POI_REPLACEMENT_CONFLICT'
          ? 'После замены поездка изменилась. Более поздние правки сохранены.'
          : describeEditorError(error);
      }
    }
    finally {
      busy.value = false;
    }
  }

  return {
    busy,
    sourceId,
    model,
    result,
    preview,
    selectedDay,
    onMap,
    start,
    close,
    changeTarget,
    selectTarget,
    selectDay,
    retry,
    confirm,
    undo,
    dismissResult,
  };
}
