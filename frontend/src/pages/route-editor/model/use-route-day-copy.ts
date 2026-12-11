import {
  computed,
  onScopeDispose,
  shallowRef,
  watch,
} from 'vue';
import type { Ref } from 'vue';
import {
  describeEditorError,
  editorProblemCode,
} from '@fsd/features/edit-route';
import {
  editorApi,
  EditorResponseError,
  IdentityResponseError,
  isResourceId,
} from '@fsd/shared/api';
import type {
  RouteDayCopyInput,
  RouteDayCopyResult,
} from '@fsd/shared/api';

export type RouteDayCopySource = { viewerId: string; dayId: string; routeId: string; tripRevision: string; routeRevision: string | null };
export type RouteDayCopyAttempt = { key: string; body: RouteDayCopyInput };
export type RouteDayCopyState = {
  status: 'ready' | 'saving' | 'retry' | 'conflict' | 'blocked' | 'done';
  includePhotos: boolean;
  issue?: string;
  result?: RouteDayCopyResult;
};
type Options = {
  source(): RouteDayCopySource | null;
  signal(): AbortSignal;
  request<T>(send: (csrf: string) => Promise<T>, signal: AbortSignal): Promise<T>;
  attempts: Ref<Map<string, RouteDayCopyAttempt>>;
  finish(result: RouteDayCopyResult): void;
};

const conflictIssue = 'Исходный маршрут или программа изменились. Обнови маршрут и попробуй снова.';
const retryIssue = 'Не удалось подтвердить создание копии. Повтори попытку, чтобы проверить результат.';

function attemptScope(source: RouteDayCopySource) {
  return `route-day-copy:${source.viewerId}:${source.dayId}:${source.routeId}`;
}

function storedAttempt(scope: string): RouteDayCopyAttempt | undefined {
  try {
    const stored = JSON.parse(sessionStorage.getItem(scope) ?? 'null') as Partial<RouteDayCopyAttempt> | null;
    if (stored?.key && isResourceId(stored.key) && stored.body && isResourceId(stored.body.trip_revision_id)
      && isResourceId(stored.body.route_revision_id) && typeof stored.body.include_photos === 'boolean') {
      return { key: stored.key, body: stored.body };
    }
  }
  catch {
    return undefined;
  }
}

function storeAttempt(scope: string, attempt?: RouteDayCopyAttempt) {
  try {
    if (attempt) {
      sessionStorage.setItem(scope, JSON.stringify(attempt));
    }
    else {
      sessionStorage.removeItem(scope);
    }
  }
  catch {
    return;
  }
}

export function useRouteDayCopy(options: Options) {
  const state = shallowRef<RouteDayCopyState | null>(null);
  let source: RouteDayCopySource | null = null;
  let operation: AbortController | undefined;

  function readAttempt(scope: string) {
    return options.attempts.value.get(scope) ?? storedAttempt(scope);
  }

  const pending = computed(() => {
    const active = options.source();
    return active ? readAttempt(attemptScope(active)) : undefined;
  });
  const canOpen = computed(() => Boolean(options.source()?.routeRevision || pending.value));

  function rememberAttempt(scope: string, attempt?: RouteDayCopyAttempt) {
    storeAttempt(scope, attempt);
    if (attempt) {
      options.attempts.value.set(scope, attempt);
    }
    else {
      options.attempts.value.delete(scope);
    }
  }

  function close() {
    operation?.abort();
    operation = undefined;
    state.value = null;
    source = null;
  }

  function open() {
    const active = options.source();
    if (!active || !canOpen.value || state.value) {
      return;
    }
    source = active;
    const previous = pending.value;
    state.value = previous
      ? { status: 'retry', includePhotos: previous.body.include_photos, issue: retryIssue }
      : { status: 'ready', includePhotos: false };
  }

  function changePhotos(includePhotos: boolean) {
    if (state.value?.status === 'ready') {
      state.value = { ...state.value, includePhotos };
    }
  }

  async function confirm() {
    const current = state.value;
    const origin = source;
    if (!origin || !current || (current.status !== 'ready' && current.status !== 'retry')) {
      return;
    }
    const active = options.source();
    const scope = attemptScope(origin);
    const previous = readAttempt(scope);
    if (active?.dayId !== origin.dayId || active.routeId !== origin.routeId || active.viewerId !== origin.viewerId
      || (!previous && (active.tripRevision !== origin.tripRevision || active.routeRevision !== origin.routeRevision))) {
      state.value = { ...current, status: 'conflict', issue: conflictIssue };
      return;
    }
    const { routeId, tripRevision, routeRevision } = origin;
    const attempt = previous ?? (current.status === 'ready' && routeRevision
      ? {
          key: crypto.randomUUID(),
          body: { trip_revision_id: tripRevision, route_revision_id: routeRevision, include_photos: current.includePhotos },
        }
      : undefined);
    if (!attempt) {
      state.value = { ...current, status: 'blocked', issue: 'Эта попытка копирования больше недоступна.' };
      return;
    }
    rememberAttempt(scope, attempt);
    operation = new AbortController();
    const signal = AbortSignal.any([operation.signal, options.signal()]);
    state.value = { ...current, status: 'saving', issue: undefined };
    let result: RouteDayCopyResult;
    try {
      signal.throwIfAborted();
      result = await options.request(csrf => editorApi.copyRouteDay(routeId, attempt.body, { csrf, key: attempt.key, signal }), signal);
      signal.throwIfAborted();
    }
    catch (error) {
      if (signal.aborted) {
        return;
      }
      const code = editorProblemCode(error);
      const status = error instanceof EditorResponseError || error instanceof IdentityResponseError ? error.status : 0;
      if (error instanceof TypeError || status >= 500 || status === 408 || status === 429) {
        state.value = { ...current, status: 'retry', issue: code === 'RATE_LIMITED' ? 'Подожди немного и повтори попытку.' : retryIssue };
        return;
      }
      const missingCopy = error instanceof EditorResponseError && status === 404 && code === 'NOT_FOUND';
      if (missingCopy || (status !== 401 && status !== 403 && status !== 404)) {
        rememberAttempt(scope);
      }
      if (missingCopy && previous) {
        state.value = { ...current, status: 'blocked', issue: 'Копия больше недоступна. Закрой это окно, чтобы начать новое копирование.' };
        return;
      }
      if (code === 'ROUTE_REVISION_CONFLICT' || code === 'TRIP_REVISION_CONFLICT') {
        state.value = { ...current, status: 'conflict', issue: conflictIssue };
        return;
      }
      const issue = code === 'ROUTE_GEOMETRY_RESTRICTED'
        ? 'Копию нельзя создать, пока связанная с маршрутом опора недоступна.'
        : describeEditorError(error);
      state.value = { ...current, status: 'blocked', issue };
      return;
    }
    rememberAttempt(scope);
    state.value = { ...current, status: 'done', result };
    options.finish(result);
  }

  watch(options.source, (active) => {
    if (source && (active?.dayId !== source.dayId || active.routeId !== source.routeId || active.viewerId !== source.viewerId)) {
      close();
    }
  }, { flush: 'sync' });
  onScopeDispose(close);

  return {
    state,
    pending,
    canOpen,
    open,
    close,
    changePhotos,
    confirm,
  };
}
