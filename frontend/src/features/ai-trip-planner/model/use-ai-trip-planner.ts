import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
} from 'vue';
import {
  aiTripApi,
  browserSession,
  editorApi,
  EditorResponseError,
  identityApi,
  IdentityResponseError,
} from '@fsd/shared/api';
import type { AiTripPreview } from '@fsd/shared/api';
import {
  plannerCities,
  plannerPlaceTypes,
  plannerPromptLimit,
  resolvePlannerPrompt,
} from './planner-prompt';
import type {
  PlannerCity,
  PlannerIntent,
} from './planner-prompt';

export type PlannedDraft = { tripId: string; dayId: string };

type Message = { text: string; needsClarification: boolean };
type Operation = 'preview' | 'recalculate' | 'save';
type Feedback = 'expired' | 'session' | 'previewUnavailable' | 'previewFailed' | 'routeUnavailable'
  | 'rateLimited' | 'saveFailed' | 'editorFailed' | 'cancelled'
  | 'recalculateFailed' | 'recalculateRateLimited' | 'recalculateCancelled';

export function useAiTripPlanner(open: () => boolean, openDraft: (result: PlannedDraft) => Promise<void>) {
  const prompt = ref('');
  const messages = ref<Message[]>([]);
  const city = ref<PlannerCity>('Томск');
  const intent = shallowRef<PlannerIntent | null>(null);
  const preview = shallowRef<AiTripPreview | null>(null);
  const recalculatedDay = ref<number>();
  const operation = ref<Operation>();
  const feedback = ref<Feedback>();
  const touched = ref(false);
  const sessionBlocked = ref(false);
  const confirmation = shallowRef<{ tripId: string; dayId?: string }>();
  const canSend = computed(() => Boolean(prompt.value.trim()) && prompt.value.length <= plannerPromptLimit
    && !operation.value && !confirmation.value && !sessionBlocked.value);
  const canSave = computed(() => Boolean(preview.value) && !operation.value && !sessionBlocked.value && feedback.value !== 'expired');
  const canAdd = computed(() => canSave.value && !confirmation.value);
  const canChooseCity = computed(() => !operation.value && !confirmation.value && !sessionBlocked.value);
  let owner: string | undefined;
  let request: AbortController | undefined;

  function finish(controller: AbortController) {
    if (request === controller) {
      request = undefined;
      operation.value = undefined;
    }
  }

  function cancel() {
    if (!request) {
      return;
    }
    const pending = operation.value;
    request.abort();
    finish(request);
    if (pending === 'preview') {
      feedback.value = 'cancelled';
    }
    if (pending === 'recalculate') {
      feedback.value = 'recalculateCancelled';
    }
  }

  function reset() {
    cancel();
    prompt.value = '';
    messages.value = [];
    city.value = 'Томск';
    intent.value = null;
    preview.value = null;
    recalculatedDay.value = undefined;
    confirmation.value = undefined;
    feedback.value = undefined;
    touched.value = false;
  }

  function sessionChanged() {
    reset();
    sessionBlocked.value = true;
    feedback.value = 'session';
  }

  watch(open, (opening) => {
    reset();
    sessionBlocked.value = false;
    owner = opening ? browserSession?.profile.value?.id : undefined;
  }, { flush: 'sync', immediate: true });

  watch(() => browserSession?.profile.value, (session) => {
    if (open() && owner && session?.id !== owner) {
      sessionChanged();
    }
  }, { flush: 'sync' });

  onScopeDispose(cancel);

  async function csrfForOwner(signal: AbortSignal) {
    const session = await identityApi.me(signal);
    signal.throwIfAborted();
    if (owner && owner !== session.id) {
      sessionChanged();
      signal.throwIfAborted();
    }
    owner = session.id;
    return session.csrf_token;
  }

  function isSessionFailure(error: unknown) {
    return (error instanceof EditorResponseError || error instanceof IdentityResponseError)
      && (error.status === 401 || error.code === 'CSRF_REJECTED');
  }

  function isExpired(error: unknown) {
    return error instanceof EditorResponseError && (error.status === 404 || error.code === 'AI_PREVIEW_STALE');
  }

  function begin(next: Operation) {
    const controller = new AbortController();
    request = controller;
    operation.value = next;
    feedback.value = undefined;
    return controller;
  }

  async function build() {
    if (!open() || operation.value || sessionBlocked.value || confirmation.value || !intent.value) {
      return;
    }
    const plan = intent.value;
    const placeTypes = plan.city === 'Томск' ? plan.placeTypes : plannerPlaceTypes;
    preview.value = null;
    recalculatedDay.value = undefined;
    const controller = begin('preview');
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]);
    try {
      const csrf = await csrfForOwner(signal);
      const result = await aiTripApi.preview({
        city: plan.city,
        days: 3,
        transport_mode: 'foot',
        interests: plan.interests,
        place_types: placeTypes,
      }, { csrf, signal });
      signal.throwIfAborted();
      preview.value = result;
    }
    catch (error) {
      if (request !== controller) {
        return;
      }
      if (isSessionFailure(error)) {
        sessionChanged();
      }
      else if (error instanceof EditorResponseError && error.status === 404) {
        feedback.value = 'previewUnavailable';
      }
      else if (error instanceof EditorResponseError && error.status === 429) {
        feedback.value = 'rateLimited';
      }
      else if (error instanceof EditorResponseError && error.code === 'ROUTE_BUILD_UNAVAILABLE') {
        feedback.value = 'routeUnavailable';
      }
      else {
        feedback.value = 'previewFailed';
      }
    }
    finally {
      finish(controller);
    }
  }

  function chooseCity(value: string) {
    const selected = plannerCities.find(item => item === value);
    if (!open() || !canChooseCity.value || !selected || selected === city.value) {
      return;
    }
    city.value = selected;
    intent.value = null;
    preview.value = null;
    recalculatedDay.value = undefined;
    feedback.value = undefined;
  }

  async function send(text: string) {
    const message = text.trim();
    if (!open() || !message || text.length > plannerPromptLimit || operation.value || confirmation.value || sessionBlocked.value) {
      return;
    }
    const requested = resolvePlannerPrompt(message, intent.value, city.value);
    messages.value.push({ text: message, needsClarification: requested === null });
    prompt.value = '';
    touched.value = false;
    if (requested) {
      city.value = requested.city;
      intent.value = requested;
      await build();
    }
  }

  async function addPlace(day: number, placeId: string) {
    const shown = preview.value;
    const chosenDay = shown?.days.find(item => item.day === day);
    if (!open() || !canAdd.value || !shown || !chosenDay?.suggestions?.some(place => place.id === placeId)) {
      return;
    }
    const controller = begin('recalculate');
    recalculatedDay.value = undefined;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]);
    try {
      const csrf = await csrfForOwner(signal);
      const result = await aiTripApi.recalculate({
        version_token: shown.version_token,
        day,
        place_id: placeId,
      }, { csrf, signal });
      signal.throwIfAborted();
      if (result.version_id === shown.version_id || result.city !== shown.city
        || !result.days.find(item => item.day === day)?.stops.some(stop => stop.id === placeId)) {
        throw new Error('Recalculated preview mismatch');
      }
      preview.value = result;
      recalculatedDay.value = day;
    }
    catch (error) {
      if (request !== controller) {
        return;
      }
      if (isSessionFailure(error)) {
        sessionChanged();
      }
      else if (isExpired(error)) {
        feedback.value = 'expired';
      }
      else if (error instanceof EditorResponseError && error.status === 429) {
        feedback.value = 'recalculateRateLimited';
      }
      else {
        feedback.value = 'recalculateFailed';
      }
    }
    finally {
      finish(controller);
    }
  }

  async function save() {
    const shown = preview.value;
    if (!open() || !shown || !canSave.value) {
      return;
    }
    const controller = begin('save');
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(50_000)]);
    let confirming = false;
    try {
      const csrf = await csrfForOwner(signal);
      if (!confirmation.value) {
        confirming = true;
        const receipt = await aiTripApi.confirm({ version_token: shown.version_token }, { csrf, signal });
        signal.throwIfAborted();
        if (receipt.version_id !== shown.version_id) {
          throw new Error('Confirmation version mismatch');
        }
        confirmation.value = { tripId: receipt.trip_id };
        confirming = false;
      }
      const { tripId } = confirmation.value;
      let { dayId } = confirmation.value;
      if (!dayId) {
        const draft = await editorApi.getTrip(tripId, signal);
        signal.throwIfAborted();
        const firstDay = draft.days[0];
        if (draft.trip_id !== tripId || !firstDay) {
          throw new Error('Confirmed draft is unavailable');
        }
        dayId = firstDay.day_id;
        confirmation.value = { tripId, dayId };
      }
      signal.throwIfAborted();
      await openDraft({ tripId, dayId });
    }
    catch (error) {
      if (request !== controller) {
        return;
      }
      if (isSessionFailure(error)) {
        sessionChanged();
      }
      else if (confirming && isExpired(error)) {
        feedback.value = 'expired';
      }
      else {
        feedback.value = confirmation.value ? 'editorFailed' : 'saveFailed';
      }
    }
    finally {
      finish(controller);
    }
  }

  return {
    prompt,
    messages,
    city,
    intent,
    preview,
    recalculatedDay,
    operation,
    feedback,
    touched,
    sessionBlocked,
    confirmation,
    canSend,
    canSave,
    canAdd,
    canChooseCity,
    chooseCity,
    send,
    build,
    addPlace,
    save,
    cancel,
    reset,
  };
}
