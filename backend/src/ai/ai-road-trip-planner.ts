import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  GeoProviders,
  LonLat,
} from '../geo/providers/index.js';
import {
  distanceBetween,
  validCoordinate,
} from '../geo/providers/geometry.js';
import { BffProblem } from '../http/bff-problem.js';
import type { PlaceIdentity } from './ai-place-details.js';
import type {
  AiImportDay,
  AiPreviewSnapshot,
} from './ai-preview-versions.js';
import {
  buildDrivingItinerary,
  combinedRoadToll,
  drivingRouteDistanceLimit,
  maximumDailyDrivingSeconds,
} from './driving-itinerary.js';
import type {
  DrivingDay,
  DrivingRoute,
} from './driving-itinerary.js';
import { highwayWaypoints } from './highway-waypoints.js';
import type {
  AiCandidate,
  AiPreviewProviders,
  AiRoadTripCity,
} from './preview-providers.js';
import {
  estimateRoadTripBudget,
  plannedLunchesPerTraveler,
  roadTripAccommodationClasses,
} from './road-trip-budget.js';
import type {
  RoadTripBudget,
  RoadTripFuelPrice,
} from './road-trip-budget.js';
import type { RoadTripContext } from './road-trip-context.js';
import { addRoadTripDetour } from './road-trip-detours.js';
import { roadTripExpenseScope } from './road-trip-expense-scope.js';
import { planRoadTripStops } from './road-trip-named-stops.js';
import type { UnresolvedRoadTripStop } from './road-trip-named-stops.js';
import { findRoadTripStopOffers } from './road-trip-stop-offers.js';
import type { RoadTripStopOffer } from './road-trip-stop-offers.js';
import {
  confirmedFerry,
  moveFerryDate,
  replaceRoadSection,
} from './road-trip-vehicle-ferry.js';
import type {
  ConfirmedFerry,
  FerryStatus,
  VehicleFerryProvider,
} from './road-trip-vehicle-ferry.js';
import type { RoadTripVisitPrice } from './road-trip-visit-prices.js';

export const maximumRoadTripPreviewDays = 30;
export const maximumRoadTripImportDays = 14;
const maximumCandidateCities = 6;
const maximumDirectionsWithStops = 2;
const maximumRouteRequests = 180;
const maximumDaysWithDetourSearch = 8;
const maximumSnapDifferenceM = 2;
const defaultDetourKm = 10;
const settlementRank = { city: 2, town: 1 } as const;

type Drive = (from: LonLat, to: LonLat) => Promise<DrivingRoute | typeof drivingRouteDistanceLimit | undefined>;
type RoadTripProviders = Pick<AiPreviewProviders, 'resolveRoadTripCity' | 'findRoadTripDestinations'
  | 'findRoadTripLandmarks' | 'findOvernightHotels' | 'findDrivingWaypoints' | 'resolveRoadTripStop'>;
type RoadTripGeo = Pick<GeoProviders, 'preview' | 'routingGraph'> & Partial<Pick<GeoProviders, 'locateRoadPoint'>>;
type PriceReader = (context: RoadTripContext, signal: AbortSignal) => Promise<RoadTripFuelPrice | undefined>;
type VisitPriceReader = (places: readonly PlaceIdentity[], signal: AbortSignal) => Promise<readonly (RoadTripVisitPrice | undefined)[]>;
type RoadDay = DrivingDay<AiCandidate>;
type RoadTripDirection = {
  start: AiRoadTripCity;
  destination: AiRoadTripCity;
  center: LonLat;
  reachable: AiImportDay[];
  required?: Awaited<ReturnType<typeof planRoadTripStops>>;
  onlyFerry?: true;
};

export interface AiRoadTripPreviewDetails {
  requested_days?: number;
  round_trip: boolean;
  sightseeing_requested?: true;
  detours: readonly { place_id: string; distance_from_route_m: number; added_distance_m: number }[];
  stop_offers?: readonly RoadTripStopOffer[];
  unresolved_stops?: readonly UnresolvedRoadTripStop[];
  requested_stops_added_m?: number;
  budget: RoadTripBudget;
  save_unavailable?: 'duration' | 'budget' | 'stops' | 'ferry';
  ferry_status?: FerryStatus;
}

