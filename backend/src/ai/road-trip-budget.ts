import {
  maximumRoadTripExpense,
  maximumRoadTripLunches,
  maximumRoadTripPartySize,
} from './road-trip-context.js';
import type {
  RoadTripAccommodationClass,
  RoadTripContext,
  RoadTripExpense,
} from './road-trip-context.js';
import type { RoadTripVisitPrice } from './road-trip-visit-prices.js';

type Currency = NonNullable<RoadTripContext['budget_currency']>;

export const roadTripAccommodationClasses = ['hostel', 'motel', 'hotel_2', 'hotel_3', 'hotel_4_5'] as const satisfies readonly RoadTripAccommodationClass[];

export interface RoadTripFuelPrice {
  amount: number;
  currency: Currency;
  source_url: string;
  checked_at: string;
  valid_until: string;
}

export interface RoadTripBudgetLine {
  category: 'fuel' | 'accommodation' | 'food' | 'visits' | 'road_fees' | 'ferry';
  status: 'unknown' | 'estimated' | 'excluded';
  amount?: number;
  quantity?: number;
  unit?: 'l' | 'kwh';
  source_url?: string;
  checked_at?: string;
  entered_by_traveler?: true;
}

type AccommodationPrices = Partial<Record<RoadTripAccommodationClass, RoadTripFuelPrice>>;
type RoadTripAffordability = {
  remaining_amount: number;
  unknown_expenses: boolean;
  lodging_options: readonly {
    accommodation_class: RoadTripAccommodationClass;
    estimated_total: number;
    source_url: string;
    checked_at: string;
  }[];
  lunch_ceiling_per_person?: number;
};
type VisitCost = { name: string; amount?: number; currency?: Currency; source_url?: string; checked_at?: string };
type RouteExpenses = {
  visits: readonly { name: string; price?: RoadTripVisitPrice }[];
  unresolvedVisits?: boolean;
  toll?: boolean;
  withinRussia: boolean;
  ferries?: readonly { fare?: RoadTripExpense; sourceUrl: string; checkedAt: string }[];
  accommodationPrices?: AccommodationPrices;
};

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
  road_toll?: 'present' | 'absent';
  road_tariff_url?: string;
  visit_costs?: readonly VisitCost[];
  lines: readonly RoadTripBudgetLine[];
  estimated_subtotal?: number;
  affordability?: RoadTripAffordability;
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
    || (currency && currency !== 'RUB') || !validLunchCount(lunch.lunchesPerTraveler)) {
    return line;
  }
  return applyPrice(line, lunch.lunchesPerTraveler * partySize, context, lunch.price);
}

function validLunchCount(count: number | undefined): count is number {
  return count !== undefined && Number.isInteger(count) && count >= 1 && count <= maximumRoadTripLunches;
}

export function plannedLunchesPerTraveler(context: RoadTripContext, days: number) {
  const lunches = context.food_lunches === 'daily' ? days : context.food_lunches;
  if (context.food_in_budget !== false && validLunchCount(lunches) && lunches <= days) {
    return lunches;
  }
}

