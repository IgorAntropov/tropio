import type { RoadTripFuelPrice } from './road-trip-budget.js';
import type { RoadTripContext } from './road-trip-context.js';

const rosstatNationalAverage = {
  currency: 'RUB',
  source_url: 'https://www.rosstat.gov.ru/storage/mediabank/182_02-12-2026.pdf',
  checked_at: '2026-12-02T16:00:00.000Z',
  valid_until: '2026-12-09T16:00:00.000Z',
} as const;

const gasolineMean = 74.93;
const dieselMean = 88.13;
const gasolineGrades: Partial<Record<NonNullable<RoadTripContext['fuel_grade']>, number>> = {
  92: 70.83,
  95: 77.12,
  98: 104.58,
};

export async function readRoadTripFuelPrice(context: RoadTripContext, signal: AbortSignal): Promise<RoadTripFuelPrice | undefined> {
  signal.throwIfAborted();
  const { fuel_in_budget, fuel_type, fuel_grade, budget_currency } = context;
  const now = Date.now();
  if (!fuel_in_budget || (budget_currency !== undefined && budget_currency !== rosstatNationalAverage.currency)
    || now < Date.parse(rosstatNationalAverage.checked_at) || now >= Date.parse(rosstatNationalAverage.valid_until)) {
    return;
  }
  switch (fuel_type) {
    case 'gasoline': {
      const amount = fuel_grade === undefined ? gasolineMean : gasolineGrades[fuel_grade];
      return amount === undefined ? undefined : { ...rosstatNationalAverage, amount };
    }
    case 'diesel':
      return { ...rosstatNationalAverage, amount: dieselMean };
  }
}