function continuousDays(legs: readonly RoadDay[]): AiImportDay[] {
  const days: AiImportDay[] = [];
  let end: DrivingRoute['geometry'][number] | undefined;
  for (const { from, to, route, overnight } of legs) {
    const [lon, lat] = route.geometry[0]!;
    if (end && distanceBetween({ lon: end[0], lat: end[1] }, { lon, lat }) > maximumSnapDifferenceM) {
      throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
    }
    const section = {
      ...route,
      geometry: end ? [end, ...route.geometry.slice(1)] : route.geometry,
      transportMode: 'car' as const,
    };
    days.push({
      description: `Переезд · ${to.name}`,
      stops: [from, to],
      sections: [section],
      ...(overnight ? { endsAtHotel: true } : {}),
    });
    end = route.geometry.at(-1);
  }
  return days;
}

function appendSameDay(days: AiImportDay[], continuationIndex: number, description: string) {
  const first = days[continuationIndex - 1]!;
  const next = days[continuationIndex]!;
  days.splice(continuationIndex - 1, 2, {
    ...next,
    description,
    stops: [...first.stops, ...next.stops.slice(1)],
    sections: [...first.sections, ...next.sections],
  });
  return days;
}

function outboundDays(days: AiImportDay[], destinationId: string): { days: AiImportDay[]; lastDaySections?: number } {
  for (const [index, day] of days.entries()) {
    const arrival = day.stops.findIndex(stop => stop.id === destinationId);
    if (arrival >= 0) {
      return arrival > 0 ? { days: days.slice(0, index + 1), lastDaySections: arrival } : { days: days.slice(0, index) };
    }
  }
  return { days: [] };
}

function cityRadiusKm(context: RoadTripContext) {
  const legs = context.round_trip ? 2 : 1;
  return Math.min(1_600, Math.max(100, (context.duration_days ?? 1) * 170 / legs));
}

function geometryEnd(route: DrivingRoute): LonLat {
  const [lon, lat] = route.geometry.at(-1)!;
  return { lon, lat };
}

async function insertFerry(days: readonly AiImportDay[], ferry: ConfirmedFerry, drive: Drive, firstDay: number, lastDay: number, lastSection?: number) {
  const options = days.slice(firstDay, lastDay + 1).flatMap((day, offset) => {
    const index = firstDay + offset;
    return (day.sections.length ? day.sections : [undefined]).flatMap((section, segment) => {
      if ((section && section.transportMode !== 'car') || (index === lastDay && lastSection !== undefined && segment >= lastSection)) {
        return [];
      }
      const { from, to } = ferry;
      const score = distanceBetween(from.position, day.stops[segment]!.position) + distanceBetween(to.position, day.stops[segment + 1]!.position);
      return [{
        day,
        index,
        segment,
        score,
      }];
    });
  }).sort((a, b) => a.score - b.score);
  for (const { day, index, segment } of options.slice(0, 4)) {
    const replacement = await replaceRoadSection(day, segment, ferry, drive);
    if (replacement) {
      return { index, replacement };
    }
  }
}

async function planFerries(days: AiImportDay[], destinationId: string, context: RoadTripContext, provider: VehicleFerryProvider | undefined,
  ownerId: string | undefined, drive: Drive, signal: AbortSignal): Promise<{ days: AiImportDay[]; status?: FerryStatus; ferries?: ConfirmedFerry[] }> {
  if (!context.ferry) {
    return { days };
  }
  if (!provider || !ownerId) {
    return { days, status: 'unconfirmed' };
  }
  const outward = await confirmedFerry(provider, ownerId, context.ferry, false, signal);
  const inward = context.round_trip ? await confirmedFerry(provider, ownerId, context.ferry, true, signal) : undefined;
  if (!outward || (context.round_trip && !inward)) {
    return { days, status: 'unconfirmed' };
  }
  const outbound = outboundDays(days, destinationId);
  const lastDay = outbound.days.length - 1;
  const journey = await insertFerry(days, outward, drive, 0, lastDay, outbound.lastDaySections);
  const returnJourney = inward && await insertFerry(days, inward, drive, lastDay + 1, days.length - 1);
  if (!journey || (inward && (!returnJourney || inward.facts.serviceDate !== moveFerryDate(outward.facts.serviceDate, returnJourney.index - journey.index)))) {
    return { days, status: 'does_not_fit' };
  }
  const datedDays = days.map((day, index) => {
    const current = index === journey.index ? journey.replacement : returnJourney && index === returnJourney.index ? returnJourney.replacement : day;
    return { ...current, localDate: moveFerryDate(outward.facts.serviceDate, index - journey.index) };
  });
  return { days: datedDays, status: 'confirmed', ferries: inward ? [outward, inward] : [outward] };
}

