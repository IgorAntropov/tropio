import { setTimeout as delay } from 'node:timers/promises';
import type { GeoProviders } from '../geo/providers/index.js';
import { BffProblem } from '../http/bff-problem.js';
import type { AiCity } from './ai-destinations.js';
import type { AiPreviewSnapshot } from './ai-preview-versions.js';
import type {
  AiCandidate,
  AiInterest,
  AiPlaceType,
  AiPreviewProviders,
  AiSuggestedPlace,
} from './preview-providers.js';
import {
  addWalkingStop,
  optimizeWalkingOrder,
  summarizeWalkingSections,
} from './walking-order.js';

export interface AiPreviewQuery {
  city: AiCity;
  interests: readonly AiInterest[];
  placeTypes: readonly AiPlaceType[];
}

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

  preview(query: AiPreviewQuery, clientSignal: AbortSignal): Promise<AiPreviewSnapshot> {
    const { city, interests, placeTypes } = query;
    return this.run(clientSignal, this.timeoutMs, async (signal) => {
      signal.throwIfAborted();
      const found = await this.providers.findCandidates(interests, signal, city);
      const byId = new Map(found.map(place => [place.id, place]));
      const counts = new Map<string, number>();
      for (const place of byId.values()) {
        counts.set(place.area, (counts.get(place.area) ?? 0) + 1);
      }
      if (counts.size !== 3 || [...counts.values()].some(count => count < 3)) {
        throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
      }
      signal.throwIfAborted();
      const plan = selectedDays(await this.providers.assignDays([...byId.values()], interests, signal, city), byId);
      const plannedIds = new Set(plan.flatMap(day => day.stops.map(stop => stop.id)));
      const graphVersion = await this.geo.routingGraph(signal);
      const days = [];
      for (const { area, stops } of plan) {
        const reserves = [...byId.values()].filter(candidate => candidate.area === area && !plannedIds.has(candidate.id));
        const route = await optimizeWalkingOrder(
          stops.map(stop => stop.position),
          this.walk(graphVersion, signal),
          signal,
          reserves.map(stop => stop.position),
        );
        if (route.graph_version !== graphVersion) {
          throw new BffProblem('DEPENDENCY_UNAVAILABLE');
        }
        days.push({
          description: area,
          sections: route.sections,
          stops: route.order.map(index => index < stops.length ? stops[index]! : reserves[index - stops.length]!),
          suggestions: [] as AiSuggestedPlace[],
        });
      }
      await delay(this.routeIntervalMs, undefined, { signal });
      if (await this.geo.routingGraph(signal) !== graphVersion) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }

      if (placeTypes.length && this.providers.findSuggestions) {
        const excludedSources = days.flatMap(day => day.stops.map(stop => stop.sourceUrl));
        const suggestionSignal = AbortSignal.any([signal, AbortSignal.timeout(18_000)]);
        for (const day of days) {
          if (suggestionSignal.aborted) {
            break;
          }
          try {
            day.suggestions = await this.providers.findSuggestions({
              city,
              area: day.description,
              geometry: summarizeWalkingSections(day.sections).geometry,
              placeTypes,
              excludedSources,
            }, suggestionSignal);
            excludedSources.push(...day.suggestions.map(place => place.sourceUrl));
          }
          catch {
            clientSignal.throwIfAborted();
          }
        }
      }
      clientSignal.throwIfAborted();
      return { city, graphVersion, days };
    });
  }

  recalculate(snapshot: AiPreviewSnapshot, dayNumber: number, placeId: string, clientSignal: AbortSignal): Promise<AiPreviewSnapshot> {
    const dayIndex = dayNumber - 1;
    const day = snapshot.days[dayIndex];
    const place = day?.suggestions?.find(suggestion => suggestion.id === placeId);
    if (!snapshot.city || !day || !place || snapshot.days.some(item => item.stops.some(stop => stop.sourceUrl === place.sourceUrl))) {
      throw new BffProblem('NOT_FOUND');
    }
    return this.run(clientSignal, 45_000, async (signal) => {
      const { graphVersion } = snapshot;
      if (await this.geo.routingGraph(signal) !== graphVersion) {
        throw new BffProblem('AI_PREVIEW_STALE');
      }
      const route = await addWalkingStop(day.stops.map(stop => stop.position), place.position, this.walk(graphVersion, signal), signal);
      await delay(this.routeIntervalMs, undefined, { signal });
      if (await this.geo.routingGraph(signal) !== graphVersion) {
        throw new BffProblem('AI_PREVIEW_STALE');
      }
      const stops = [...day.stops, place];
      const days = snapshot.days.map((item, index) => {
        const suggestions = item.suggestions?.filter(suggestion => suggestion.sourceUrl !== place.sourceUrl);
        if (index !== dayIndex) {
          return { ...item, suggestions };
        }
        return {
          ...item,
          stops: route.order.map(position => stops[position]!),
          sections: route.sections,
          suggestions,
        };
      });
      return { city: snapshot.city, graphVersion, days };
    });
  }

  private walk(graphVersion: string, signal: AbortSignal): GeoProviders['preview'] {
    return async (request) => {
      await delay(this.routeIntervalMs, undefined, { signal });
      return this.geo.preview({ ...request, signal, graphVersion });
    };
  }

  private async run<T>(clientSignal: AbortSignal, timeoutMs: number, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (this.active) {
      throw new BffProblem('RATE_LIMITED', { retryAfter: 5 });
    }
    this.active = true;
    try {
      return await operation(AbortSignal.any([clientSignal, AbortSignal.timeout(timeoutMs)]));
    }
    finally {
      this.active = false;
    }
  }
}
