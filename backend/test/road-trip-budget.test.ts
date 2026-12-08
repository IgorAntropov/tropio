import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { estimateRoadTripBudget } from '../src/ai/road-trip-budget.js';
import type { RoadTripFuelPrice } from '../src/ai/road-trip-budget.js';
import type { RoadTripContext } from '../src/ai/road-trip-context.js';

const fuelPrice: RoadTripFuelPrice = {
  amount: 65,
  currency: 'RUB',
  source_url: 'https://prices.example/fuel',
  checked_at: '2026-12-06T09:00:00.000Z',
  valid_until: '2026-12-08T09:00:00.000Z',
};
const withFuel: RoadTripContext = {
  fuel_in_budget: true,
  fuel_type: 'gasoline',
  consumption_per_100km: 8.5,
};

describe('road trip budget', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-07T09:00:00Z'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses the checked unit price and labels the sum as a subtotal', () => {
    const budget = estimateRoadTripBudget(withFuel, 500_000, 2, fuelPrice);

    expect(budget).toEqual({
      currency: 'RUB',
      limit: false,
      status: 'partial',
      nights: 2,
      lines: [
        {
          category: 'fuel',
          status: 'estimated',
          amount: 2762.5,
          quantity: 42.5,
          unit: 'l',
          source_url: fuelPrice.source_url,
          checked_at: fuelPrice.checked_at,
        },
        { category: 'accommodation', status: 'unknown' },
        { category: 'food', status: 'unknown' },
        { category: 'visits', status: 'unknown' },
        { category: 'road_fees', status: 'unknown' },
      ],
      estimated_subtotal: 2762.5,
    });
  });

  it('combines fuel with lodging for each traveler and planned night', () => {
    const budget = estimateRoadTripBudget({
      ...withFuel,
      party_size: 2,
      accommodation_class: 'hotel_2',
      budget_currency: 'RUB',
      budget_amount: 9000,
      budget_limit: true,
    },
    500_000, 2, fuelPrice, { ...fuelPrice, amount: 1945.56, source_url: 'https://prices.example/lodging' });
    expect(budget).toMatchObject({
      party_size: 2,
      accommodation_class: 'hotel_2',
      currency: 'RUB',
      estimated_subtotal: 10544.74,
      status: 'over_limit',
    });
    expect(budget.lines[1]).toMatchObject({
      category: 'accommodation',
      status: 'estimated',
      amount: 7782.24,
      source_url: 'https://prices.example/lodging',
    });
  });

  it('adds only the agreed lunches for each guest and planned travel day', () => {
    const context: RoadTripContext = {
      ...withFuel,
      party_size: 2,
      accommodation_class: 'hotel_2',
      food_lunches: 'daily',
      budget_currency: 'RUB',
      budget_limit: true,
      budget_amount: 20000,
    };
    const estimate = estimateRoadTripBudget(context, 500_000, 1, fuelPrice, { ...fuelPrice, amount: 1945.56 }, {
      lunchesPerTraveler: 2,
      price: { ...fuelPrice, amount: 637.51, source_url: 'https://prices.example/lunch' },
    });
    expect(estimate.lines[2]).toMatchObject({
      category: 'food',
      status: 'estimated',
      amount: 2550.04,
      source_url: 'https://prices.example/lunch',
    });
    expect(estimate).toMatchObject({
      party_size: 2,
      lunches_per_traveler: 2,
      estimated_subtotal: 9203.66,
      status: 'limit_unverified',
    });
  });

  it('reserves road expenses and lunches when comparing lodging and rounds down the amount per lunch', () => {
    const budget = estimateRoadTripBudget({
      ...withFuel,
      accommodation_class: 'hotel_2',
      budget_amount: 10_000,
      budget_currency: 'RUB',
      budget_limit: true,
      party_size: 2,
      road_fees_total: { amount: 500, currency: 'RUB' },
      visits_total: { amount: 700, currency: 'RUB' },
    }, 500_000, 1, fuelPrice, { ...fuelPrice, amount: 2_000 }, {
      lunchesPerTraveler: 2,
      price: { ...fuelPrice, amount: 600 },
    }, {
      visits: [],
      toll: true,
      withinRussia: true,
      accommodationPrices: {
        hotel_2: { ...fuelPrice, amount: 2_000 },
        hostel: { ...fuelPrice, amount: 1_700, source_url: 'https://prices.example/lodging' },
      },
    });

    expect(budget.affordability).toEqual({
      remaining_amount: 6037.5,
      unknown_expenses: false,
      lodging_options: [{
        accommodation_class: 'hostel',
        estimated_total: 3400,
        source_url: 'https://prices.example/lodging',
        checked_at: fuelPrice.checked_at,
      }],
      lunch_ceiling_per_person: 509.37,
    });
    expect(budget).toMatchObject({ status: 'over_limit', limit: true, accommodation_class: 'hotel_2' });
    expect(budget.lines[1]).toMatchObject({ category: 'accommodation', amount: 4000 });
  });

  it('marks unknown road and ferry expenses and only compares usable lodging prices', () => {
    const budget = estimateRoadTripBudget({
      budget_amount: 5_000,
      budget_currency: 'RUB',
      budget_limit: true,
      fuel_in_budget: false,
      party_size: 2,
    }, 100_000, 1, undefined, undefined, { lunchesPerTraveler: 1 }, {
      visits: [],
      withinRussia: true,
      ferries: [{ sourceUrl: 'https://prices.example/ferry', checkedAt: fuelPrice.checked_at }],
      accommodationPrices: {
        hotel_2: { ...fuelPrice, amount: 1_700 },
        hostel: { ...fuelPrice, amount: 800, valid_until: '2026-12-07T08:00:00Z' },
        motel: { ...fuelPrice, amount: 1_300 },
      },
    });

    expect(budget.affordability).toMatchObject({
      remaining_amount: 5000,
      unknown_expenses: true,
      lodging_options: [
        { accommodation_class: 'motel', estimated_total: 2600 },
        { accommodation_class: 'hotel_2', estimated_total: 3400 },
      ],
    });
    expect(budget.affordability).not.toHaveProperty('lunch_ceiling_per_person');
    expect(budget).toMatchObject({ status: 'limit_unverified', limit: true });
    expect(budget.lines[1]).toEqual({ category: 'accommodation', status: 'unknown' });
  });

  it('calculates the lunch ceiling in the budget currency when no overnight stay is needed', () => {
    const budget = estimateRoadTripBudget({
      budget_amount: 55,
      budget_currency: 'EUR',
      fuel_in_budget: false,
      party_size: 3,
      road_fees_total: { amount: 25.99, currency: 'EUR' },
      sightseeing: false,
    }, 100_000, 0, undefined, undefined, { lunchesPerTraveler: 2 });

    expect(budget.affordability).toEqual({
      remaining_amount: 29.01,
      unknown_expenses: false,
      lodging_options: [],
      lunch_ceiling_per_person: 4.83,
    });
  });

  it('caps the remaining amount at zero and omits guidance when neither lodging nor food is planned', () => {
    const context: RoadTripContext = {
      budget_amount: 100,
      budget_currency: 'RUB',
      food_in_budget: false,
      fuel_in_budget: false,
      road_fees_total: { amount: 300, currency: 'RUB' },
      sightseeing: false,
    };
    expect(estimateRoadTripBudget(context, 100_000, 0).affordability).toBeUndefined();
    expect(estimateRoadTripBudget(context, 100_000, 1).affordability).toEqual({
      remaining_amount: 0,
      unknown_expenses: false,
      lodging_options: [],
    });
  });

  it('does not charge explicitly excluded food or show an expired lunch price', () => {
    const context: RoadTripContext = { party_size: 2, food_lunches: 1 };
    const lunch = { lunchesPerTraveler: 1, price: { ...fuelPrice, amount: 637.51 } };
    expect(estimateRoadTripBudget({ ...context, food_in_budget: false }, 0, 0, undefined, undefined, lunch).lines[2]?.status).toBe('excluded');
    expect(estimateRoadTripBudget(context, 0, 0, undefined, undefined, { ...lunch, price: { ...lunch.price, valid_until: '2026-12-07T09:00:00Z' } }).lines[2]?.status).toBe('unknown');
  });

  it('sums ticket prices for the group and keeps road tariffs separate from map detection', () => {
    const checkedAt = '2026-12-07T08:30:00.000Z';
    const visits = [
      { name: 'Музей', price: {
        amount: 350,
        currency: 'RUB' as const,
        source_url: 'https://www.openstreetmap.org/node/1',
        checked_at: checkedAt,
      } },
      { name: 'Парк', price: { amount: 0, source_url: 'https://www.openstreetmap.org/way/2', checked_at: checkedAt } },
    ];
    const extras = { visits, toll: true, withinRussia: true };
    const budget = estimateRoadTripBudget({ party_size: 3, road_fees_total: { amount: 500, currency: 'RUB' } },
      100_000, 0, undefined, undefined, undefined, extras);
    expect(budget).toMatchObject({
      currency: 'RUB',
      party_size: 3,
      road_toll: 'present',
      estimated_subtotal: 1550,
      visit_costs: [
        {
          name: 'Музей',
          amount: 1050,
          currency: 'RUB',
          checked_at: checkedAt,
        },
        { name: 'Парк', amount: 0 },
      ],
    });
    expect(budget.lines[3]).toMatchObject({ status: 'estimated', amount: 1050 });
    expect(budget.lines[4]).toMatchObject({ status: 'estimated', amount: 500, entered_by_traveler: true });

    const partial = estimateRoadTripBudget({
      party_size: 3,
      budget_currency: 'EUR',
      budget_amount: 1000,
      budget_limit: true,
    },
    100_000, 0, undefined, undefined, undefined, { ...extras, toll: false });
    expect(partial).toMatchObject({ status: 'limit_unverified', road_toll: 'absent' });
    expect(partial.lines[3]?.status).toBe('unknown');
    expect(partial.lines[4]?.status).toBe('unknown');
    expect(partial.estimated_subtotal).toBeUndefined();
  });

  it('keeps partially sourced visits out of the subtotal and accepts a traveler total for the whole category', () => {
    const extras = { visits: [{ name: 'Музей' }], withinRussia: false };
    const budget = estimateRoadTripBudget({}, 100_000, 0, undefined, undefined, undefined, extras);
    expect(budget.visit_costs).toEqual([{ name: 'Музей' }]);
    expect(budget.lines[3]?.status).toBe('unknown');
    const manual = estimateRoadTripBudget({ visits_total: { amount: 2000, currency: 'RUB' } },
      100_000, 0, undefined, undefined, undefined, extras);
    expect(manual.lines[3]).toMatchObject({ status: 'estimated', amount: 2000, entered_by_traveler: true });
    expect(manual.estimated_subtotal).toBe(2000);
    expect(manual.visit_costs).toBeUndefined();
  });

  it('keeps an expired lodging price unknown and does not add it to the subtotal', () => {
    const budget = estimateRoadTripBudget({ party_size: 2, accommodation_class: 'motel' }, 100_000, 1, undefined,
      { ...fuelPrice, amount: 1845.78, valid_until: '2026-12-07T09:00:00.000Z' });
    expect(budget.lines[1]).toEqual({ category: 'accommodation', status: 'unknown' });
    expect(budget.estimated_subtotal).toBeUndefined();
  });

  it('does not charge for lodging with no planned overnight or use a price in a different currency', () => {
    const context: RoadTripContext = { party_size: 2, accommodation_class: 'hostel', budget_currency: 'EUR' };
    expect(estimateRoadTripBudget(context, 100_000, 1, undefined, fuelPrice).lines[1]).toEqual({ category: 'accommodation', status: 'unknown' });
    expect(estimateRoadTripBudget({ ...context, budget_currency: 'RUB' }, 100_000, 0, undefined, fuelPrice).lines[1]).toEqual({ category: 'accommodation', status: 'excluded' });
  });

  it.each<Partial<RoadTripFuelPrice>>([
    { valid_until: '2026-12-07T09:00:00.000Z' },
    { checked_at: '2026-12-07T10:00:00.000Z' },
    { checked_at: 'invalid' },
    { currency: 'USD' },
    { source_url: 'http://prices.example/fuel' },
    { source_url: 'https://someone:password@prices.example/fuel' },
    { amount: Number.NaN },
    { amount: -1 },
  ])('keeps mileage-based quantity when the unit price cannot be used: %o', (invalid) => {
    const budget = estimateRoadTripBudget({ ...withFuel, budget_currency: 'RUB' }, 100_000, 1, { ...fuelPrice, ...invalid });

    expect(budget.lines[0]).toEqual({
      category: 'fuel',
      status: 'unknown',
      quantity: 8.5,
      unit: 'l',
    });
    expect(budget).not.toHaveProperty('estimated_subtotal');
  });

  it('reports EV consumption in kWh and preserves a soft budget', () => {
    const budget = estimateRoadTripBudget({
      fuel_in_budget: true,
      fuel_type: 'electric',
      consumption_per_100km: 20,
      budget_amount: 10_000,
      budget_currency: 'RUB',
    }, 200_000, 0);

    expect(budget).toMatchObject({ requested_amount: 10_000, limit: false, status: 'partial' });
    expect(budget.lines[0]).toEqual({
      category: 'fuel',
      status: 'unknown',
      quantity: 40,
      unit: 'kwh',
    });
    expect(budget.lines[1]).toEqual({ category: 'accommodation', status: 'excluded' });
  });

  it('does not infer consumption or a zero subtotal from missing data', () => {
    const budget = estimateRoadTripBudget({
      fuel_in_budget: true,
      fuel_type: 'diesel',
      consumption_estimate: true,
    }, 200_000, 1, fuelPrice);

    expect(budget.lines[0]).toEqual({ category: 'fuel', status: 'unknown' });
    expect(budget).not.toHaveProperty('estimated_subtotal');
  });

  it('respects fuel paid separately and leaves visits out when sightseeing was declined', () => {
    const budget = estimateRoadTripBudget({ ...withFuel, fuel_in_budget: false, sightseeing: false }, 200_000, 1, fuelPrice);

    expect(budget.lines[0]).toEqual({ category: 'fuel', status: 'excluded' });
    expect(budget.lines[3]).toEqual({ category: 'visits', status: 'excluded' });
    expect(budget).not.toHaveProperty('estimated_subtotal');
  });

  it.each([
    [3000, 'limit_unverified'],
    [1000, 'over_limit'],
  ])('never marks a hard limit of %i as confirmed', (budget_amount, status) => {
    const budget = estimateRoadTripBudget({
      ...withFuel,
      budget_amount,
      budget_currency: 'RUB',
      budget_limit: true,
    }, 500_000, 2, fuelPrice);

    expect(budget).toMatchObject({ limit: true, status, estimated_subtotal: 2762.5 });
  });
});
