import {
  createHmac,
  timingSafeEqual,
} from 'node:crypto';
import type { LonLat } from '../geo/providers/geometry.js';
import { BffProblem } from '../http/bff-problem.js';
import type { AiDialogInput } from './ai-dialog-intent.js';
import type { RoadTripContext } from './road-trip-context.js';
import {
  nextRoadTripQuestion,
  startsRoadTrip,
  updateRoadTrip,
} from './road-trip-context.js';

export const maximumRoadTripTokenLength = 6000;
const originLookupTimeoutMs = 7_000;
const encoded = /^[A-Za-z0-9_-]+$/u;
type State = { ownerId: string; context: RoadTripContext; originSuggestion?: string };
type ResolveOrigin = (position: LonLat, signal: AbortSignal) => Promise<string | undefined>;

export class AiRoadTripDialog {
  private originLookupPending = false;

  constructor(private readonly signingKey: Buffer, private readonly resolveOrigin?: ResolveOrigin) {}

  readyContext(ownerId: string, token: string) {
    if (!token || token.length > maximumRoadTripTokenLength) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const { context } = this.read(token, ownerId);
    if (nextRoadTripQuestion(context)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return context;
  }

  async interpret(ownerId: string, input: AiDialogInput, signal: AbortSignal) {
    const text = input.messages.at(-1)!.text;
    if (!input.roadTripToken && !startsRoadTrip(text)) {
      return;
    }
    const state: State = input.roadTripToken
      ? this.read(input.roadTripToken, ownerId)
      : { ownerId, context: {} };
    let { context, originSuggestion } = state;
    const question = nextRoadTripQuestion(context, originSuggestion);
    if (input.roadTripPosition) {
      if (question !== 'origin') {
        throw new BffProblem('INVALID_REQUEST');
      }
      originSuggestion = await this.suggestOrigin(input.roadTripPosition, signal);
    }
    else {
      context = updateRoadTrip(context, text, question, originSuggestion);
      if (context.origin || (question === 'confirm_origin' && /^(?:нет|не|другой город)(?=\s|[,.;!?]|$)/iu.test(text.trim()))) {
        originSuggestion = undefined;
      }
    }
    signal.throwIfAborted();
    const next = nextRoadTripQuestion(context, originSuggestion);
    return {
      action: 'road_trip' as const,
      context_token: this.issue({ ownerId, context, originSuggestion }),
      context,
      ...(next ? { question: next } : {}),
      ...(next === 'confirm_origin' ? { origin_suggestion: originSuggestion } : {}),
    };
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
