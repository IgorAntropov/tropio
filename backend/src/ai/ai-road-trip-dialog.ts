import {
  createHmac,
  timingSafeEqual,
} from 'node:crypto';
import type { LonLat } from '../geo/providers/geometry.js';
import { BffProblem } from '../http/bff-problem.js';
import type { AiDialogInput } from './ai-dialog-intent.js';
import type { AiPreviewVersions } from './ai-preview-versions.js';
import type { RoadTripContext } from './road-trip-context.js';
import {
  containsRoadTripInstructions,
  maximumRoadTripStops,
  nextRoadTripQuestion,
  startsRoadTrip,
  updateRoadTrip,
} from './road-trip-context.js';
import type { RoadTripCrossingDialog } from './road-trip-crossing-dialog.js';
import {
  roadTripExpenseContextDigest,
  roadTripExpenseScope,
} from './road-trip-expense-scope.js';
import {
  ferryOffer,
  ferryQuestion,
  requestsFerryRefresh,
  updateFerryContext,
  withoutFerryClause,
} from './road-trip-vehicle-ferry.js';
import type { VehicleFerryProvider } from './road-trip-vehicle-ferry.js';

export const maximumRoadTripTokenLength = 16_000;
const originLookupTimeoutMs = 7_000;
const encoded = /^[A-Za-z0-9_-]+$/u;
type State = { ownerId: string; context: RoadTripContext; originSuggestion?: string };
type ResolveOrigin = (position: LonLat, signal: AbortSignal) => Promise<string | undefined>;

export class AiRoadTripDialog {
  private originLookupPending = false;

  constructor(
    private readonly signingKey: Buffer,
    private readonly resolveOrigin?: ResolveOrigin,
    private readonly versions?: AiPreviewVersions,
    private readonly crossing?: RoadTripCrossingDialog,
    private readonly vehicleFerry?: VehicleFerryProvider,
  ) {}

