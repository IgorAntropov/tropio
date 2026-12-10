import {
  computed,
  onScopeDispose,
  shallowRef,
} from 'vue';
import {
  describeEditorError,
  editorProblemCode,
} from '@fsd/features/edit-route';
import { editorApi } from '@fsd/shared/api';
import type {
  GeoTransportMode,
  ReadableRouteDraft,
  RouteFileFormat,
  RouteFileInput,
  RouteFilePreview,
} from '@fsd/shared/api';
import type { MapTrack } from '@fsd/shared/map';

type RouteTarget = { routeId: string; revision: string | null };
export type RouteFileImportContext = { dayId: string; tripRevision: string; routeId: string | null; revision: string | null };
type Options = {
  signal: () => AbortSignal;
  importContext: () => RouteFileImportContext | null;
  request<T>(send: (csrf: string) => Promise<T>, signal: AbortSignal): Promise<T>;
  bind(context: RouteFileImportContext, key: string, signal: AbortSignal): Promise<RouteTarget>;
  finish(route: ReadableRouteDraft): void;
};
type State = {
  fileName: string;
  transport: GeoTransportMode;
  status: 'loading' | 'ready' | 'saving' | 'error';
  preview?: RouteFilePreview;
  issue?: string;
  locked?: boolean;
  conflict?: boolean;
};
type ImportAttempt = { key: string; bindingKey: string; target?: RouteTarget };
const maxBytes = 512 * 1024;
const mimeTypes = {
  gpx: 'application/gpx+xml',
  geojson: 'application/geo+json',
};

function fileFormat(name: string): RouteFileFormat | undefined {
  if (/\.gpx$/iu.test(name)) {
    return 'gpx';
  }
  if (/\.(?:geojson|json)$/iu.test(name)) {
    return 'geojson';
  }
}

function downloadRouteFile(contents: string, format: RouteFileFormat, dayNumber: number) {
  const url = URL.createObjectURL(new Blob([contents], { type: mimeTypes[format] }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `route-day-${dayNumber}.${format}`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function useRouteFileExchange(options: Options) {
  const state = shallowRef<State | null>(null);
  const exporting = shallowRef<RouteFileFormat | null>(null);
  const exportIssue = shallowRef('');
  const previewTracks = computed<MapTrack[]>(() => state.value?.preview?.segments.map(({ geometry }, index) => ({
    id: `file-segment-${index}`,
    coordinates: geometry.coordinates,
    interactive: false,
  })) ?? []);
  const gaps = computed(() => previewTracks.value.slice(1).filter(({ coordinates }, index) => {
    const previous = previewTracks.value[index]?.coordinates.at(-1);
    const first = coordinates[0];
    return previous?.[0] !== first?.[0] || previous?.[1] !== first?.[1];
  }).length);
  let context: RouteFileImportContext | null = null;
  let source: RouteFileInput | undefined;
  let attempt: ImportAttempt | undefined;
  let operation: AbortController | undefined;

  function close() {
    operation?.abort();
    operation = undefined;
    attempt = undefined;
    source = undefined;
    context = null;
    state.value = null;
  }

  async function select(file: File) {
    const next = options.importContext();
    if (!next || state.value?.status === 'saving' || state.value?.locked) {
      return;
    }
    close();
    context = next;
    const pending = { fileName: file.name, transport: 'foot', status: 'loading' } as const;
    state.value = pending;
    const format = fileFormat(file.name);
    if (!format || !file.size || file.size > maxBytes) {
      const issue = !format ? 'Выбери файл GPX или GeoJSON.' : 'Размер файла должен быть от 1 байта до 512 КБ.';
      state.value = { ...pending, status: 'error', issue };
      return;
    }
    operation = new AbortController();
    const signal = AbortSignal.any([operation.signal, options.signal()]);
    try {
      const bytes = await file.arrayBuffer();
      signal.throwIfAborted();
      let contents: string;
      try {
        contents = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      }
      catch {
        state.value = { ...pending, status: 'error', issue: 'Сохрани файл в кодировке UTF-8 и выбери его снова.' };
        return;
      }
      const input = { format, contents };
      const preview = await options.request(csrf => editorApi.previewRouteFile(input, { csrf, signal }), signal);
      signal.throwIfAborted();
      source = input;
      state.value = { ...pending, status: 'ready', preview };
    }
    catch (error) {
      if (!signal.aborted) {
        const code = editorProblemCode(error);
        const issue = code === 'INVALID_REQUEST' || code === 'INVALID_ROUTE_TOPOLOGY'
          ? 'Проверь формат файла и координаты треков.'
          : describeEditorError(error);
        state.value = { ...pending, status: 'error', issue };
      }
    }
  }

  async function confirm() {
    const current = state.value;
    const input = source;
    const selectedDay = context;
    if (!current?.preview || current.status === 'saving' || current.conflict || !input || !operation || !selectedDay) {
      return;
    }
    const signal = AbortSignal.any([operation.signal, options.signal()]);
    const command = attempt ??= {
      key: crypto.randomUUID(),
      bindingKey: crypto.randomUUID(),
    };
    state.value = {
      ...current,
      status: 'saving',
      issue: undefined,
      locked: true,
    };
    try {
      const target = command.target ??= selectedDay.routeId
        ? { routeId: selectedDay.routeId, revision: selectedDay.revision }
        : await options.bind(selectedDay, command.bindingKey, signal);
      signal.throwIfAborted();
      const route = await options.request(csrf => editorApi.importRouteFile(target.routeId, {
        ...input,
        route_revision_id: target.revision,
        transport_mode: current.transport,
      }, { csrf, key: command.key, signal }), signal);
      signal.throwIfAborted();
      options.finish(route);
      close();
    }
    catch (error) {
      if (!signal.aborted) {
        const code = editorProblemCode(error);
        const conflict = ['ROUTE_REVISION_CONFLICT', 'TRIP_REVISION_CONFLICT', 'ROUTE_IMPORT_NOT_EMPTY'].includes(code);
        const issue = conflict ? 'День изменился. Открой актуальный маршрут.' : describeEditorError(error);
        state.value = {
          ...current,
          status: 'ready',
          locked: true,
          conflict,
          issue,
        };
      }
    }
  }

  function changeTransport(transport: GeoTransportMode) {
    if (state.value?.status === 'ready' && !state.value.locked) {
      state.value = { ...state.value, transport };
    }
  }

  function reset() {
    close();
    exporting.value = null;
    exportIssue.value = '';
  }

  async function save(format: RouteFileFormat, target: { routeId: string; revision: string }, dayNumber: number) {
    if (exporting.value) {
      return;
    }
    exportIssue.value = '';
    exporting.value = format;
    const signal = options.signal();
    try {
      const { contents } = await editorApi.exportRouteFile(target.routeId, target.revision, format, signal);
      signal.throwIfAborted();
      downloadRouteFile(contents, format, dayNumber);
    }
    catch (error) {
      if (!signal.aborted) {
        exportIssue.value = editorProblemCode(error) === 'INVALID_ROUTE_TOPOLOGY'
          ? 'Перестрой незавершённые треки перед экспортом.'
          : describeEditorError(error);
      }
    }
    finally {
      if (!signal.aborted) {
        exporting.value = null;
      }
    }
  }

  onScopeDispose(reset);
  return {
    state,
    previewTracks,
    gaps,
    exporting,
    exportIssue,
    select,
    confirm,
    changeTransport,
    close,
    reset,
    save,
  };
}