export class AiRoadTripPlanner {
  private active = false;

  constructor(
    private readonly providers: RoadTripProviders,
    private readonly geo: RoadTripGeo,
    private readonly routeIntervalMs = 1100,
    private readonly priceFuel?: PriceReader,
    private readonly priceAccommodation?: PriceReader,
    private readonly priceFood?: PriceReader,
    private readonly priceVisits?: VisitPriceReader,
    private readonly vehicleFerry?: VehicleFerryProvider,
  ) {}

  async preview(context: RoadTripContext, clientSignal: AbortSignal, ownerId?: string): Promise<AiPreviewSnapshot> {
    if (this.active) {
      throw new BffProblem('RATE_LIMITED');
    }
    this.active = true;
    const signal = AbortSignal.any([clientSignal, AbortSignal.timeout(150_000)]);
    try {
      return await this.build(context, signal, ownerId);
    }
    catch (error) {
      clientSignal.throwIfAborted();
      if (signal.aborted) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      throw error;
    }
    finally {
      this.active = false;
    }
  }

  private async build(context: RoadTripContext, signal: AbortSignal, ownerId?: string): Promise<AiPreviewSnapshot> {
    const { providers, geo } = this;
    const resolve = providers.resolveRoadTripCity?.bind(providers);
    if (!context.origin || !resolve) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const verifiedCity = (city: string, role: 'Старт' | 'Финиш') => resolve(city, signal).catch((error: unknown) => {
      if (error instanceof BffProblem && error.code === 'AI_DESTINATION_AMBIGUOUS' && error.details?.destinationOptions) {
        throw new BffProblem(error.code, { destinationOptions: error.details.destinationOptions.map(option => `${role} ${option}`) });
      }
      throw error;
    });
    const origin = await verifiedCity(context.origin, 'Старт');
    const destinations = context.destination
      ? [await verifiedCity(context.destination, 'Финиш')]
      : await this.openDestinations(origin, context, signal);
    const graphVersion = await geo.routingGraph(signal);
    const drive = this.driver(graphVersion, signal);
    let anchoredOrigin: AiRoadTripCity | undefined;
    let short = false;
    let directions = 0;
    let selected: RoadTripDirection | undefined;
    for (const city of destinations) {
      if (distanceBetween(origin.position, city.position) < 1000) {
        continue;
      }
      const direct = await drive(origin.position, city.position);
      const needsRoadPoint = !direct || direct === drivingRouteDistanceLimit;
      const start = needsRoadPoint ? anchoredOrigin ??= await this.anchorCity(origin, signal) : origin;
      const destination = needsRoadPoint ? await this.anchorCity(city, signal) : city;
      let reachable = await this.itinerary(start, destination, context, drive, signal).catch((error: unknown) => {
        if (!(error instanceof BffProblem) || !['AI_TRIP_DURATION_TOO_SHORT', 'ROUTE_BUILD_UNAVAILABLE'].includes(error.code)) {
          throw error;
        }
        short ||= error.code === 'AI_TRIP_DURATION_TOO_SHORT';
        return undefined;
      });
      const onlyFerry = !reachable && !!context.ferry && !context.round_trip && !context.stops?.length;
      if (onlyFerry) {
        reachable = [{ description: `Переезд · ${destination.name}`, stops: [start, destination], sections: [] }];
      }
      if (!reachable) {
        continue;
      }
      const required = context.stops?.length
        ? await planRoadTripStops(
            reachable, start, destination, context.stops, context.round_trip ? { ...start, id: randomUUID() } : undefined,
            {
              buildLeg: async (from, to, verify) => continuousDays(await this.driveDays(from, to, verify, signal, start.countryCode === 'RU' && destination.countryCode === 'RU')),
              drive,
              findHotels: (center, searchSignal) => this.findHotels(center, searchSignal),
              maximumDays: Math.min(context.duration_days ?? maximumRoadTripPreviewDays, maximumRoadTripPreviewDays),
              resolve: providers.resolveRoadTripStop?.bind(providers),
              signal,
            },
          )
        : undefined;
      const missing = required?.unresolved.length ?? 0;
      if (!selected || missing < (selected.required?.unresolved.length ?? 0)) {
        selected = {
          start,
          destination,
          center: city.position,
          reachable,
          required,
          ...(onlyFerry ? { onlyFerry: true } : {}),
        };
      }
      directions++;
      if (context.destination || missing === 0 || directions >= maximumDirectionsWithStops) {
        break;
      }
    }
    if (!selected) {
      throw new BffProblem(context.ferry ? 'AI_ROAD_TRIP_FERRY_UNAVAILABLE' : short ? 'AI_TRIP_DURATION_TOO_SHORT' : 'ROUTE_BUILD_UNAVAILABLE');
    }
    return this.presentDirection(selected, context, drive, graphVersion, signal, ownerId);
  }

