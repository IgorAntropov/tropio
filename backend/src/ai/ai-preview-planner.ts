import { setTimeout as delay } from 'node:timers/promises';
import type { GeoProviders } from '../geo/providers/index.js';
import { BffProblem } from '../http/bff-problem.js';
import type {
  AiCandidate,
  AiInterest,
  AiPreviewProviders,
} from './preview-providers.js';
import { optimizeWalkingOrder } from './walking-order.js';

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function selectedDays(raw: unknown, candidates: ReadonlyMap<string, AiCandidate>) {
  const plan = record(raw);
  if (!plan || Object.keys(plan).length !== 1 || !Array.isArray(plan.days) || plan.days.length !== 3) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  const areas = new Set<string>();
  const used = new Set<string>();
  return plan.days.map((value: unknown, index: number) => {
    const day = record(value);
    if (!day || Object.keys(day).length !== 2 || day.day !== index + 1
      || !Array.isArray(day.stop_ids) || day.stop_ids.length !== 3) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    const stops = day.stop_ids.map((id: unknown) => {
      if (typeof id !== 'string' || used.has(id)) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      const stop = candidates.get(id);
      if (!stop) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      used.add(id);
      return stop;
    });
    const area = stops[0]!.area;
    if (areas.has(area) || stops.some(stop => stop.area !== area)) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    areas.add(area);
    return { day: index + 1, area, stops };
  });
}

export class AiPreviewPlanner {
  private active = false;

  constructor(
    private readonly providers: AiPreviewProviders,
    private readonly geo: Pick<GeoProviders, 'preview' | 'routingGraph'>,
    private readonly routeIntervalMs = 1100,
    private readonly timeoutMs = 75_000,
  ) {}

  async preview(interests: readonly AiInterest[], clientSignal: AbortSignal) {
    if (this.active) {
      throw new BffProblem('RATE_LIMITED', { retryAfter: 5 });
    }
    this.active = true;
    const signal = AbortSignal.any([clientSignal, AbortSignal.timeout(this.timeoutMs)]);
    try {
      signal.throwIfAborted();
      const found = await this.providers.findCandidates(interests, signal);
      const byId = new Map(found.map(place => [place.id, place]));
      const counts = new Map<string, number>();
      for (const place of byId.values()) {
        counts.set(place.area, (counts.get(place.area) ?? 0) + 1);
      }
      if (counts.size !== 3 || [...counts.values()].some(count => count < 3)) {
        throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
      }
      signal.throwIfAborted();
      const plan = selectedDays(await this.providers.assignDays([...byId.values()], interests, signal), byId);
      const graph = await this.geo.routingGraph(signal);
      const days = [];
      for (const { day, area, stops } of plan) {
        const { order, ...route } = await optimizeWalkingOrder(stops.map(stop => stop.position), async (request) => {
          await delay(this.routeIntervalMs, undefined, { signal });
          return this.geo.preview({ ...request, signal, graphVersion: graph });
        }, signal);
        if (route.graph_version !== graph) {
          throw new BffProblem('DEPENDENCY_UNAVAILABLE');
        }
        days.push({
          day,
          area,
          ...route,
          stops: order.map((index) => {
            const { id, name, category, position, sourceUrl } = stops[index]!;
            return {
              id,
              name,
              category,
              position,
              source_url: sourceUrl,
            };
          }),
        });
      }
      await delay(this.routeIntervalMs, undefined, { signal });
      if (await this.geo.routingGraph(signal) !== graph) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return { city: 'Томск' as const, transport_mode: 'foot' as const, days };
    }
    finally {
      this.active = false;
    }
  }
}
