import {
  maximumRoadTripLunches,
  maximumRoadTripPartySize,
} from './road-trip-context.js';
import type {
  RoadTripAccommodationClass,
  RoadTripContext,
} from './road-trip-context.js';

type Currency = NonNullable<RoadTripContext['budget_currency']>;

export interface RoadTripFuelPrice {
  amount: number;
  currency: Currency;
  source_url: string;
  checked_at: string;
  valid_until: string;
}

export interface RoadTripBudgetLine {
  category: 'fuel' | 'accommodation' | 'food' | 'visits' | 'road_fees';
  status: 'unknown' | 'estimated' | 'excluded';
  amount?: number;
  quantity?: number;
  unit?: 'l' | 'kwh';
  source_url?: string;
  checked_at?: string;
}

export interface RoadTripBudget {
  currency?: Currency;
  requested_amount?: number;
  limit: boolean;
  status: 'partial' | 'over_limit' | 'limit_unverified';
  nights: number;
  party_size?: number;
  accommodation_class?: RoadTripAccommodationClass;
  accommodation_inputs_needed?: true;
  lunches_per_traveler?: number;
  food_inputs_needed?: true;
  lines: readonly RoadTripBudgetLine[];
  estimated_subtotal?: number;
}

function estimateFuel(context: RoadTripContext, drivingDistanceM: number, price: RoadTripFuelPrice | undefined): RoadTripBudgetLine {
  const { fuel_in_budget, fuel_type, consumption_per_100km } = context;
  const line: RoadTripBudgetLine = { category: 'fuel', status: fuel_in_budget === false ? 'excluded' : 'unknown' };
  if (!fuel_in_budget || !fuel_type || consumption_per_100km === undefined || consumption_per_100km <= 0 || drivingDistanceM <= 0) {
    return line;
  }
  const consumption = drivingDistanceM / 100_000 * consumption_per_100km;
  if (!Number.isFinite(consumption)) {
    return line;
  }
  line.quantity = Number(consumption.toFixed(2));
  line.unit = fuel_type === 'electric' ? 'kwh' : 'l';
  return applyPrice(line, consumption, context, price);
}

function applyPrice(line: RoadTripBudgetLine, quantity: number, context: RoadTripContext, price: RoadTripFuelPrice | undefined): RoadTripBudgetLine {
  const { budget_currency, budget_amount } = context;
  if (!price || (budget_currency === undefined ? budget_amount !== undefined : budget_currency !== price.currency)) {
    return line;
  }
  const source = URL.parse(price.source_url);
  const now = Date.now();
  const checkedAt = Date.parse(price.checked_at);
  const validUntil = Date.parse(price.valid_until);
  const amount = quantity * price.amount;
  if (source?.protocol !== 'https:' || source.username || source.password
    || !(checkedAt <= now && now < validUntil) || price.amount < 0 || !Number.isFinite(amount)) {
    return line;
  }
  return {
    ...line,
    status: 'estimated',
    amount: Number(amount.toFixed(2)),
    source_url: source.href,
    checked_at: new Date(checkedAt).toISOString(),
  };
}

function estimateAccommodation(context: RoadTripContext, partySize: number | undefined, nights: number, price: RoadTripFuelPrice | undefined, currency: Currency | undefined) {
  const line: RoadTripBudgetLine = { category: 'accommodation', status: nights === 0 ? 'excluded' : 'unknown' };
  if (!nights || !context.accommodation_class || !partySize
    || price?.currency !== 'RUB' || price.amount <= 0 || (currency && currency !== price.currency)) {
    return line;
  }
  return applyPrice(line, nights * partySize, context, price);
}

type LunchEstimate = { lunchesPerTraveler: number; price?: RoadTripFuelPrice };

function estimateLunches(context: RoadTripContext, partySize: number | undefined, lunch: LunchEstimate | undefined, currency: Currency | undefined) {
  const line: RoadTripBudgetLine = { category: 'food', status: context.food_in_budget === false ? 'excluded' : 'unknown' };
  if (line.status === 'excluded' || !partySize || lunch?.price?.currency !== 'RUB' || lunch.price.amount <= 0
    || (currency && currency !== 'RUB') || !Number.isInteger(lunch.lunchesPerTraveler)
    || lunch.lunchesPerTraveler < 1 || lunch.lunchesPerTraveler > maximumRoadTripLunches) {
    return line;
  }
  return applyPrice(line, lunch.lunchesPerTraveler * partySize, context, lunch.price);
}

export function plannedLunchesPerTraveler(context: RoadTripContext, days: number) {
  const lunches = context.food_lunches === 'daily' ? days : context.food_lunches;
  if (context.food_in_budget !== false && lunches !== undefined && Number.isInteger(lunches) && lunches >= 1
    && lunches <= days && lunches <= maximumRoadTripLunches) {
    return lunches;
  }
}

export function estimateRoadTripBudget(
  context: RoadTripContext,
  drivingDistanceM: number,
  nights: number,
  fuelPrice?: RoadTripFuelPrice,
  accommodationPrice?: RoadTripFuelPrice,
  lunch?: LunchEstimate,
): RoadTripBudget {
  const { party_size } = context;
  const travelers = party_size !== undefined && Number.isInteger(party_size) && party_size > 0 && party_size <= maximumRoadTripPartySize
    ? party_size
    : undefined;
  const fuel = estimateFuel(context, drivingDistanceM, fuelPrice);
  const fuelCurrency = fuel.amount === undefined ? undefined : fuelPrice?.currency;
  const accommodation = estimateAccommodation(context, travelers, nights, accommodationPrice, fuelCurrency);
  const food = estimateLunches(context, travelers, lunch, fuelCurrency);
  const lines: readonly RoadTripBudgetLine[] = [
    fuel,
    accommodation,
    food,
    { category: 'visits', status: context.sightseeing === false ? 'excluded' : 'unknown' },
    { category: 'road_fees', status: 'unknown' },
  ];
  const amounts = lines.flatMap(line => line.amount === undefined ? [] : [line.amount]);
  const estimatedSubtotal = amounts.length ? Number(amounts.reduce((sum, amount) => sum + amount, 0).toFixed(2)) : undefined;
  const currency = context.budget_currency ?? fuelCurrency ?? (accommodation.amount !== undefined || food.amount !== undefined ? 'RUB' : undefined);
  const requestedAmount = context.budget_amount;
  const limit = context.budget_limit === true;
  const overLimit = estimatedSubtotal !== undefined && requestedAmount !== undefined && estimatedSubtotal > requestedAmount;
  return {
    ...(currency === undefined ? {} : { currency }),
    ...(requestedAmount === undefined ? {} : { requested_amount: requestedAmount }),
    limit,
    status: limit ? overLimit ? 'over_limit' : 'limit_unverified' : 'partial',
    nights,
    ...(accommodation.amount !== undefined || food.amount !== undefined ? { party_size: travelers } : {}),
    ...(accommodation.amount === undefined ? {} : { accommodation_class: context.accommodation_class }),
    ...(food.amount === undefined ? {} : { lunches_per_traveler: lunch?.lunchesPerTraveler }),
    lines,
    ...(estimatedSubtotal === undefined ? {} : { estimated_subtotal: estimatedSubtotal }),
  };
}
