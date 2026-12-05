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
import { readPlannerLocation } from './planner-location';
import {
  plannerPlaceTypes,
  plannerPromptLimit,
  resolvePlannerPrompt,
} from './planner-prompt';
import type { PlannerIntent } from './planner-prompt';

export type PlannedDraft = { tripId: string; dayId: string };

type PreviewFailure = 'previewUnavailable' | 'previewFailed' | 'routeUnavailable' | 'intercityUnavailable' | 'rateLimited' | 'cancelled';
type PlannerReply = { reply: PreviewFailure | 'clarify' | 'destinationNotFound' | 'locationUnavailable' }
  | { reply: 'destinationAmbiguous'; options: string[] }
  | { reply: 'programReady'; city: string; originCity?: string };
export type PlannerMessage = { author: 'user'; text: string } | ({ author: 'trulya' } & PlannerReply);
type Operation = 'preview' | 'recalculate' | 'save';
type Feedback = PreviewFailure | 'expired' | 'session' | 'saveFailed' | 'editorFailed'
  | 'recalculateFailed' | 'recalculateRateLimited' | 'recalculateCancelled';

export function useAiTripPlanner(open: () => boolean, openDraft: (result: PlannedDraft) => Promise<void>) {
  const prompt = ref('');
  const messages = ref<PlannerMessage[]>([]);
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
  let owner: string | undefined;
  let request: AbortController | undefined;
  let locationLookup: AbortController | undefined;

  function finish(controller: AbortController) {
    if (request === controller) {
      request = undefined;
      operation.value = undefined;
    }
  }

  function reply(message: PlannerReply) {
    messages.value.push({ author: 'trulya', ...message });
  }

  function previewFailed(reason: PreviewFailure) {
    feedback.value = reason;
    reply({ reply: reason });
  }

  function cancel() {
    if (!request) {
      return;
    }
    const pending = operation.value;
    request.abort();
    finish(request);
    if (pending === 'preview') {
      previewFailed('cancelled');
    }
    if (pending === 'recalculate') {
      feedback.value = 'recalculateCancelled';
    }
  }

  function reset() {
    cancel();
    prompt.value = '';
    messages.value = [];
    intent.value = null;
    preview.value = null;
    recalculatedDay.value = undefined;
    confirmation.value = undefined;
    feedback.value = undefined;
    touched.value = false;
  }

  function sessionChanged() {
    clearLocation();
    reset();
    sessionBlocked.value = true;
    feedback.value = 'session';
  }

  function clearLocation() {
    locationLookup?.abort();
    locationLookup = undefined;
  }

  function prepareLocation() {
    const permissions = globalThis.navigator?.permissions;
    if (!permissions) {
      return;
    }
    const controller = new AbortController();
    locationLookup = controller;
    void permissions.query({ name: 'geolocation' }).then(permission => permission.state === 'granted'
      ? readPlannerLocation(controller.signal)
      : undefined).catch(() => undefined);
  }

  watch(open, (opening) => {
    clearLocation();
    reset();
    if (opening) {
      prepareLocation();
    }
    sessionBlocked.value = false;
    owner = opening ? browserSession?.profile.value?.id : undefined;
  }, { flush: 'sync', immediate: true });

  watch(() => browserSession?.profile.value, (session) => {
    if (open() && owner && session?.id !== owner) {
      sessionChanged();
    }
  }, { flush: 'sync' });

  onScopeDispose(() => {
    cancel();
    clearLocation();
  });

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
    const placeTypes = plan.placeTypes.length ? plan.placeTypes : plannerPlaceTypes;
    preview.value = null;
    recalculatedDay.value = undefined;
    const controller = begin('preview');
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(plan.origin?.kind === 'city' ? 160_000 : 90_000)]);
    try {
      const nearby = plan.origin?.kind === 'nearby';
      const position = nearby ? await readPlannerLocation(signal) : undefined;
      signal.throwIfAborted();
      if (nearby && !position) {
        reply({ reply: 'locationUnavailable' });
        return;
      }
      const csrf = await csrfForOwner(signal);
      const result = await aiTripApi.preview({
        ...(!nearby && plan.city ? { city: plan.city } : {}),
        ...(!nearby && plan.country ? { country: plan.country } : {}),
        ...(position ? { origin: { position } } : {}),
        ...(plan.origin?.kind === 'city' ? { origin: { city: plan.origin.city, country: plan.origin.country } } : {}),
        days: 3,
        transport_mode: 'foot',
        interests: plan.interests,
        place_types: placeTypes,
      }, { csrf, signal });
      signal.throwIfAborted();
      intent.value = {
        ...plan,
        city: result.city,
        ...(plan.country || result.country ? { country: plan.country ?? result.country } : {}),
      };
      preview.value = result;
      reply({ reply: 'programReady', city: result.city, ...(result.origin_city ? { originCity: result.origin_city } : {}) });
    }
    catch (error) {
      if (request !== controller) {
        return;
      }
      if (isSessionFailure(error)) {
        sessionChanged();
      }
      else if (error instanceof EditorResponseError && error.status === 404) {
        previewFailed('previewUnavailable');
      }
      else if (error instanceof EditorResponseError && error.status === 429) {
        previewFailed('rateLimited');
      }
      else if (error instanceof EditorResponseError && error.code === 'AI_DESTINATION_AMBIGUOUS') {
        reply({ reply: 'destinationAmbiguous', options: error.destinationOptions });
      }
      else if (error instanceof EditorResponseError && error.code === 'AI_DESTINATION_NOT_FOUND') {
        reply({ reply: 'destinationNotFound' });
      }
      else if (error instanceof EditorResponseError && error.code === 'ROUTE_BUILD_UNAVAILABLE') {
        previewFailed(plan.origin?.kind === 'city' ? 'intercityUnavailable' : 'routeUnavailable');
      }
      else {
        previewFailed('previewFailed');
      }
    }
    finally {
      finish(controller);
    }
  }

  async function send(text: string) {
    const message = text.trim();
    if (!open() || !message || text.length > plannerPromptLimit || operation.value || confirmation.value || sessionBlocked.value) {
      return;
    }
    const requested = resolvePlannerPrompt(message, intent.value);
    messages.value.push({ author: 'user', text: message });
    prompt.value = '';
    touched.value = false;
    if (!requested) {
      feedback.value = undefined;
      reply({ reply: 'clarify' });
      return;
    }
    intent.value = requested;
    await build();
  }

  async function placeAfter(day: number, placeId: string, afterStopId: string) {
    const shown = preview.value;
    const chosenDay = shown?.days.find(item => item.day === day);
    if (!open() || !canAdd.value || !shown || !chosenDay || !(chosenDay.suggestions?.some(place => place.id === placeId)
      || chosenDay.stops.some(stop => stop.id === placeId && stop.can_reposition))) {
      return false;
    }
    const expectedOrder = chosenDay.stops.map(stop => stop.id).filter(id => id !== placeId);
    const afterIndex = expectedOrder.indexOf(afterStopId);
    if (afterIndex < 0) {
      return false;
    }
    expectedOrder.splice(afterIndex + 1, 0, placeId);
    const controller = begin('recalculate');
    recalculatedDay.value = undefined;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]);
    try {
      const csrf = await csrfForOwner(signal);
      const result = await aiTripApi.recalculate({
        version_token: shown.version_token,
        day,
        place_id: placeId,
        after_stop_id: afterStopId,
      }, { csrf, signal });
      signal.throwIfAborted();
      const stops = result.days.find(item => item.day === day)?.stops;
      if (result.version_id === shown.version_id || result.city !== shown.city || result.country !== shown.country
        || stops?.length !== expectedOrder.length || stops.some((stop, index) => stop.id !== expectedOrder[index])) {
        throw new Error('Recalculated preview mismatch');
      }
      preview.value = result;
      recalculatedDay.value = day;
      return true;
    }
    catch (error) {
      if (request !== controller) {
        return false;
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
      return false;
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
    send,
    build,
    placeAfter,
    save,
    cancel,
    reset,
  };
}
