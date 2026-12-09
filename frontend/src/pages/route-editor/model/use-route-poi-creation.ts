import {
  computed,
  shallowRef,
} from 'vue';
import type { Ref } from 'vue';
import {
  describeEditorError,
  editorProblemCode,
} from '@fsd/features/edit-route';
import { editorApi } from '@fsd/shared/api';
import type {
  CreatePoiRequest,
  Poi,
  PoiDuplicateCheck,
  Position,
} from '@fsd/shared/api';
import type {
  EditorPoiChange,
  EditorPoiDuplicates,
} from '@fsd/widgets/route-editor';
import { editorPoiMatch } from './use-route-poi-search';

export type PoiSessionRequest = <T>(send: (csrf: string) => Promise<T>, signal: AbortSignal) => Promise<T>;
type Options = {
  tripId: () => string;
  position: () => Position | undefined;
  signal: () => AbortSignal;
  request: PoiSessionRequest;
  busy: Ref<boolean>;
  issue: Ref<string>;
  finish: (poi: Poi) => void;
};

export function useRoutePoiCreation(options: Options) {
  const review = shallowRef<{ body: CreatePoiRequest; check: PoiDuplicateCheck }>();
  const model = computed<EditorPoiDuplicates | null>(() => review.value
    ? {
        items: review.value.check.items.map(hit => ({ ...editorPoiMatch(hit), kind: hit.kind })),
      }
    : null);
  let createCommand: { body: string; key: string } | undefined;
  let attachCommand: { id: string; token: string; key: string } | undefined;

  function reset() {
    review.value = undefined;
    createCommand = undefined;
    attachCommand = undefined;
  }

  async function check(body: CreatePoiRequest, signal: AbortSignal) {
    const { category_id, name, position, visibility, scope_trip_id } = body;
    return options.request(csrf => editorApi.checkPoiDuplicates({
      category_id,
      name,
      position,
      visibility,
      scope_trip_id,
    }, { csrf, signal }), signal);
  }

  async function refreshReview(body: CreatePoiRequest, signal: AbortSignal) {
    const candidate = { ...body, duplicate_confirmation: undefined };
    const fresh = await check(candidate, signal);
    signal.throwIfAborted();
    review.value = fresh.items.length ? { body: candidate, check: fresh } : undefined;
    return fresh.items.length > 0;
  }

  async function reviewChanged(body: CreatePoiRequest, signal: AbortSignal) {
    const hasMatches = await refreshReview(body, signal);
    options.issue.value = hasMatches
      ? 'Список совпадений изменился. Выбери место ещё раз.'
      : 'Список совпадений изменился. Повтори проверку.';
  }

  async function save(body: CreatePoiRequest, signal: AbortSignal) {
    const payload = JSON.stringify(body);
    if (createCommand?.body !== payload) {
      createCommand = { body: payload, key: crypto.randomUUID() };
    }
    const { key } = createCommand;
    try {
      const poi = await options.request(csrf => editorApi.createPoi(body, { csrf, key, signal }), signal);
      signal.throwIfAborted();
      reset();
      options.finish(poi);
    }
    catch (error) {
      if (signal.aborted || editorProblemCode(error) !== 'POI_DUPLICATE_CONFIRMATION_REQUIRED') {
        throw error;
      }
      createCommand = undefined;
      await reviewChanged(body, signal);
    }
  }

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (options.busy.value) {
      return;
    }
    const signal = options.signal();
    options.busy.value = true;
    options.issue.value = '';
    try {
      await action(signal);
    }
    catch (error) {
      if (!signal.aborted) {
        options.issue.value = describeEditorError(error);
      }
    }
    finally {
      if (!signal.aborted) {
        options.busy.value = false;
      }
    }
  }

  function submit(input: EditorPoiChange) {
    const position = options.position();
    if (!position || review.value) {
      return;
    }
    const body = {
      ...input,
      position,
      visibility: 'trip' as const,
      scope_trip_id: options.tripId(),
    };
    return run(async (signal) => {
      if (createCommand?.body !== JSON.stringify(body)) {
        const result = await check(body, signal);
        signal.throwIfAborted();
        if (result.items.length) {
          review.value = { body, check: result };
          return;
        }
      }
      await save(body, signal);
    });
  }

  function createDistinct(reason: string) {
    const state = review.value;
    if (!state || (state.check.items.some(item => item.kind === 'likely') && !reason.trim())) {
      return;
    }
    const body = {
      ...state.body,
      duplicate_confirmation: { review_token: state.check.review_token, ...(reason.trim() ? { reason: reason.trim() } : {}) },
    };
    return run(signal => save(body, signal));
  }

  function reuse(id: string) {
    const current = review.value;
    if (!current?.check.items.some(hit => hit.poi.poi_id === id)) {
      return;
    }
    return run(async (signal) => {
      const { review_token } = current.check;
      if (attachCommand?.id !== id || attachCommand.token !== review_token) {
        attachCommand = { id, token: review_token, key: crypto.randomUUID() };
      }
      const { key } = attachCommand;
      try {
        const { category_id, name, position } = current.body;
        await options.request(csrf => editorApi.attachPoi(options.tripId(), id, { csrf, key, signal }, {
          category_id,
          name,
          position,
          review_token,
        }), signal);
        signal.throwIfAborted();
        const poi = await editorApi.getPoi(id, signal);
        signal.throwIfAborted();
        reset();
        options.finish(poi);
      }
      catch (error) {
        const code = editorProblemCode(error);
        if (signal.aborted || !['NOT_FOUND', 'POI_SCOPE_RESTRICTED', 'POI_DUPLICATE_CONFIRMATION_REQUIRED'].includes(code)) {
          throw error;
        }
        attachCommand = undefined;
        if (code === 'POI_DUPLICATE_CONFIRMATION_REQUIRED') {
          await reviewChanged(current.body, signal);
          return;
        }
        const items = current.check.items.filter(hit => hit.poi.poi_id !== id);
        review.value = items.length ? { body: current.body, check: { ...current.check, items } } : undefined;
        await refreshReview(current.body, signal);
        options.issue.value = 'Выбранное место больше недоступно. Проверь совпадения ещё раз.';
      }
    });
  }

  function backToFields() {
    if (!options.busy.value) {
      reset();
      options.issue.value = '';
    }
  }

  return {
    model,
    reset,
    submit,
    createDistinct,
    reuse,
    backToFields,
  };
}
