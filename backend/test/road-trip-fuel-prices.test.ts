import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { RoadTripContext } from '../src/ai/road-trip-context.js';
import { readRoadTripFuelPrice } from '../src/ai/road-trip-fuel-prices.js';

const sourceUrl = 'https://www.rosstat.gov.ru/storage/mediabank/182_02-12-2026.pdf';
const currentTime = '2026-12-07T09:00:00.000Z';

describe('Rosstat national fuel price release', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each<[RoadTripContext, number]>([
    [{ fuel_type: 'gasoline' }, 74.93],
    [{ fuel_type: 'gasoline', fuel_grade: '92' }, 70.83],
    [{ fuel_type: 'gasoline', fuel_grade: '95' }, 77.12],
    [{ fuel_type: 'gasoline', fuel_grade: '98' }, 104.58],
    [{ fuel_type: 'diesel' }, 88.13],
  ])('selects the published Russian mean for %o', async (fuel, amount) => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(currentTime));

    await expect(readRoadTripFuelPrice({ ...fuel, fuel_in_budget: true }, new AbortController().signal)).resolves.toEqual({
      amount,
      currency: 'RUB',
      source_url: sourceUrl,
      checked_at: '2026-12-02T16:00:00.000Z',
      valid_until: '2026-12-09T16:00:00.000Z',
    });
  });

  it.each<RoadTripContext>([
    { fuel_type: 'gasoline', fuel_grade: '100' },
    { fuel_type: 'electric' },
    { fuel_type: 'lpg' },
    { fuel_type: 'diesel', fuel_in_budget: false },
    { fuel_type: 'diesel', budget_currency: 'USD' },
    {},
  ])('does not substitute a different price for %o', async (fuel) => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(currentTime));

    await expect(readRoadTripFuelPrice({ fuel_in_budget: true, ...fuel }, new AbortController().signal)).resolves.toBeUndefined();
  });

  it.each(['2026-12-02T15:59:59.999Z', '2026-12-09T16:00:00.000Z'])('skips the release outside its validity window at %s', async (time) => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(time));

    await expect(readRoadTripFuelPrice({ fuel_in_budget: true, fuel_type: 'diesel' }, new AbortController().signal)).resolves.toBeUndefined();
  });

  it('respects cancellation', async () => {
    const signal = AbortSignal.abort(new Error('cancelled'));

    await expect(readRoadTripFuelPrice({ fuel_in_budget: true, fuel_type: 'diesel' }, signal)).rejects.toThrow('cancelled');
  });
});
