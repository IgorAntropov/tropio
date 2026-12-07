import type { RoadTripContext } from './road-trip-context.js';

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
  lines: readonly RoadTripBudgetLine[];
  estimated_subtotal?: number;
}

function estimateFuel(context: RoadTripContext, drivingDistanceM: number, price: RoadTripFuelPrice | undefined): RoadTripBudgetLine {
  const { fuel_in_budget, fuel_type, consumption_per_100km, budget_currency, budget_amount } = context;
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
  if (!price || (budget_currency === undefined ? budget_amount !== undefined : budget_currency !== price.currency)) {
    return line;
  }
  const source = URL.parse(price.source_url);
  const now = Date.now();
  const checkedAt = Date.parse(price.checked_at);
  const validUntil = Date.parse(price.valid_until);
  const amount = consumption * price.amount;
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

export function estimateRoadTripBudget(context: RoadTripContext, drivingDistanceM: number, nights: number, fuelPrice?: RoadTripFuelPrice): RoadTripBudget {
  const fuel = estimateFuel(context, drivingDistanceM, fuelPrice);
  const lines: readonly RoadTripBudgetLine[] = [
    fuel,
    { category: 'accommodation', status: nights === 0 ? 'excluded' : 'unknown' },
    { category: 'food', status: 'unknown' },
    { category: 'visits', status: context.sightseeing === false ? 'excluded' : 'unknown' },
    { category: 'road_fees', status: 'unknown' },
  ];
  const estimatedSubtotal = fuel.amount;
  const currency = context.budget_currency ?? (estimatedSubtotal === undefined ? undefined : fuelPrice?.currency);
  const requestedAmount = context.budget_amount;
  const limit = context.budget_limit === true;
  const overLimit = estimatedSubtotal !== undefined && requestedAmount !== undefined && estimatedSubtotal > requestedAmount;
  return {
    ...(currency === undefined ? {} : { currency }),
    ...(requestedAmount === undefined ? {} : { requested_amount: requestedAmount }),
    limit,
    status: limit ? overLimit ? 'over_limit' : 'limit_unverified' : 'partial',
    nights,
    lines,
    ...(estimatedSubtotal === undefined ? {} : { estimated_subtotal: estimatedSubtotal }),
  };
}