  private async presentDirection(
    { start, destination, center, reachable, required, onlyFerry }: RoadTripDirection,
    context: RoadTripContext,
    drive: Drive,
    graphVersion: string,
    signal: AbortSignal,
    ownerId?: string,
  ): Promise<AiPreviewSnapshot> {
    const findLandmarks = this.providers.findRoadTripLandmarks?.bind(this.providers);
    const { days: roadDays, detours } = context.suggest_stops !== undefined || context.stops !== undefined || context.ferry
      ? { days: required?.days ?? reachable, detours: [] }
      : await this.enrich(reachable, context, drive, graphVersion, signal);
    const { days, status: ferryStatus, ferries } = await planFerries(roadDays, destination.id, context, this.vehicleFerry, ownerId, drive, signal);
    if (onlyFerry && ferryStatus !== 'confirmed') {
      throw new BffProblem('AI_ROAD_TRIP_FERRY_UNAVAILABLE');
    }
    const search = context.round_trip ? outboundDays(days, destination.id) : { days };
    const offers = context.suggest_stops && findLandmarks && ferryStatus !== 'confirmed'
      ? await findRoadTripStopOffers(search.days,
          findLandmarks, drive, (context.max_detour_km ?? defaultDetourKm) * 1000, graphVersion, signal, search.lastDaySections)
      : undefined;
    if (await this.geo.routingGraph(signal) !== graphVersion) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    const sections = days.flatMap(day => day.sections);
    const roads = sections.filter(section => section.transportMode !== 'ferry');
    const withinRussia = start.countryCode === 'RU' && destination.countryCode === 'RU'
      && sections.every(section => !section.borderDataIncomplete && section.borders?.length === 0);
    const nights = days.filter(day => day.endsAtHotel).length;
    const rublePricesApplicable = withinRussia
      && (context.budget_currency === 'RUB' || (context.budget_currency === undefined && context.budget_amount === undefined));
    const accommodationApplicable = rublePricesApplicable && nights > 0;
    const accommodationReady = Boolean(context.party_size && context.accommodation_class);
    const accommodationClasses = context.budget_amount !== undefined && context.budget_currency === 'RUB'
      ? roadTripAccommodationClasses
      : context.accommodation_class ? [context.accommodation_class] : [];
    const readAccommodationPrice = this.priceAccommodation;
    const foodApplicable = rublePricesApplicable && context.food_in_budget !== false;
    const lunchesPerTraveler = plannedLunchesPerTraveler(context, days.length);
    const foodReady = Boolean(context.party_size && lunchesPerTraveler);
    const plannedVisits = required
      ? required.resolved.flatMap(({ offeredPlace }) => offeredPlace ?? [])
      : detours.flatMap(({ place_id }) => {
          const visit = days.flatMap(day => day.stops).find(({ id }) => id === place_id);
          return visit?.id && visit.sourceUrl ? [{ ...visit, id: visit.id, sourceUrl: visit.sourceUrl }] : [];
        });
    const [fuelPrice, accommodationEntries, foodPrice, visitPrices] = await Promise.all([
      withinRussia && context.fuel_in_budget ? this.priceFuel?.(context, signal) : undefined,
      accommodationApplicable && context.party_size && readAccommodationPrice
        ? Promise.all(accommodationClasses.map(async accommodation_class => [
            accommodation_class,
            await readAccommodationPrice({ ...context, accommodation_class }, signal),
          ] as const))
        : [],
      foodApplicable && foodReady ? this.priceFood?.(context, signal) : undefined,
      plannedVisits.length ? this.priceVisits?.(plannedVisits, signal) : undefined,
    ]);
    const accommodationPrices = Object.fromEntries(accommodationEntries);
    const accommodationPrice = context.accommodation_class ? accommodationPrices[context.accommodation_class] : undefined;
    const keepExpenseTotals = context.expenseScope !== undefined && context.expenseScope === roadTripExpenseScope(days);
    const budgetContext = keepExpenseTotals ? context : { ...context, visits_total: undefined, road_fees_total: undefined };
    const budget = estimateRoadTripBudget(budgetContext, roads.reduce((total, section) => total + section.distance_m, 0), nights, fuelPrice, accommodationPrice,
      lunchesPerTraveler === undefined ? undefined : { lunchesPerTraveler, price: foodPrice }, {
        visits: plannedVisits.map(({ name }, index) => ({ name, price: visitPrices?.[index] })),
        unresolvedVisits: Boolean(required?.unresolved.length),
        toll: combinedRoadToll(roads),
        withinRussia,
        accommodationPrices,
        ...(ferries ? { ferries: ferries.map(({ price, facts }) => ({ fare: price, sourceUrl: facts.sourceUrl, checkedAt: facts.checkedAt })) } : {}),
      });
    if (accommodationApplicable && !accommodationReady && readAccommodationPrice) {
      budget.accommodation_inputs_needed = true;
    }
    if (foodApplicable && !foodReady && this.priceFood) {
      budget.food_inputs_needed = true;
    }
    const saveUnavailable = required?.unresolved.length
      ? 'stops'
      : ferryStatus && ferryStatus !== 'confirmed'
        ? 'ferry'
        : days.length > maximumRoadTripImportDays ? 'duration' : budget.limit ? 'budget' : undefined;
    signal.throwIfAborted();
    return {
      originCity: start.name,
      city: destination.name,
      country: destination.country,
      center,
      graphVersion,
      linkedDays: true,
      days,
      ...(required?.resolved.length ? { verifiedRoadTripStops: required.resolved } : {}),
      roadTrip: {
        ...(context.duration_days === undefined ? {} : { requested_days: context.duration_days }),
        round_trip: context.round_trip ?? false,
        ...(context.sightseeing === true ? { sightseeing_requested: true } : {}),
        detours,
        ...(offers ? { stop_offers: offers } : {}),
        ...(required?.unresolved.length ? { unresolved_stops: required.unresolved } : {}),
        ...(required?.included
          ? { requested_stops_added_m: roadDays.flatMap(day => day.sections).reduce((total, section) => total + section.distance_m, 0) - reachable.reduce((total, day) => total
            + day.sections.reduce((sum, section) => sum + section.distance_m, 0), 0) }
          : {}),
        budget,
        ...(ferryStatus ? { ferry_status: ferryStatus } : {}),
        ...(saveUnavailable ? { save_unavailable: saveUnavailable } : {}),
      },
    };
  }