function estimateAffordability(
  context: RoadTripContext,
  nights: number,
  travelers: number | undefined,
  lunches: number | undefined,
  lines: readonly RoadTripBudgetLine[],
  accommodationPrices: AccommodationPrices | undefined,
): RoadTripAffordability | undefined {
  const { budget_amount: amount, budget_currency: currency } = context;
  const food = lines.find(line => line.category === 'food');
  if (amount === undefined || !Number.isFinite(amount) || amount < 0 || !currency || (!nights && food?.status === 'excluded')) {
    return;
  }
  const fixed = lines.filter(line => line.category !== 'accommodation' && line.category !== 'food');
  const fixedCents = fixed.reduce((total, { amount }) => total + Math.round((amount ?? 0) * 100), 0);
  const roundedBudgetCents = Math.round(amount * 100);
  const budgetCents = roundedBudgetCents / 100 <= amount ? roundedBudgetCents : roundedBudgetCents - 1;
  const remainingCents = Math.max(0, budgetCents - fixedCents);
  const lodgingBudgetCents = remainingCents - Math.round((food?.amount ?? 0) * 100);
  const lodgingOptions = roadTripAccommodationClasses.flatMap((accommodation_class) => {
    const price = accommodationPrices?.[accommodation_class];
    if (!price) {
      return [];
    }
    const { amount, source_url, checked_at } = estimateAccommodation({ ...context, accommodation_class }, travelers, nights, price, currency);
    if (amount === undefined || !source_url || !checked_at || Math.round(amount * 100) > lodgingBudgetCents) {
      return [];
    }
    return [{
      accommodation_class,
      estimated_total: amount,
      source_url,
      checked_at,
    }];
  }).sort((left, right) => left.estimated_total - right.estimated_total);
  const accommodation = lines.find(line => line.category === 'accommodation');
  const ceiling = travelers && validLunchCount(lunches) && food?.status !== 'excluded' && (!nights || accommodation?.amount !== undefined)
    ? Math.floor(Math.max(0, remainingCents - Math.round((accommodation?.amount ?? 0) * 100)) / (travelers * lunches)) / 100
    : undefined;
  return {
    remaining_amount: remainingCents / 100,
    unknown_expenses: fixed.some(line => line.status === 'unknown'),
    lodging_options: lodgingOptions,
    ...(ceiling === undefined ? {} : { lunch_ceiling_per_person: ceiling }),
  };
}

function validExpense(amount: number) {
  return Number.isFinite(amount) && amount >= 0 && amount <= maximumRoadTripExpense;
}

function travelerEstimate(line: RoadTripBudgetLine, total: RoadTripExpense | undefined, currency: Currency | undefined): RoadTripBudgetLine {
  return total && currency && total.currency === currency && validExpense(total.amount)
    ? {
        ...line,
        amount: total.amount,
        status: 'estimated',
        entered_by_traveler: true,
      }
    : line;
}

function visitCosts(expenses: RouteExpenses | undefined, travelers: number | undefined): VisitCost[] {
  return (expenses?.visits ?? []).map(({ name, price }) => {
    const source = price && URL.parse(price.source_url);
    const age = price ? Date.now() - Date.parse(price.checked_at) : NaN;
    if (!price || source?.origin !== 'https://www.openstreetmap.org' || source.username || source.password
      || !(age >= 0 && age < 3_600_000) || !validExpense(price.amount)) {
      return { name };
    }
    const observation = { name, source_url: source.href, checked_at: price.checked_at };
    if (price.amount === 0) {
      return { ...observation, amount: 0 };
    }
    const amount = travelers && price.currency ? Number((price.amount * travelers).toFixed(2)) : undefined;
    return amount === undefined || !validExpense(amount)
      ? observation
      : { ...observation, amount, currency: price.currency };
  });
}

function matchingExpenseCurrency(totals: readonly (RoadTripExpense | undefined)[], costs: readonly VisitCost[]): Currency | undefined {
  const manual = new Set(totals.flatMap(total => total && validExpense(total.amount) ? [total.currency] : []));
  if (manual.size) {
    return manual.size === 1 ? manual.values().next().value : undefined;
  }
  const currencies = new Set(costs.flatMap(cost => cost.currency ?? []));
  if (currencies.size === 1) {
    return currencies.values().next().value;
  }
}