  readyContext(ownerId: string, token: string) {
    if (!token || token.length > maximumRoadTripTokenLength) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const { context } = this.read(token, ownerId);
    if (nextRoadTripQuestion(context) || ferryQuestion(context)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return context;
  }

  interpretCrossing(ownerId: string, input: AiDialogInput, signal: AbortSignal) {
    if (!this.crossing || input.roadTripPosition || input.roadTripOfferIds) {
      return;
    }
    if (input.roadTripToken) {
      const { context } = this.read(input.roadTripToken, ownerId);
      if (context.ferry && requestsFerryRefresh(input.messages.at(-1)!.text)) {
        return;
      }
    }
    return this.crossing.interpret(input.messages.at(-1)!.text, input.crossingContext, signal);
  }

  async interpret(ownerId: string, input: AiDialogInput, signal: AbortSignal) {
    const text = input.messages.at(-1)!.text;
    if (!input.roadTripToken && !startsRoadTrip(text)) {
      return;
    }
    const state: State = input.roadTripToken
      ? this.read(input.roadTripToken, ownerId)
      : { ownerId, context: { suggest_stops: true } };
    let { context, originSuggestion } = state;
    const question = nextRoadTripQuestion(context, originSuggestion);
    if (input.roadTripPosition) {
      if (question !== 'origin') {
        throw new BffProblem('INVALID_REQUEST');
      }
      originSuggestion = await this.suggestOrigin(input.roadTripPosition, signal);
    }
    else if (input.roadTripOfferIds) {
      context = this.chooseOffers(ownerId, context, input);
    }
    else {
      context = this.reuseVerifiedStops(ownerId, context, input);
      const generalText = this.vehicleFerry && !containsRoadTripInstructions(text) ? withoutFerryClause(text) : text;
      const candidate = updateRoadTrip(context, generalText, question, originSuggestion);
      const updated = generalText !== text && !ferryOffer(this.vehicleFerry, candidate)
        ? updateRoadTrip(context, text, question, originSuggestion)
        : candidate;
      if (updated !== context) {
        updateFerryContext(context, updated, text, ferryOffer(this.vehicleFerry, updated));
      }
      context = this.bindExpenseTotals(ownerId, input, context, updated);
      if (context.origin || (question === 'confirm_origin' && /^(?:нет|не|другой город)(?=\s|[,.;!?]|$)/iu.test(text.trim()))) {
        originSuggestion = undefined;
      }
    }
    signal.throwIfAborted();
    const next = nextRoadTripQuestion(context, originSuggestion);
    const { ferry, ferryDismissed, ferryOffered, expenseScope, ...visible } = context;
    const visibleContext = { ...visible, stops: context.stops?.map(({ name, visit_minutes }) => ({ name, visit_minutes })), ...(ferry ? { ferry_requested: true as const } : {}) };
    const pendingFerry = next ? undefined : ferryQuestion(context);
    const offer = !next && !ferry && !ferryDismissed && !ferryOffered ? ferryOffer(this.vehicleFerry, context) : undefined;
    const needsRefresh = JSON.stringify(ferry) !== JSON.stringify(state.context.ferry) || (ferry && requestsFerryRefresh(text))
      || (expenseScope && expenseScope !== state.context.expenseScope);
    return {
      action: 'road_trip' as const,
      context_token: this.issue({ ownerId, context: offer ? { ...context, ferryOffered: true } : context, originSuggestion }),
      context: visibleContext,
      ...(!next && !pendingFerry && needsRefresh ? { requires_preview: true as const } : {}),
      ...(next ? { question: next } : {}),
      ...(next === 'confirm_origin' ? { origin_suggestion: originSuggestion } : {}),
      ...(pendingFerry ? { ferry_question: pendingFerry } : {}),
      ...(offer ? { ferry_offer: { name: offer.name } } : {}),
    };
  }

  private bindExpenseTotals(ownerId: string, input: AiDialogInput, previous: RoadTripContext, next: RoadTripContext) {
    const newVisits = next.visits_total !== undefined && next.visits_total !== previous.visits_total;
    const newRoadFees = next.road_fees_total !== undefined && next.road_fees_total !== previous.road_fees_total;
    if (!newVisits && !newRoadFees) {
      return next;
    }
    const version = input.version && input.roadTripToken && this.versions?.read(input.version, ownerId);
    if (!version || !input.roadTripToken || !version.roadTrip || version.expiresAt <= Date.now()
      || version.roadTripExpenseContextDigest !== roadTripExpenseContextDigest(next)) {
      if (newVisits) {
        delete next.visits_total;
      }
      if (newRoadFees) {
        delete next.road_fees_total;
      }
      return next;
    }
    const scope = roadTripExpenseScope(version.days);
    if (scope !== previous.expenseScope && !newVisits) {
      delete next.visits_total;
    }
    if (scope !== previous.expenseScope && !newRoadFees) {
      delete next.road_fees_total;
    }
    next.expenseScope = scope;
    return next;
  }

  private reuseVerifiedStops(ownerId: string, context: RoadTripContext, input: AiDialogInput): RoadTripContext {
    if (!input.version || !input.roadTripToken || !context.stops?.length) {
      return context;
    }
    const version = this.versions?.read(input.version, ownerId);
    if (!version?.verifiedRoadTripStops?.length || version.roadTripOfferContextToken !== input.roadTripToken) {
      return context;
    }
    const verified = new Map(version.verifiedRoadTripStops.map(stop => [stop.name, stop.offeredPlace]));
    return { ...context, stops: context.stops.map((stop) => {
      const offeredPlace = verified.get(stop.name);
      return offeredPlace ? { ...stop, offeredPlace } : stop;
    }) };
  }

  private chooseOffers(ownerId: string, context: RoadTripContext, input: AiDialogInput): RoadTripContext {
    if (!input.version || !input.roadTripToken || !context.suggest_stops || nextRoadTripQuestion(context)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const version = this.versions?.read(input.version, ownerId);
    if (!version || version.expiresAt <= Date.now() || version.roadTripOfferContextToken !== input.roadTripToken) {
      throw new BffProblem('NOT_FOUND');
    }
    const stops = [...(context.stops ?? [])];
    const offers = (input.roadTripOfferIds ?? []).map((id) => {
      const offered = version.roadTrip?.stop_offers?.find(offer => offer.place_id === id);
      if (!offered) {
        throw new BffProblem('NOT_FOUND');
      }
      return offered;
    }).sort((left, right) => (left.routeOrder ?? 0) - (right.routeOrder ?? 0));
    for (const offered of offers) {
      stops.push({ name: offered.name, offeredPlace: {
        id: offered.place_id,
        name: offered.name,
        sourceUrl: offered.source_url,
        position: offered.position,
        category: offered.category,
        area: '',
      } });
    }
    if (stops.length > maximumRoadTripStops) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const next = { ...context, stops, suggest_stops: false };
    delete next.visits_total;
    delete next.road_fees_total;
    delete next.expenseScope;
    return next;
  }

  private async suggestOrigin(position: LonLat, signal: AbortSignal) {
    const resolveOrigin = this.resolveOrigin;
    if (!resolveOrigin || this.originLookupPending) {
      return;
    }
    signal.throwIfAborted();
    const coarse = { lon: Number(position.lon.toFixed(3)), lat: Number(position.lat.toFixed(3)) };
    const lookupSignal = AbortSignal.any([signal, AbortSignal.timeout(originLookupTimeoutMs)]);
    let removeAbortListener: (() => void) | undefined;
    const stopped = new Promise<undefined>((resolve) => {
      const abort = () => resolve(undefined);
      lookupSignal.addEventListener('abort', abort, { once: true });
      removeAbortListener = () => lookupSignal.removeEventListener('abort', abort);
    });
    this.originLookupPending = true;
    const lookup = Promise.resolve().then(() => resolveOrigin(coarse, lookupSignal)).catch(() => undefined).finally(() => {
      this.originLookupPending = false;
    });
    try {
      const city = await Promise.race([lookup, stopped]);
      return city && city.length <= 80 ? city : undefined;
    }
    finally {
      removeAbortListener?.();
    }
  }

  private issue(state: State): string {
    const payload = Buffer.from(JSON.stringify(state)).toString('base64url');
    return `${payload}.${this.sign(payload).toString('base64url')}`;
  }

  private read(token: string, ownerId: string): State {
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined || !encoded.test(payload) || !encoded.test(signature)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const received = Buffer.from(signature, 'base64url');
    const expected = this.sign(payload);
    if (received.length !== expected.length || received.toString('base64url') !== signature || !timingSafeEqual(received, expected)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const state = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as State;
    if (state.ownerId !== ownerId) {
      throw new BffProblem('NOT_FOUND');
    }
    return state;
  }

  private sign(payload: string) {
    return createHmac('sha256', this.signingKey).update('tropio-ai-road-trip-context-v1.').update(payload).digest();
  }
}