  private async anchorCity(city: AiRoadTripCity, signal: AbortSignal): Promise<AiRoadTripCity> {
    const point = await this.geo.locateRoadPoint?.(city.position, signal).catch((error: unknown) => {
      signal.throwIfAborted();
      if (!(error instanceof BffProblem) || error.code !== 'DEPENDENCY_UNAVAILABLE') {
        throw error;
      }
    });
    if (!point) {
      return city;
    }
    if (city.bounds) {
      const [west, south, east, north] = city.bounds;
      if (point.lon < west || point.lon > east || point.lat < south || point.lat > north) {
        return city;
      }
    }
    return { ...city, position: point };
  }

  private async openDestinations(start: AiRoadTripCity, context: RoadTripContext, signal: AbortSignal) {
    const radius = cityRadiusKm(context);
    const cities = await this.providers.findRoadTripDestinations?.(start, radius, signal) ?? [];
    const sorted = cities.map(city => ({ city, distance: distanceBetween(start.position, city.position) }))
      .filter(({ distance }) => distance >= 20_000 && distance <= radius * 1000)
      .sort((a, b) => Number(b.city.countryCode === start.countryCode) - Number(a.city.countryCode === start.countryCode)
        || (b.city.settlement ? settlementRank[b.city.settlement] : 0) - (a.city.settlement ? settlementRank[a.city.settlement] : 0)
        || Math.abs(a.distance - radius * 700) - Math.abs(b.distance - radius * 700))
      .map(({ city }) => city);
    const selected: AiRoadTripCity[] = [];
    for (const city of sorted) {
      if (selected.every(other => distanceBetween(city.position, other.position) > radius * 100)) {
        selected.push(city);
      }
      if (selected.length >= maximumCandidateCities - 2) {
        break;
      }
    }
    const sameCountry = sorted.filter(city => city.countryCode === start.countryCode);
    const fallback = sameCountry.length ? sameCountry : sorted;
    const nearby = [...fallback].sort((a, b) => distanceBetween(start.position, a.position) - distanceBetween(start.position, b.position));
    return [...new Set([...selected, nearby[Math.floor(nearby.length / 2)], nearby[0], ...sorted])]
      .filter((city): city is AiRoadTripCity => city !== undefined).slice(0, maximumCandidateCities);
  }

