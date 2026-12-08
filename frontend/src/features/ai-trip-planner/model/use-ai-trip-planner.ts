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
import type {
  AiDialogInterpretation,
  AiTripPreview,
} from '@fsd/shared/api';
import {
  readGrantedPlannerLocation,
  readPlannerLocation,
} from './planner-location';
import {
  plannerPlaceTypes,
  plannerPromptLimit,
  resolvePlannerPrompt,
} from './planner-prompt';
import type {
  PlannerIntent,
  PlannerTransportMode,
} from './planner-prompt';

export type PlannedDraft = { tripId: string; dayId: string };

type RoadTripInterpretation = Extract<AiDialogInterpretation, { action: 'road_trip' }>;
type CrossingInterpretation = Extract<AiDialogInterpretation, { action: 'crossing_status' }>;
type RoadTripDetails = NonNullable<AiTripPreview['road_trip']>;
type RoadTripStopOffer = NonNullable<RoadTripDetails['stop_offers']>[number];
type UnresolvedRoadTripStop = NonNullable<RoadTripDetails['unresolved_stops']>[number];
type RoadTripOfferPreview = { contextToken: string; versionToken: string; offers: readonly RoadTripStopOffer[] };
type RoadTripOfferSelection = { versionToken: string; ids: string[] };
type RoadTripOfferAction = RoadTripOfferSelection | 'transit';
export type PlannerRoadTripReply = {
  reply: 'roadTrip';
  context: RoadTripInterpretation['context'];
  question?: RoadTripInterpretation['question'];
  originSuggestion?: string;
  ferryOffer?: RoadTripInterpretation['ferry_offer'];
  ferryQuestion?: RoadTripInterpretation['ferry_question'];
};

type PreviewFailure = 'previewUnavailable' | 'previewFailed' | 'routeUnavailable' | 'intercityUnavailable' | 'borderlessUnavailable'
  | 'durationTooShort' | 'roadTripDurationTooShort' | 'roadTripContextInvalid' | 'ferryUnavailable' | 'ferryStale' | 'rateLimited' | 'cancelled';
type PlannerReply = { reply: PreviewFailure | 'clarify' | 'clarifyRequest' | 'clarifyPlace' | 'destinationNotFound'
  | 'clarifyDuration' | 'clarifyIntercityBicycle'
  | 'locationUnavailable' | 'requestUnsupported' | 'dialogUnavailable' | 'alreadyBorderless' | 'borderlessReady' | 'placeUpdateFailed'
  | 'borderDocuments' | 'borderDataIncomplete' | 'dialogCancelled' | 'borderlessCancelled' | 'roadTripUnchanged' | 'roadTripOffers'; }
  | { reply: 'directions'; city: string; originCity?: string }
  | { reply: 'placeUpdated'; day: number }
  | { reply: 'destinationAmbiguous'; options: string[]; roadTrip?: true }
  | { reply: 'programReady'; city: string; originCity?: string; days: number; transportMode: PlannerTransportMode }
  | { reply: 'roadTripReady'; city: string; originCity?: string; days: number; roundTrip?: boolean; ferryStatus?: RoadTripDetails['ferry_status'] }
  | { reply: 'roadTripIncomplete'; stops: readonly UnresolvedRoadTripStop[] }
  | { reply: 'crossingStatus'; crossing: CrossingInterpretation }
  | PlannerRoadTripReply;
export type PlannerMessage = { author: 'user'; text: string } | ({ author: 'trulya' } & PlannerReply);
type Operation = 'interpret' | 'avoidBorders' | 'preview' | 'roadTripPreview' | 'recalculate' | 'save';
type Feedback = PreviewFailure | 'expired' | 'session' | 'saveFailed' | 'editorFailed'
  | 'recalculateFailed' | 'recalculateRateLimited' | 'recalculateCancelled';
const crossingWords = /(?<!\p{L})(?:паром|переправ|зимник|ледов(?:ая|ой|ую)\s+дорог)\p{L}*/iu;

