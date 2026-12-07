import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { distanceBetween } from '../geo/providers/geometry.js';
import type {
  GeoProviders,
  LonLat,
  PreviewRequest,
} from '../geo/providers/index.js';
import { BffProblem } from '../http/bff-problem.js';
import {
  aiCities,
  defaultAiProgramDays,
} from './ai-destinations.js';
import type {
  AiImportDay,
  AiPreviewSnapshot,
} from './ai-preview-versions.js';
import { completeBorderData } from './ai-preview-versions.js';
import type {
  AiDurationScope,
  AiProgramTransport,
} from './ai-program-options.js';
import { maximumAiProgramDays } from './ai-program-options.js';
import {
  connectHotelWalk,
  planIntercityDays,
  splitIntercityDays,
} from './intercity-preview.js';
import type {
  AiCandidate,
  AiInterest,
  AiPlaceType,
  AiPreviewProviders,
} from './preview-providers.js';
import {
  aiPlaceTypes,
  isNearbyPlaceCategory,
} from './preview-providers.js';
import {
  addWalkingStop,
  buildWalkingOrder,
  connectWalkingSections,
  optimizeWalkingOrder,
  summarizeWalkingSections,
  walkingSnapToleranceM,
} from './walking-order.js';

export interface AiPreviewQuery {
  city?: string;
  country?: string;
  origin?: { position: LonLat } | { city: string; country?: string };
  interests: readonly AiInterest[];
  placeTypes?: readonly AiPlaceType[];
  avoidBorders?: boolean;
  days?: number;
  durationScope?: AiDurationScope;
  transportMode?: AiProgramTransport;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function selectedDays(raw: unknown, candidates: ReadonlyMap<string, AiCandidate>, count: number) {
  const plan = record(raw);
  if (!plan || Object.keys(plan).length !== 1 || !Array.isArray(plan.days) || plan.days.length !== count) {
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

function withProgramProfile(day: AiImportDay, transportMode: AiProgramTransport): AiImportDay {
  if (transportMode === 'foot') {
    return day;
  }
  return {
    ...day,
    sections: day.sections.map(section => section.transportMode === 'car' ? section : { ...section, transportMode }),
  };
}

async function linkWalkingDays(previous: AiImportDay, day: AiImportDay, walk: GeoProviders['preview'], signal: AbortSignal) {
  const connector = await connectWalkingSections(previous.sections.at(-1)!, day.sections[0]!, walk, signal);
  return {
    ...day,
    stops: [previous.stops.at(-1)!, ...day.stops],
    sections: [connector, ...day.sections],
  };
}

async function linkInitialWalkingDay(previous: AiImportDay, day: AiImportDay, walk: GeoProviders['preview'], signal: AbortSignal) {
  for (const [index] of day.stops.entries()) {
    try {
      if (index === 0) {
        return await linkWalkingDays(previous, day, walk, signal);
      }
      const stops = [...day.stops.slice(index), ...day.stops.slice(0, index)];
      const route = await buildWalkingOrder(stops.map(stop => stop.position), walk, signal);
      return await linkWalkingDays(previous, { ...day, stops, sections: route.sections }, walk, signal);
    }
    catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof BffProblem) || error.code !== 'ROUTE_BUILD_UNAVAILABLE') {
        throw error;
      }
    }
  }
  throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
}

async function startWalkingDay(stop: AiImportDay['stops'][number], day: AiImportDay, walk: GeoProviders['preview'], signal: AbortSignal) {
  const [lon, lat] = day.sections[0]!.geometry[0]!;
  try {
    const connector = await buildWalkingOrder([stop.position, { lon, lat }], walk, signal);
    const [endLon, endLat] = connector.geometry.at(-1)!;
    if (distanceBetween({ lon: endLon, lat: endLat }, { lon, lat }) <= walkingSnapToleranceM) {
      const section = connector.sections[0]!;
      section.geometry = [...section.geometry.slice(0, -1), [lon, lat]];
      return { ...day, stops: [stop, ...day.stops], sections: [section, ...day.sections] };
    }
  }
  catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof BffProblem) || error.code !== 'ROUTE_BUILD_UNAVAILABLE') {
      throw error;
    }
  }
  const stops = [stop, ...day.stops];
  const route = await buildWalkingOrder(stops.map(item => item.position), walk, signal);
  return { ...day, stops, sections: route.sections };
}