export function estimateRoadTripBudget(
  context: RoadTripContext,
  drivingDistanceM: number,
  nights: number,
  fuelPrice?: RoadTripFuelPrice,
  accommodationPrice?: RoadTripFuelPrice,
  lunch?: LunchEstimate,
  expenses?: RouteExpenses,
): RoadTripBudget {
  const { party_size } = context;
  const travelers = party_size !== undefined && Number.isInteger(party_size) && party_size > 0 && party_size <= maximumRoadTripPartySize
    ? party_size
    : undefined;
  const fuel = estimateFuel(context, drivingDistanceM, fuelPrice);
  const fuelCurrency = fuel.amount === undefined ? undefined : fuelPrice?.currency;
  const accommodation = estimateAccommodation(context, travelers, nights, accommodationPrice, fuelCurrency);
  const food = estimateLunches(context, travelers, lunch, fuelCurrency);
  const costs = visitCosts(expenses, travelers);
  const knownCurrency = context.budget_currency ?? fuelCurrency ?? (accommodation.amount !== undefined || food.amount !== undefined ? 'RUB' : undefined);
  const currency = knownCurrency ?? (context.budget_amount === undefined
    ? matchingExpenseCurrency([context.visits_total, context.road_fees_total, ...(expenses?.ferries?.map(({ fare }) => fare) ?? [])], costs)
    : undefined);
  const hasVisits = expenses ? costs.length > 0 || expenses.unresolvedVisits : context.sightseeing !== false;
  const visits = travelerEstimate({ category: 'visits', status: hasVisits ? 'unknown' : 'excluded' }, context.visits_total, currency);
  if (!visits.entered_by_traveler && costs.length && !expenses?.unresolvedVisits
    && costs.every(cost => cost.amount === 0 || (cost.amount !== undefined && cost.currency === currency))) {
    visits.status = 'estimated';
    visits.amount = Number(costs.reduce((sum, cost) => sum + cost.amount!, 0).toFixed(2));
  }
  const roadFees = travelerEstimate({ category: 'road_fees', status: 'unknown' }, context.road_fees_total, currency);
  const ferries = expenses?.ferries;
  const ferry: RoadTripBudgetLine = { category: 'ferry', status: 'unknown' };
  if (ferries?.length && ferries.every(({ fare }) => fare && fare.currency === currency && validExpense(fare.amount))) {
    const sources = [...new Set(ferries.map(({ sourceUrl }) => sourceUrl))];
    ferry.status = 'estimated';
    ferry.amount = Number(ferries.reduce((total, { fare }) => total + fare!.amount, 0).toFixed(2));
    ferry.checked_at = ferries.map(({ checkedAt }) => checkedAt).sort()[0];
    if (sources.length === 1) {
      ferry.source_url = sources[0];
    }
  }
  const lines: readonly RoadTripBudgetLine[] = [
    fuel,
    accommodation,
    food,
    visits,
    roadFees,
    ...(ferries?.length ? [ferry] : []),
  ];
  const amounts = lines.flatMap(line => line.amount === undefined ? [] : [line.amount]);
  const estimatedSubtotal = amounts.length ? Number(amounts.reduce((sum, amount) => sum + amount, 0).toFixed(2)) : undefined;
  const requestedAmount = context.budget_amount;
  const limit = context.budget_limit === true;
  const overLimit = estimatedSubtotal !== undefined && requestedAmount !== undefined && estimatedSubtotal > requestedAmount;
  const affordability = estimateAffordability(context, nights, travelers, lunch?.lunchesPerTraveler, lines, expenses?.accommodationPrices);
  return {
    ...(currency === undefined ? {} : { currency }),
    ...(requestedAmount === undefined ? {} : { requested_amount: requestedAmount }),
    limit,
    status: limit ? overLimit ? 'over_limit' : 'limit_unverified' : 'partial',
    nights,
    ...(accommodation.amount !== undefined || food.amount !== undefined || costs.some(cost => (cost.amount ?? 0) > 0) ? { party_size: travelers } : {}),
    ...(accommodation.amount === undefined ? {} : { accommodation_class: context.accommodation_class }),
    ...(food.amount === undefined ? {} : { lunches_per_traveler: lunch?.lunchesPerTraveler }),
    ...(expenses?.toll === undefined ? {} : { road_toll: expenses.toll ? 'present' : 'absent' }),
    ...(expenses?.toll && expenses.withinRussia ? { road_tariff_url: 'https://avtodor-tr.ru/business/road/tariffs/' } : {}),
    ...(costs.length && !visits.entered_by_traveler ? { visit_costs: costs } : {}),
    lines,
    ...(estimatedSubtotal === undefined ? {} : { estimated_subtotal: estimatedSubtotal }),
    ...(affordability === undefined ? {} : { affordability }),
  };
}