  private async itinerary(start: AiRoadTripCity, destination: AiRoadTripCity, context: RoadTripContext, drive: Drive, signal: AbortSignal) {
    if (distanceBetween(start.position, destination.position) < 1000) {
      return;
    }
    const hasHighwayCoverage = start.countryCode === 'RU' && destination.countryCode === 'RU';
    const build = (from: AiCandidate, to: AiCandidate, preferredDays?: number) => this.driveDays(from, to, drive, signal, hasHighwayCoverage, preferredDays);
    const availableDays = Math.min(context.duration_days ?? maximumRoadTripPreviewDays, maximumRoadTripPreviewDays);
    const home = { ...start, id: randomUUID() };
    if (!context.round_trip) {
      const legs = await build(start, destination, context.duration_days === undefined ? undefined : availableDays);
      if (legs.length > availableDays) {
        throw new BffProblem('AI_TRIP_DURATION_TOO_SHORT');
      }
      return continuousDays(legs);
    }
    const outbound = await drive(start.position, destination.position);
    const inbound = outbound && outbound !== drivingRouteDistanceLimit
      ? await drive(geometryEnd(outbound), start.position)
      : undefined;
    if (!context.ferry && outbound && outbound !== drivingRouteDistanceLimit && inbound && inbound !== drivingRouteDistanceLimit
      && outbound.duration_s + inbound.duration_s <= maximumDailyDrivingSeconds) {
      return appendSameDay(continuousDays([
        {
          from: start,
          to: destination,
          route: outbound,
          overnight: false,
        },
        {
          from: destination,
          to: home,
          route: inbound,
          overnight: false,
        },
      ]), 1, 'Поездка с возвращением');
    }
    const outward = await build(start, destination, context.duration_days === undefined ? undefined : Math.max(1, availableDays - 1));
    if (outward.length >= availableDays) {
      throw new BffProblem('AI_TRIP_DURATION_TOO_SHORT');
    }
    const hotels = await this.findHotels(destination.position, signal);
    let short = false;
    for (const hotel of hotels.slice(0, 3)) {
      try {
        const hotelApproach = await drive(geometryEnd(outward.at(-1)!.route), hotel.position);
        if (!hotelApproach || hotelApproach === drivingRouteDistanceLimit
          || outward.at(-1)!.route.duration_s + hotelApproach.duration_s > maximumDailyDrivingSeconds) {
          continue;
        }
        const parked = { ...hotel, position: geometryEnd(hotelApproach) };
        const inward = await build(parked, home, context.duration_days === undefined ? undefined : availableDays - outward.length);
        if (outward.length + inward.length > availableDays) {
          short = true;
          continue;
        }
        return appendSameDay(continuousDays([
          ...outward,
          {
            from: destination,
            to: parked,
            route: hotelApproach,
            overnight: true,
          },
          ...inward,
        ]), outward.length, `Переезд · ${destination.name}`);
      }
      catch (error) {
        if (!(error instanceof BffProblem) || error.code !== 'ROUTE_BUILD_UNAVAILABLE') {
          throw error;
        }
      }
    }
    throw new BffProblem(short ? 'AI_TRIP_DURATION_TOO_SHORT' : 'ROUTE_BUILD_UNAVAILABLE');
  }

  private findHotels(center: LonLat, signal: AbortSignal, radiusKm?: number) {
    return this.providers.findOvernightHotels?.(center, signal, radiusKm) ?? Promise.resolve([]);
  }