async function startInitialWalkingDay(stop: AiImportDay['stops'][number], day: AiImportDay, walk: GeoProviders['preview'], signal: AbortSignal) {
  try {
    return await startWalkingDay(stop, day, walk, signal);
  }
  catch (error) {
    if (!(error instanceof BffProblem) || error.code !== 'ROUTE_BUILD_UNAVAILABLE') {
      throw error;
    }
  }
  const original = day.stops;
  const alternatives = original.flatMap((first, index) => {
    const following = original.filter(item => item !== first);
    return index === 0 ? [[first, ...following.toReversed()]] : [[first, ...following], [first, ...following.toReversed()]];
  });
  for (const order of alternatives) {
    try {
      const stops = [stop, ...order];
      const route = await buildWalkingOrder(stops.map(item => item.position), walk, signal);
      return { ...day, stops, sections: route.sections };
    }
    catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof BffProblem) || error.code !== 'ROUTE_BUILD_UNAVAILABLE') {
        throw error;
      }
    }
  }
  throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
}

function sameDayFinish(previous: AiImportDay, next: AiImportDay) {
  const [previousLon, previousLat] = previous.sections.at(-1)!.geometry.at(-1)!;
  const [nextLon, nextLat] = next.sections.at(-1)!.geometry.at(-1)!;
  return previous.stops.at(-1)?.id === next.stops.at(-1)?.id && previousLon === nextLon && previousLat === nextLat;
}

function hasNoBorderCrossings(day: AiImportDay) {
  return day.sections.length > 0 && day.sections.every(section => completeBorderData(section) && section.borders?.length === 0);
}

function requireNoBorderCrossings(days: readonly AiImportDay[]) {
  if (!days.every(hasNoBorderCrossings)) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
}