function quotedRoadStop(name: string) {
  return `«${name.replace(/[«»]/gu, '')}»`;
}

export function useAiTripPlanner(
  open: () => boolean,
  openDraft: (result: PlannedDraft) => Promise<void>,
  replyText: (message: Extract<PlannerMessage, { author: 'trulya' }>) => string,
) {
  const prompt = ref('');
  const messages = ref<PlannerMessage[]>([]);
  const intent = shallowRef<PlannerIntent | null>(null);
  const preview = shallowRef<AiTripPreview | null>(null);
  const recalculatedDay = ref<number>();
  const operation = ref<Operation>();
  const feedback = ref<Feedback>();
  const touched = ref(false);
  const sessionBlocked = ref(false);
  const roadTripToken = shallowRef<string>();
  const roadTripReady = ref(false);
  const roadTripPreviewCurrent = ref(false);
  const stopOfferPreview = shallowRef<RoadTripOfferPreview>();
  const stopOffers = computed(() => {
    const shown = stopOfferPreview.value;
    return shown && shown.contextToken === roadTripToken.value ? shown.offers : [];
  });
  const isRoadTrip = computed(() => Boolean(roadTripToken.value));
  const collectingRoadTrip = computed(() => isRoadTrip.value && !preview.value);
  const previousRoadPreview = computed(() => Boolean(preview.value?.road_trip) && isRoadTrip.value && !roadTripPreviewCurrent.value);
  const confirmation = shallowRef<{ tripId: string; dayId?: string }>();
  const canSend = computed(() => Boolean(prompt.value.trim()) && prompt.value.length <= plannerPromptLimit
    && !operation.value && !confirmation.value && !sessionBlocked.value);
  const canSave = computed(() => Boolean(preview.value) && !preview.value?.road_trip?.save_unavailable
    && !preview.value?.road_trip?.unresolved_stops?.length && !previousRoadPreview.value
    && !operation.value && !sessionBlocked.value && feedback.value !== 'expired');
  const canUseStopOffers = computed(() => stopOffers.value.length > 0
    && !operation.value && !confirmation.value && !sessionBlocked.value);
  const canAdd = computed(() => canSave.value && !confirmation.value && !isRoadTrip.value);
  let shownIntent: PlannerIntent | undefined;
  let owner: string | undefined;
  let request: AbortController | undefined;
  let roadTripLocationAttempted = false;
  let roadTripContext: RoadTripInterpretation['context'] | undefined;
  let crossingContext: Parameters<typeof aiTripApi.interpret>[0]['crossing_context'];
  let dialogRevision = 0;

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
    switch (pending) {
      case 'interpret':
        reply({ reply: 'dialogCancelled' });
        break;
      case 'avoidBorders':
        reply({ reply: 'borderlessCancelled' });
        break;
      case 'preview':
      case 'roadTripPreview':
        previewFailed('cancelled');
        break;
      case 'recalculate':
        feedback.value = 'recalculateCancelled';
    }
  }

  function reset() {
    cancel();
    dialogRevision += 1;
    prompt.value = '';
    messages.value = [];
    intent.value = null;
    shownIntent = undefined;
    preview.value = null;
    recalculatedDay.value = undefined;
    confirmation.value = undefined;
    roadTripToken.value = undefined;
    roadTripReady.value = false;
    roadTripPreviewCurrent.value = false;
    stopOfferPreview.value = undefined;
    roadTripLocationAttempted = false;
    roadTripContext = undefined;
    crossingContext = undefined;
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

  onScopeDispose(reset);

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
    if (!open() || operation.value || sessionBlocked.value || confirmation.value) {
      return;
    }
    if (roadTripToken.value && roadTripReady.value) {
      await buildRoadTrip(roadTripToken.value);
      return;
    }
    if (!intent.value) {
      return;
    }
    const plan = intent.value;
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
        days: plan.days ?? 3,
        ...(plan.durationScope ? { duration_scope: plan.durationScope } : {}),
        transport_mode: plan.transportMode ?? 'foot',
        interests: plan.interests,
        place_types: plan.placeTypes,
        ...(plan.avoidBorders ? { avoid_borders: true } : {}),
      }, { csrf, signal });
      signal.throwIfAborted();
      const exactDayCount = plan.days !== undefined && (plan.durationScope === 'trip' || plan.origin?.kind !== 'city');
      if (result.transport_mode !== (plan.transportMode ?? 'foot') || (exactDayCount && result.days.length !== plan.days)) {
        throw new Error('Preview travel preferences mismatch');
      }
      intent.value = {
        ...plan,
        city: result.city,
        ...(plan.country || result.country ? { country: plan.country ?? result.country } : {}),
      };
      shownIntent = intent.value;
      preview.value = result;
      if (result.avoid_borders) {
        reply({ reply: 'borderlessReady' });
      }
      else {
        reply({
          reply: 'programReady',
          city: result.city,
          days: result.days.length,
          transportMode: result.transport_mode,
          ...(result.origin_city ? { originCity: result.origin_city } : {}),
        });
      }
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
      else if (error instanceof EditorResponseError && error.code === 'AI_TRIP_DURATION_TOO_SHORT') {
        previewFailed('durationTooShort');
      }
      else if (error instanceof EditorResponseError && error.code === 'ROUTE_BUILD_UNAVAILABLE') {
        previewFailed(plan.avoidBorders ? 'borderlessUnavailable' : plan.origin?.kind === 'city' ? 'intercityUnavailable' : 'routeUnavailable');
      }
      else {
        previewFailed('previewFailed');
      }
    }
    finally {
      finish(controller);
    }
  }

  async function buildRoadTrip(token: string) {
    roadTripPreviewCurrent.value = false;
    const controller = begin('roadTripPreview');
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(165_000)]);
    try {
      const csrf = await csrfForOwner(signal);
      const result = await aiTripApi.previewRoadTrip({ road_trip_token: token }, { csrf, signal });
      signal.throwIfAborted();
      const offers = result.road_trip?.stop_offers;
      if (offers?.length) {
        stopOfferPreview.value = { contextToken: token, versionToken: result.version_token, offers };
        reply({ reply: 'roadTripOffers' });
        return;
      }
      stopOfferPreview.value = undefined;
      preview.value = result;
      roadTripPreviewCurrent.value = true;
      if (result.road_trip?.unresolved_stops?.length) {
        reply({ reply: 'roadTripIncomplete', stops: result.road_trip.unresolved_stops });
        return;
      }
      reply({
        reply: 'roadTripReady',
        city: result.city,
        originCity: result.origin_city,
        days: result.days.length,
        roundTrip: result.road_trip?.round_trip,
        ferryStatus: result.road_trip?.ferry_status,
      });
    }
    catch (error) {
      if (request !== controller) {
        return;
      }
      if (isSessionFailure(error)) {
        sessionChanged();
      }
      else if (error instanceof EditorResponseError && error.status === 429) {
        previewFailed('rateLimited');
      }
      else if (error instanceof EditorResponseError && error.code === 'AI_DESTINATION_AMBIGUOUS') {
        reply({ reply: 'destinationAmbiguous', options: error.destinationOptions, roadTrip: true });
      }
      else if (error instanceof EditorResponseError && error.code === 'AI_DESTINATION_NOT_FOUND') {
        reply({ reply: 'destinationNotFound' });
      }
      else if (error instanceof EditorResponseError && error.code === 'AI_TRIP_DURATION_TOO_SHORT') {
        previewFailed('roadTripDurationTooShort');
      }
      else if (error instanceof EditorResponseError && error.code === 'AI_ROAD_TRIP_FERRY_UNAVAILABLE') {
        previewFailed('ferryUnavailable');
      }
      else if (error instanceof EditorResponseError && error.code === 'AI_PREVIEW_STALE') {
        previewFailed('ferryStale');
      }
      else if (error instanceof EditorResponseError && error.code === 'ROUTE_BUILD_UNAVAILABLE') {
        previewFailed('intercityUnavailable');
      }
      else if (error instanceof EditorResponseError && (error.status === 400 || error.status === 404)) {
        previewFailed('roadTripContextInvalid');
      }
      else {
        previewFailed('previewFailed');
      }
    }
    finally {
      finish(controller);
    }
  }

  async function rebuildWithoutBorders(shown: AiTripPreview, plan: PlannerIntent) {
    const controller = begin('avoidBorders');
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(160_000)]);
    try {
      const csrf = await csrfForOwner(signal);
      const result = await aiTripApi.avoidBorders({ version_token: shown.version_token }, { csrf, signal });
      signal.throwIfAborted();
      if (result.avoid_borders !== true || result.border_data !== 'available' || result.borders?.length !== 0
        || result.city !== shown.city || result.origin_city !== shown.origin_city || result.version_id === shown.version_id
        || result.transport_mode !== shown.transport_mode || (plan.durationScope === 'trip' && result.days.length !== shown.days.length)) {
        previewFailed('borderlessUnavailable');
        return;
      }
      shownIntent = { ...plan, avoidBorders: true };
      intent.value = shownIntent;
      recalculatedDay.value = undefined;
      preview.value = result;
      reply({ reply: 'borderlessReady' });
    }
    catch (error) {
      if (request !== controller) {
        return;
      }
      if (isSessionFailure(error)) {
        sessionChanged();
      }
      else if (isExpired(error)) {
        intent.value = { ...plan, avoidBorders: true };
        feedback.value = 'expired';
      }
      else if (error instanceof EditorResponseError && error.code === 'AI_TRIP_DURATION_TOO_SHORT') {
        intent.value = { ...plan, avoidBorders: true };
        previewFailed('durationTooShort');
      }
      else {
        previewFailed('borderlessUnavailable');
      }
    }
    finally {
      finish(controller);
    }
  }

  async function interpret(offerAction?: RoadTripOfferAction): Promise<AiDialogInterpretation | undefined> {
    const previousFeedback = feedback.value;
    const controller = begin('interpret');
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]);
    try {
      const csrf = await csrfForOwner(signal);
      const turns = messages.value.slice(roadTripToken.value ? -1 : -50).map(message => message.author === 'user'
        ? { role: 'user' as const, text: message.text }
        : { role: 'assistant' as const, text: replyText(message).slice(0, plannerPromptLimit) });
      const selectedOffer = offerAction === 'transit' ? undefined : offerAction;
      const roadVersion = offerAction === 'transit'
        ? undefined
        : selectedOffer?.versionToken ?? (preview.value?.road_trip ? preview.value.version_token : undefined);
      const result = await aiTripApi.interpret({
        messages: turns,
        ...(!offerAction && crossingContext ? { crossing_context: crossingContext } : {}),
        ...(roadTripToken.value
          ? {
              road_trip_token: roadTripToken.value,
              ...(roadVersion ? { version_token: roadVersion } : {}),
              ...(selectedOffer ? { road_trip_offer_ids: selectedOffer.ids } : {}),
            }
          : preview.value ? { version_token: preview.value.version_token } : {}),
      }, { csrf, signal });
      signal.throwIfAborted();
      if (result.action === 'crossing_status') {
        feedback.value = previousFeedback;
        return result;
      }
      if (result.action === 'road_trip' && result.question === 'origin' && !roadTripLocationAttempted) {
        roadTripLocationAttempted = true;
        const locationSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
        try {
          const position = await readGrantedPlannerLocation(locationSignal);
          locationSignal.throwIfAborted();
          if (position) {
            const located = await aiTripApi.interpret({
              messages: turns.slice(-1),
              road_trip_token: result.context_token,
              road_trip_position: position,
            }, { csrf, signal: locationSignal });
            locationSignal.throwIfAborted();
            if (located.action === 'road_trip') {
              return located;
            }
          }
        }
        catch (error) {
          controller.signal.throwIfAborted();
          if (isSessionFailure(error)) {
            throw error;
          }
        }
      }
      return result;
    }
    catch (error) {
      if (request !== controller) {
        return;
      }
      if (isSessionFailure(error)) {
        sessionChanged();
      }
      else if (preview.value && isExpired(error)) {
        intent.value = shownIntent ?? intent.value;
        feedback.value = 'expired';
      }
      else {
        reply({ reply: 'dialogUnavailable' });
      }
    }
    finally {
      finish(controller);
    }
  }

  async function applyInterpretation(result: AiDialogInterpretation) {
    if (result.action === 'crossing_status') {
      crossingContext = undefined;
      if (result.question === 'crossing' && result.date) {
        crossingContext = { date: result.date };
      }
      else if (result.question !== 'crossing' && result.crossing_id) {
        crossingContext = { crossing_id: result.crossing_id };
      }
      reply({ reply: 'crossingStatus', crossing: result });
      return;
    }
    crossingContext = undefined;
    switch (result.action) {
      case 'road_trip': {
        const sameContext = roadTripReady.value && !result.question && !result.ferry_question && !result.ferry_offer && !result.requires_preview
          && JSON.stringify(roadTripContext) === JSON.stringify(result.context);
        if (!sameContext || !stopOfferPreview.value) {
          roadTripToken.value = result.context_token;
        }
        roadTripReady.value = !result.question && !result.ferry_question && !result.ferry_offer;
        roadTripContext = result.context;
        if (sameContext) {
          reply({ reply: 'roadTripUnchanged' });
          return;
        }
        intent.value = null;
        shownIntent = undefined;
        if (!preview.value?.road_trip) {
          preview.value = null;
        }
        roadTripPreviewCurrent.value = false;
        stopOfferPreview.value = undefined;
        recalculatedDay.value = undefined;
        confirmation.value = undefined;
        reply({
          reply: 'roadTrip',
          context: result.context,
          question: result.question,
          originSuggestion: result.origin_suggestion,
          ferryOffer: result.ferry_offer,
          ferryQuestion: result.ferry_question,
        });
        if (roadTripReady.value) {
          await build();
        }
        return;
      }
      case 'plan': {
        if (isRoadTrip.value) {
          preview.value = null;
        }
        roadTripToken.value = undefined;
        roadTripReady.value = false;
        roadTripPreviewCurrent.value = false;
        stopOfferPreview.value = undefined;
        roadTripContext = undefined;
        const preferences = {
          interests: result.interests ?? [],
          placeTypes: result.place_types ?? plannerPlaceTypes,
          avoidBorders: result.avoid_borders,
          days: result.days,
          durationScope: result.duration_scope,
          transportMode: result.transport_mode,
        };
        if (result.origin && 'nearby' in result.origin) {
          intent.value = { ...preferences, origin: { kind: 'nearby' } };
        }
        else if (result.city) {
          intent.value = {
            ...preferences,
            city: result.city,
            country: result.country,
            ...(result.origin ? { origin: { kind: 'city', ...result.origin } } : {}),
          };
        }
        else {
          reply({ reply: 'clarify' });
          return;
        }
        await build();
        return;
      }
      case 'update': {
        const plan = intent.value ?? shownIntent;
        if (!plan) {
          reply({ reply: 'clarify' });
          return;
        }
        if (result.avoid_borders === true && !result.interests && !result.place_types && result.days === undefined
          && !result.duration_scope && !result.transport_mode && plan === shownIntent && preview.value) {
          await rebuildWithoutBorders(preview.value, plan);
          return;
        }
        intent.value = {
          ...plan,
          interests: result.interests ?? plan.interests,
          placeTypes: result.place_types ?? plan.placeTypes,
          avoidBorders: result.avoid_borders ?? plan.avoidBorders,
          days: result.days ?? plan.days,
          durationScope: result.duration_scope ?? plan.durationScope,
          transportMode: result.transport_mode ?? plan.transportMode,
        };
        await build();
        return;
      }
      case 'add_place': {
        const updated = await placeAfter(result.day, result.place_id, result.after_stop_id);
        if (open() && !sessionBlocked.value && feedback.value !== 'recalculateCancelled') {
          reply(updated ? { reply: 'placeUpdated', day: result.day } : { reply: 'placeUpdateFailed' });
        }
        return;
      }
      case 'answer': {
        const shown = preview.value;
        if (!shown) {
          reply({ reply: 'clarify' });
        }
        else if (result.reason === 'directions') {
          reply({ reply: 'directions', city: shown.city, originCity: shown.origin_city });
        }
        else if (shown.borders?.length) {
          reply({ reply: 'borderDocuments' });
        }
        else {
          reply({ reply: shown.border_data === 'available' ? 'alreadyBorderless' : 'borderDataIncomplete' });
        }
        return;
      }
      case 'unchanged':
        reply({ reply: 'alreadyBorderless' });
        return;
      case 'unsupported':
        reply({ reply: 'requestUnsupported' });
        return;
      case 'clarify': {
        const replies = {
          destination: 'clarify',
          duration: 'clarifyDuration',
          intercity_bicycle: 'clarifyIntercityBicycle',
          place: 'clarifyPlace',
          request: 'clarifyRequest',
        } as const;
        reply({ reply: replies[result.reason] });
      }
    }
  }

  async function send(text: string, offerAction?: RoadTripOfferAction) {
    const message = text.trim();
    if (!open() || !message || text.length > plannerPromptLimit || operation.value || confirmation.value || sessionBlocked.value) {
      return;
    }
    const requested = messages.value.length === 0 && !crossingWords.test(message)
      ? resolvePlannerPrompt(message, null, { defaultsOnly: true })
      : null;
    messages.value.push({ author: 'user', text: message });
    prompt.value = '';
    touched.value = false;
    if (requested) {
      intent.value = { ...requested, placeTypes: requested.placeTypes.length ? requested.placeTypes : plannerPlaceTypes };
      await build();
      return;
    }
    const revision = dialogRevision;
    const result = await interpret(offerAction);
    if (result && revision === dialogRevision && open() && !sessionBlocked.value) {
      await applyInterpretation(result);
    }
  }

  async function applyStopOffers(placeIds: readonly string[]) {
    const shown = stopOfferPreview.value;
    if (!shown || !canUseStopOffers.value) {
      return;
    }
    if (!placeIds.length) {
      await send('Продолжить транзитом', 'transit');
      return;
    }
    const ids = [...new Set(placeIds)];
    const names = ids.map(id => stopOffers.value.find(offer => offer.place_id === id)?.name)
      .filter(name => name !== undefined);
    if (names.length !== ids.length) {
      return;
    }
    await send(`Добавь ${names.map(quotedRoadStop).join(', ')}`, { versionToken: shown.versionToken, ids });
  }

  async function refineRoadStop(name: string, option: string) {
    if (previousRoadPreview.value || !preview.value?.road_trip?.unresolved_stops?.some(stop => stop.name === name && stop.options?.includes(option))) {
      return;
    }
    await send(`Замени ${quotedRoadStop(name)} на ${quotedRoadStop(option)}`);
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
        || result.transport_mode !== shown.transport_mode || result.days.length !== shown.days.length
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
    isRoadTrip,
    collectingRoadTrip,
    previousRoadPreview,
    stopOffers,
    canUseStopOffers,
    applyStopOffers,
    refineRoadStop,
    send,
    build,
    placeAfter,
    save,
    cancel,
    reset,
  };
}
