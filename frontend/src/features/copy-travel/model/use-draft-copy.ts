import {
  computed,
  onScopeDispose,
  shallowRef,
  watch,
} from 'vue';
import type { Ref } from 'vue';
import {
  EditorResponseError,
  IdentityResponseError,
  isResourceId,
} from '@fsd/shared/api';

type CopyBody = { include_photos: boolean };
type SourceRevision = { tripRevision: string; routeRevision?: string | null };
export type DraftCopyAttempt<Body> = { key: string; body: Body };
export type DraftCopyState<Result> = {
  status: 'ready' | 'saving' | 'retry' | 'conflict' | 'blocked' | 'done';
  includePhotos: boolean;
  issue?: string;
  result?: Result;
};
type Options<Source extends SourceRevision, Body extends CopyBody, Result> = {
  source(): Source | null;
  scope(source: Source): string;
  signal(): AbortSignal;
  body(source: Source, includePhotos: boolean): Body | undefined;
  validBody(body: unknown): body is Body;
  send(source: Source, attempt: DraftCopyAttempt<Body>, signal: AbortSignal): Promise<Result>;
  attempts: Ref<Map<string, DraftCopyAttempt<Body>>>;
  finish(result: Result): void;
  issue(error: unknown): string;
  conflictIssue: string;
};

const retryIssue = 'Не удалось подтвердить создание копии. Повтори попытку, чтобы проверить результат.';

export function isCopyBody(value: unknown): value is { trip_revision_id: string; include_photos: boolean } {
  return value !== null && typeof value === 'object'
    && 'trip_revision_id' in value && isResourceId(value.trip_revision_id)
    && 'include_photos' in value && typeof value.include_photos === 'boolean';
}

function storedAttempt<Body>(scope: string, validBody: (body: unknown) => body is Body): DraftCopyAttempt<Body> | undefined {
  try {
    const stored = JSON.parse(sessionStorage.getItem(scope) ?? 'null') as Partial<DraftCopyAttempt<unknown>> | null;
    if (stored?.key && isResourceId(stored.key) && validBody(stored.body)) {
      return { key: stored.key, body: stored.body };
    }
  }
  catch {
    return undefined;
  }
}

function storeAttempt<Body>(scope: string, attempt?: DraftCopyAttempt<Body>) {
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

export function useDraftCopy<Source extends SourceRevision, Body extends CopyBody, Result>(options: Options<Source, Body, Result>) {
  const state = shallowRef<DraftCopyState<Result> | null>(null);
  let source: Source | null = null;
  let operation: AbortController | undefined;

  function readAttempt(scope: string) {
    return options.attempts.value.get(scope) ?? storedAttempt(scope, options.validBody);
  }

  const pending = computed(() => {
    const active = options.source();
    return active ? readAttempt(options.scope(active)) : undefined;
  });
  const canOpen = computed(() => {
    const active = options.source();
    return Boolean(active && (options.body(active, false) || pending.value));
  });

  function rememberAttempt(scope: string, attempt?: DraftCopyAttempt<Body>) {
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
    const scope = options.scope(origin);
    const previous = readAttempt(scope);
    if (!active || options.scope(active) !== scope
      || (!previous && (active.tripRevision !== origin.tripRevision || active.routeRevision !== origin.routeRevision))) {
      state.value = { ...current, status: 'conflict', issue: options.conflictIssue };
      return;
    }
    const body = !previous && current.status === 'ready' ? options.body(origin, current.includePhotos) : undefined;
    const attempt = previous ?? (body ? { key: crypto.randomUUID(), body } : undefined);
    if (!attempt) {
      state.value = { ...current, status: 'blocked', issue: 'Эта попытка копирования больше недоступна.' };
      return;
    }
    rememberAttempt(scope, attempt);
    operation = new AbortController();
    const signal = AbortSignal.any([operation.signal, options.signal()]);
    state.value = { ...current, status: 'saving', issue: undefined };
    let result: Result;
    try {
      signal.throwIfAborted();
      result = await options.send(origin, attempt, signal);
      signal.throwIfAborted();
    }
    catch (error) {
      if (signal.aborted) {
        return;
      }
      const response = error instanceof EditorResponseError || error instanceof IdentityResponseError ? error : undefined;
      const code = response?.code;
      const status = response?.status ?? 0;
      if (code === 'COPY_RESULT_RESTRICTED') {
        state.value = { ...current, status: 'retry', issue: 'Копия уже создана. Проверь доступ к опоре маршрута и повтори попытку, чтобы открыть черновик.' };
        return;
      }
      if (previous && code === 'ROUTE_GEOMETRY_RESTRICTED') {
        state.value = { ...current, status: 'retry', issue: 'Не удалось проверить результат. Проверь доступ к опоре маршрута и повтори попытку.' };
        return;
      }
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
        state.value = { ...current, status: 'conflict', issue: options.conflictIssue };
        return;
      }
      state.value = { ...current, status: 'blocked', issue: options.issue(error) };
      return;
    }
    rememberAttempt(scope);
    state.value = { ...current, status: 'done', result };
    options.finish(result);
  }

  watch(() => {
    const active = options.source();
    return active ? options.scope(active) : undefined;
  }, (scope) => {
    if (source && options.scope(source) !== scope) {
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
