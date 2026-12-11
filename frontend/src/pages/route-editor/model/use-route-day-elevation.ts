import {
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
} from '@fsd/shared/api';
import type { ReadableRouteDraft } from '@fsd/shared/api';
import type { EditorDayElevation } from '@fsd/widgets/route-editor';

type RouteContext = Pick<ReadableRouteDraft, 'route_id' | 'route_revision_id'>;
type ElevationRoute = RouteContext | ReadableRouteDraft;

export function useRouteDayElevation(
  route: Readonly<Ref<ElevationRoute | undefined>>,
  actions: { changed(): void; denied(error: unknown): void },
) {
  const state = shallowRef<EditorDayElevation | null>(null);
  const snapshot = shallowRef<ReadableRouteDraft>();
  const calculation = shallowRef<'updated' | 'no-data'>();
  let pending: AbortController | undefined;

  function close() {
    pending?.abort();
    pending = undefined;
    state.value = null;
    snapshot.value = undefined;
    calculation.value = undefined;
  }

  function show(draft: ReadableRouteDraft) {
    snapshot.value = draft;
    state.value = {
      status: 'ready',
      tracks: draft.tracks.map(({ distance_m, elevation_profile, status, start_point_id, end_point_id }) => ({
        distance_m,
        elevation_profile,
        status,
        start_point_id,
        end_point_id,
      })),
    };
  }

  function applyCalculation(previousRevision: string, draft: ReadableRouteDraft) {
    if (snapshot.value?.route_revision_id === previousRevision && snapshot.value.route_id === draft.route_id) {
      show(draft);
      calculation.value = draft.route_revision_id === previousRevision ? 'no-data' : 'updated';
    }
  }

  async function open() {
    const current = route.value;
    if (!current || pending) {
      return;
    }
    if ('tracks' in current) {
      show(current);
      return;
    }
    const controller = new AbortController();
    pending = controller;
    state.value = { status: 'loading' };
    const { signal } = controller;

    try {
      const draft = await editorApi.getRoute(current.route_id, signal);
      signal.throwIfAborted();
      if (draft.route_id !== current.route_id) {
        throw new EditorResponseError(503, { code: 'DEPENDENCY_UNAVAILABLE' });
      }
      if (draft.availability === 'geometry_restricted') {
        throw new EditorResponseError(422, { code: 'ROUTE_GEOMETRY_RESTRICTED' });
      }
      if (draft.route_revision_id !== current.route_revision_id) {
        throw new EditorResponseError(409, { code: 'ROUTE_REVISION_CONFLICT' });
      }
      show(draft);
    }
    catch (error) {
      if (signal.aborted) {
        return;
      }
      const code = editorProblemCode(error);
      if (code === 'ROUTE_REVISION_CONFLICT') {
        close();
        actions.changed();
      }
      else if (code === 'SESSION_REQUIRED' || code === 'NOT_FOUND' || code === 'ROUTE_GEOMETRY_RESTRICTED') {
        close();
        actions.denied(error);
      }
      else {
        state.value = { status: 'error', issue: describeEditorError(error) };
      }
    }
    finally {
      if (pending === controller) {
        pending = undefined;
      }
    }
  }

  watch([() => route.value?.route_id, () => route.value?.route_revision_id], ([id, revision]) => {
    if (!snapshot.value || snapshot.value.route_id !== id || snapshot.value.route_revision_id !== revision) {
      close();
    }
  }, { flush: 'sync' });
  onScopeDispose(close);

  return {
    state,
    snapshot,
    calculation,
    applyCalculation,
    open,
    close,
  };
}