async function verifyWalkingDay(day: AiImportDay, walk: GeoProviders['preview'], signal: AbortSignal): Promise<AiImportDay> {
  if (day.stops.length < 2) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  if (hasNoBorderCrossings(day)) {
    return day;
  }
  const route = await buildWalkingOrder(day.stops.map(stop => stop.position), walk, signal);
  return { ...day, sections: route.sections };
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
    const { city, country, interests, origin, avoidBorders, durationScope, transportMode = 'foot' } = query;
    const requestedDays = query.days ?? defaultAiProgramDays;
    if (!Number.isInteger(requestedDays) || requestedDays < 1 || requestedDays > maximumAiProgramDays) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const { providers, geo, routeIntervalMs } = this;
    return this.run(clientSignal, origin && 'city' in origin ? Math.max(this.timeoutMs, 150_000) : this.timeoutMs, async (signal) => {
      signal.throwIfAborted();
      const nearby = origin && 'position' in origin ? origin.position : undefined;
      const intercity = origin && 'city' in origin ? origin : undefined;
      const totalTrip = Boolean(intercity && durationScope === 'trip');
      const pilot = country || !city || requestedDays > defaultAiProgramDays
        ? undefined
        : aiCities.find(name => name.toLowerCase() === city.toLowerCase());
      const search = requestedDays === defaultAiProgramDays && !totalTrip
        ? [] as const
        : [{ days: requestedDays, ...(totalTrip ? { minimumDays: 1 } : {}) }] as const;
      const resolved = nearby
        ? await this.providers.resolveNearby?.(nearby, interests, signal, ...search)
        : !pilot && city ? await this.providers.resolveDestination?.(city, country, interests, signal, ...search) : undefined;
      const verifiedDestination = resolved?.destination ?? pilot;
      if (!verifiedDestination) {
        throw new BffProblem('AI_DESTINATION_NOT_FOUND');
      }
      const destination = verifiedDestination;
      const placeTypes = query.placeTypes ?? (resolved ? aiPlaceTypes : []);
      const found = resolved?.candidates ?? await this.providers.findCandidates(interests, signal, pilot);
      const anchor = found[0];
      if (!anchor) {
        throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
      }
      const candidates = new Map(found.map(place => [place.id, place]));
      const counts = new Map<string, number>();
      for (const place of candidates.values()) {
        counts.set(place.area, (counts.get(place.area) ?? 0) + 1);
      }
      const eligible = [...candidates.values()].filter(place => counts.get(place.area)! >= 3);
      const numberOfAreas = new Set(eligible.map(place => place.area)).size;
      if (!totalTrip && numberOfAreas < requestedDays) {
        throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
      }
      const graphVersion = await this.geo.routingGraph(signal);
      const walk = this.walk(graphVersion, signal, avoidBorders, transportMode);
      const programs = new Map<number, Promise<AiImportDay[]>>();
      const program = totalTrip ? { anchor, totalDays: requestedDays, build: getProgram } : await getProgram(requestedDays);
      const start = intercity ? await this.providers.resolveOrigin?.(intercity.city, intercity.country, signal) : undefined;
      if (intercity && !start) {
        throw new BffProblem('AI_DESTINATION_NOT_FOUND');
      }
      const intercityPlan = start
        ? await planIntercityDays(
            start,
            program,
            graphVersion,
            request => this.previewRoute(request, avoidBorders),
            (position, lookupSignal, radiusKm) => this.providers.findOvernightHotels?.(position, lookupSignal, radiusKm) ?? Promise.resolve([]),
            walk,
            (prior, next) => linkInitialWalkingDay(prior, next, walk, signal),
            signal,
            { findWaypoints: this.providers.findDrivingWaypoints?.bind(this.providers) },
          )
        : undefined;
      const completed = intercityPlan?.days ?? await getProgram(requestedDays);
      if (avoidBorders) {
        requireNoBorderCrossings(completed);
      }
      if (origin && await this.geo.routingGraph(signal) !== graphVersion) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      const usedSources = new Set(completed.flatMap(day => day.stops.map(stop => stop.sourceUrl)));
      clientSignal.throwIfAborted();
      return {
        city: resolved?.destination.name ?? pilot,
        country: resolved?.destination.country,
        center: resolved?.destination.center,
        linkedDays: true,
        ...(avoidBorders ? { avoidBorders: true } : {}),
        ...(transportMode === 'bicycle' ? { transportMode } : {}),
        ...(durationScope ? { durationScope, requestedDays } : {}),
        originCity: start?.name,
        overnightBaseUnavailable: intercityPlan?.overnightBaseUnavailable,
        graphVersion,
        days: completed.map(day => withProgramProfile({
          ...day,
          suggestions: day.suggestions?.filter(place => !usedSources.has(place.sourceUrl)),
        }, transportMode)),
      };

      function getProgram(count: number) {
        let pending = programs.get(count);
        if (!pending) {
          pending = buildProgram(count);
          programs.set(count, pending);
        }
        return pending;
      }

      async function buildProgram(this: void, count: number): Promise<AiImportDay[]> {
        if (numberOfAreas < count) {
          throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
        }
        signal.throwIfAborted();
        const byId = new Map(eligible.map(place => [place.id, place]));
        const selection = count === defaultAiProgramDays && transportMode === 'foot'
          ? [] as const
          : [{ days: count, transportMode }] as const;
        const plan = selectedDays(await providers.assignDays([...byId.values()], interests, signal, destination, ...selection), byId, count);
        const plannedIds = new Set(plan.flatMap(day => day.stops.map(stop => stop.id)));
        const usedPlannedSources = new Set(plan.flatMap(day => day.stops.map(stop => stop.sourceUrl)));
        const days: AiImportDay[] = [];
        for (const { area, stops } of plan) {
          const reserves = [...byId.values()].filter(candidate => candidate.area === area && !plannedIds.has(candidate.id));
          const optimize = () => optimizeWalkingOrder(stops.map(stop => stop.position), walk, signal, reserves.map(stop => stop.position));
          const route = await optimize().catch(async (error: unknown) => {
            if (!(error instanceof BffProblem) || error.code !== 'ROUTE_BUILD_UNAVAILABLE' || !resolved || !providers.findDistrictAlternatives) {
              throw error;
            }
            const reservedSources = new Set([...reserves.map(stop => stop.sourceUrl), ...usedPlannedSources]);
            const extra = await providers.findDistrictAlternatives(resolved.destination, area, reservedSources, signal);
            if (!extra.length) {
              throw error;
            }
            reserves.push(...extra);
            return optimize();
          });
          if (route.graph_version !== graphVersion) {
            throw new BffProblem('DEPENDENCY_UNAVAILABLE');
          }
          const day = {
            description: area,
            sections: route.sections,
            stops: route.order.map(index => index < stops.length ? stops[index]! : reserves[index - stops.length]!),
            suggestions: [],
          };
          day.stops.forEach(stop => usedPlannedSources.add(stop.sourceUrl));
          const previous = days.at(-1);
          if (previous && !intercity) {
            days.push(await linkInitialWalkingDay(previous, day, walk, signal));
          }
          else if (nearby && !previous) {
            const stop = {
              id: randomUUID(),
              category: 'current_location',
              name: 'Твоя геопозиция',
              position: nearby,
            };
            days.push(await startInitialWalkingDay(stop, day, walk, signal));
          }
          else {
            days.push(day);
          }
        }
        await delay(routeIntervalMs, undefined, { signal });
        if (await geo.routingGraph(signal) !== graphVersion) {
          throw new BffProblem('DEPENDENCY_UNAVAILABLE');
        }
        if (placeTypes.length && providers.findSuggestions) {
          const excludedSources = days.flatMap(day => day.stops.flatMap(stop => stop.sourceUrl ?? []));
          const suggestionSignal = AbortSignal.any([signal, AbortSignal.timeout(18_000)]);
          for (const [index, day] of days.entries()) {
            if (suggestionSignal.aborted) {
              break;
            }
            try {
              day.suggestions = await providers.findSuggestions({
                city: destination,
                area: day.description,
                geometry: summarizeWalkingSections(day.sections.slice(index > 0 && !intercity ? 1 : 0)).geometry,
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
        return days;
      }
    });
  }

  rebuildWithoutBorders(snapshot: AiPreviewSnapshot, clientSignal: AbortSignal): Promise<AiPreviewSnapshot> {
    return this.run(clientSignal, snapshot.originCity ? Math.max(this.timeoutMs, 150_000) : this.timeoutMs, async (signal) => {
      const { graphVersion, transportMode = 'foot' } = snapshot;
      if (await this.geo.routingGraph(signal) !== graphVersion) {
        throw new BffProblem('AI_PREVIEW_STALE');
      }
      signal.throwIfAborted();
      if (snapshot.days.every(hasNoBorderCrossings)) {
        return { ...snapshot, avoidBorders: true };
      }

      const walk = this.walk(graphVersion, signal, true, transportMode);
      let days: readonly AiImportDay[];
      let overnightBaseUnavailable = snapshot.overnightBaseUnavailable;
      if (snapshot.originCity) {
        const { start, base, walkingDays } = splitIntercityDays(snapshot.days, overnightBaseUnavailable);
        const build = async (count: number) => {
          if (count > walkingDays.length) {
            throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
          }
          const verified: AiImportDay[] = [];
          for (const day of walkingDays.slice(0, count)) {
            verified.push(await verifyWalkingDay(day, walk, signal));
          }
          return verified;
        };
        const program = snapshot.durationScope === 'trip' && snapshot.requestedDays
          ? { anchor: walkingDays[0]!.stops[0]!, totalDays: snapshot.requestedDays, build }
          : await build(walkingDays.length);
        const intercity = await planIntercityDays(
          start,
          program,
          graphVersion,
          request => this.previewRoute(request, true),
          (position, lookupSignal, radiusKm) => this.providers.findOvernightHotels?.(position, lookupSignal, radiusKm) ?? Promise.resolve([]),
          walk,
          (previous, next) => linkWalkingDays(previous, next, walk, signal),
          signal,
          { revision: { base }, findWaypoints: this.providers.findDrivingWaypoints?.bind(this.providers) },
        );
        days = intercity.days;
        overnightBaseUnavailable = intercity.overnightBaseUnavailable;
      }
      else {
        const updated: AiImportDay[] = [];
        for (const day of snapshot.days) {
          const previous = snapshot.linkedDays ? updated.at(-1) : undefined;
          const ownDay = previous ? { ...day, stops: day.stops.slice(1), sections: day.sections.slice(1) } : day;
          const verified = await verifyWalkingDay(ownDay, walk, signal);
          updated.push(previous ? await linkWalkingDays(previous, verified, walk, signal) : verified);
        }
        days = updated;
      }
      requireNoBorderCrossings(days);
      if (await this.geo.routingGraph(signal) !== graphVersion) {
        throw new BffProblem('AI_PREVIEW_STALE');
      }
      signal.throwIfAborted();
      const usedSources = new Set(days.flatMap(day => day.stops.map(stop => stop.sourceUrl)));
      return {
        ...snapshot,
        avoidBorders: true,
        overnightBaseUnavailable,
        days: days.map(day => withProgramProfile({
          ...day,
          suggestions: day.suggestions?.filter(place => !usedSources.has(place.sourceUrl)),
        }, transportMode)),
      };
    });
  }

  recalculate(
    snapshot: AiPreviewSnapshot,
    dayNumber: number,
    placeId: string,
    clientSignal: AbortSignal,
    afterStopId?: string,
  ): Promise<AiPreviewSnapshot> {
    const dayIndex = dayNumber - 1;
    const day = snapshot.days[dayIndex];
    const previous = snapshot.linkedDays ? snapshot.days[dayIndex - 1] : undefined;
    const drive = day?.sections[0]?.transportMode === 'car';
    const located = day?.stops[0]?.category === 'current_location';
    const prefixLength = drive ? 2 : previous || located ? 1 : 0;
    const fixedStart = day?.stops[prefixLength - 1];
    const fixedEnd = day?.endsAtHotel ? day.stops.at(-1) : undefined;
    const ownStops = day?.stops.slice(prefixLength, fixedEnd ? -1 : undefined);
    const suggestion = day?.suggestions?.find(place => place.id === placeId);
    const inserted = afterStopId === undefined
      ? undefined
      : ownStops?.find(stop => stop.id === placeId && isNearbyPlaceCategory(stop.category));
    const place = inserted ?? suggestion;
    if (!snapshot.city || !day || !ownStops || !place || (!inserted
      && snapshot.days.some(item => item.stops.some(stop => stop.sourceUrl === place.sourceUrl)))) {
      throw new BffProblem('NOT_FOUND');
    }

    const priorStops = inserted ? ownStops.filter(stop => stop.id !== placeId) : ownStops;
    const anchorIndex = afterStopId === undefined ? -1 : priorStops.findIndex(stop => stop.id === afterStopId);
    if (afterStopId !== undefined && (afterStopId === placeId || (anchorIndex === -1 && afterStopId !== fixedStart?.id))) {
      throw new BffProblem('NOT_FOUND');
    }
    const stops = afterStopId === undefined
      ? [...priorStops, place]
      : [...priorStops.slice(0, anchorIndex + 1), place, ...priorStops.slice(anchorIndex + 1)];

    return this.run(clientSignal, 45_000, async (signal) => {
      const { graphVersion, transportMode = 'foot' } = snapshot;
      if (await this.geo.routingGraph(signal) !== graphVersion) {
        throw new BffProblem('AI_PREVIEW_STALE');
      }
      const walk = this.walk(graphVersion, signal, snapshot.avoidBorders, transportMode);
      const route = afterStopId === undefined
        ? await addWalkingStop(priorStops.map(stop => stop.position), place.position, walk, signal)
        : await buildWalkingOrder(stops.map(stop => stop.position), walk, signal);
      const ownDay = {
        ...day,
        stops: route.order.map(position => stops[position]!),
        sections: route.sections,
        suggestions: day.suggestions?.filter(suggestion => suggestion.sourceUrl !== place.sourceUrl),
      };
      let updated: AiImportDay = ownDay;
      if (fixedEnd && fixedStart) {
        const [lon, lat] = day.sections.at(-1)!.geometry.at(-1)!;
        const linked = await connectHotelWalk(ownDay, fixedStart, fixedEnd, { lon, lat }, walk, signal);
        updated = drive
          ? { ...linked, stops: [day.stops[0]!, ...linked.stops], sections: [day.sections[0]!, ...linked.sections] }
          : linked;
      }
      else if (drive) {
        const prefix = { ...day, stops: day.stops.slice(0, 2), sections: day.sections.slice(0, 1) };
        const linked = await linkWalkingDays(prefix, ownDay, walk, signal);
        updated = { ...linked, stops: [prefix.stops[0]!, ...linked.stops], sections: [...prefix.sections, ...linked.sections] };
      }
      else if (located && fixedStart) {
        updated = await startWalkingDay(fixedStart, ownDay, walk, signal);
      }
      else if (previous) {
        updated = await linkWalkingDays(previous, ownDay, walk, signal);
      }
      const next = snapshot.linkedDays ? snapshot.days[dayIndex + 1] : undefined;
      const updatedNext = next && !sameDayFinish(day, updated)
        ? await linkWalkingDays(updated, { ...next, stops: next.stops.slice(1), sections: next.sections.slice(1) }, walk, signal)
        : next;
      await delay(this.routeIntervalMs, undefined, { signal });
      if (route.graph_version !== graphVersion || await this.geo.routingGraph(signal) !== graphVersion) {
        throw new BffProblem('AI_PREVIEW_STALE');
      }
      const days = [...snapshot.days];
      days[dayIndex] = updated;
      if (updatedNext) {
        days[dayIndex + 1] = updatedNext;
      }
      if (snapshot.avoidBorders) {
        requireNoBorderCrossings(days);
      }
      return { ...snapshot, days: days.map(day => withProgramProfile(day, transportMode)) };
    });
  }

  private walk(graphVersion: string, signal: AbortSignal, avoidBorders: boolean | undefined, transportMode: AiProgramTransport): GeoProviders['preview'] {
    return async (request) => {
      await delay(this.routeIntervalMs, undefined, { signal });
      return this.previewRoute({
        ...request,
        transport_mode: transportMode,
        ...(transportMode === 'bicycle' ? { routeOnly: true } : {}),
        signal,
        graphVersion,
      }, avoidBorders);
    };
  }

  private async previewRoute(request: PreviewRequest, avoidBorders?: boolean) {
    if (!avoidBorders) {
      return this.geo.preview(request);
    }
    const route = await this.geo.preview({ ...request, avoidBorders: true });
    if (route.status === 'available' && route.borders?.length !== 0) {
      return {
        ...route,
        status: 'unavailable' as const,
        geometry: null,
        distance_m: null,
        duration_s: null,
        alternatives: [],
      };
    }
    return route;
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