  private driveDays(from: AiCandidate, to: AiCandidate, drive: Drive, signal: AbortSignal, hasHighwayCoverage: boolean, preferredDays?: number) {
    return buildDrivingItinerary(
      from, to, drive, (center, searchSignal, radiusKm) => this.findHotels(center, searchSignal, radiusKm),
      signal, this.providers.findDrivingWaypoints?.bind(this.providers), maximumRoadTripPreviewDays,
      hasHighwayCoverage ? highwayWaypoints(from.position, to.position) : undefined, preferredDays,
    );
  }

  private driver(graphVersion: string, signal: AbortSignal): Drive {
    type Result = Awaited<ReturnType<Drive>>;
    const cached = new Map<string, Result>();
    return async (from, to) => {
      signal.throwIfAborted();
      const key = `${from.lon},${from.lat}:${to.lon},${to.lat}`;
      if (cached.has(key)) {
        return cached.get(key);
      }
      if (cached.size >= maximumRouteRequests) {
        throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
      }
      if (cached.size && this.routeIntervalMs > 0) {
        await delay(this.routeIntervalMs, undefined, { signal });
      }
      const result = await this.geo.preview({
        from,
        to,
        transport_mode: 'car',
        build_mode: 'automatic',
        graphVersion,
        includeBorders: true,
        routeOnly: true,
        signal,
      });
      if (result.distanceLimitExceeded) {
        cached.set(key, drivingRouteDistanceLimit);
        return drivingRouteDistanceLimit;
      }
      if (result.status !== 'available' || !result.geometry || result.geometry.length < 2
        || !result.distance_m || result.distance_m <= 0 || !result.duration_s || result.duration_s <= 0
        || !result.geometry.every(([lon, lat]) => validCoordinate({ lon, lat }))) {
        cached.set(key, undefined);
        return;
      }
      if (result.graph_version !== graphVersion) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      const route = {
        geometry: result.geometry,
        distance_m: result.distance_m,
        duration_s: result.duration_s,
        graph_version: graphVersion,
        borders: result.borders,
        toll: result.toll,
      };
      cached.set(key, route);
      return route;
    };
  }

  private async enrich(days: AiImportDay[], context: RoadTripContext, drive: Drive, graphVersion: string, signal: AbortSignal) {
    const find = this.providers.findRoadTripLandmarks?.bind(this.providers);
    const maxDetourM = (context.max_detour_km ?? defaultDetourKm) * 1000;
    const detours: AiRoadTripPreviewDetails['detours'][number][] = [];
    if (context.sightseeing === false || !find || maxDetourM <= 0) {
      return { days, detours };
    }
    const optional = AbortSignal.any([signal, AbortSignal.timeout(22_000)]);
    const visited = new Set<string>();
    const cityVisits = new Map<string, number>();
    const stride = Math.max(1, Math.ceil(days.length / maximumDaysWithDetourSearch));
    const routeWithDeadline: Drive = async (from, to) => optional.aborted ? undefined : drive(from, to);
    for (let index = 0; index < days.length && !optional.aborted; index += stride) {
      const day = days[index]!;
      const route = day.sections[0]!;
      const anchors = [route.geometry[Math.floor(route.geometry.length / 2)]!, route.geometry.at(-1)!];
      for (const [lon, lat] of new Set(anchors)) {
        if (optional.aborted) {
          break;
        }
        const found = await find({ lon, lat }, Math.min(maxDetourM / 1000, 30), optional).catch(() => []);
        const candidates = found.filter(place => !visited.has(place.sourceUrl)
          && (!place.area || (cityVisits.get(place.area) ?? 0) < (context.max_city_days ?? 30)));
        const planned = await addRoadTripDetour(day, candidates, routeWithDeadline, maxDetourM, graphVersion);
        if (!planned.detour) {
          continue;
        }
        days[index] = planned.day;
        detours.push(planned.detour);
        const chosen = candidates.find(place => place.id === planned.detour!.place_id)!;
        visited.add(chosen.sourceUrl);
        if (chosen.area) {
          cityVisits.set(chosen.area, (cityVisits.get(chosen.area) ?? 0) + 1);
        }
        break;
      }
    }
    signal.throwIfAborted();
    return { days, detours };
  }
}
