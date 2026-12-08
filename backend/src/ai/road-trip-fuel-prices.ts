import type { RoadTripFuelPrice } from './road-trip-budget.js';
import type { RoadTripContext } from './road-trip-context.js';
import {
  fetchRosstatFuelWorkbook,
  rosstatFuelWorkbookUrl,
} from './rosstat-fuel-workbook.js';
import type { RosstatFuelSheet } from './rosstat-fuel-workbook.js';

const millisecondsPerDay = 86_400_000;
const maximumObservationAge = 10 * millisecondsPerDay;
const refreshInterval = 6 * 3_600_000;
const retryInterval = 15 * 60_000;
const fuelWorkbookTimeout = 7_000;
const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
type Fuel = 'gasoline' | 'diesel' | '92' | '95' | '98';
const fuelLabels = new Map<string, Fuel>([
  ['бензин автомобильный', 'gasoline'],
  ['бензин автомобильный марки аи-92, л', '92'],
  ['бензин автомобильный марки аи-95, л', '95'],
  ['бензин автомобильный марки аи-98 и выше, л', '98'],
  ['дизельное топливо, л', 'diesel'],
]);

type WorkbookLoader = (signal: AbortSignal) => Promise<readonly RosstatFuelSheet[]>;
type FuelObservation = { date: number; prices: Map<Fuel, number> };

function normalized(cell: unknown) {
  return typeof cell === 'string' ? cell.toLowerCase().replace(/\s+/gu, ' ').trim() : '';
}

function observationDate(cell: unknown, year: number) {
  const date = /^на (\d{1,2}) ([а-я]+)$/u.exec(normalized(cell));
  if (!date) {
    return;
  }
  const day = Number(date[1]);
  const month = months.indexOf(date[2]!);
  const time = Date.UTC(year, month, day);
  return month >= 0 && new Date(time).getUTCDate() === day ? time : undefined;
}

function latestObservation(sheets: readonly RosstatFuelSheet[], now: number): FuelObservation | undefined {
  let latest: FuelObservation | undefined;
  const currentYear = new Date(now).getUTCFullYear();
  for (const { name, data } of sheets) {
    const year = Number(name);
    if (!/^\d{4}$/u.test(name) || (year !== currentYear && year !== currentYear - 1)) {
      continue;
    }
    const header = data.findIndex(row => normalized(row[0]) === 'наименование');
    const title = data.slice(0, header).flat().map(normalized).join(' ');
    if (header < 0 || !title.includes('еженедельные средние потребительские цены')
      || !title.includes(`по российской федерации в ${year} г.`) || !title.includes('рублей за единицу измерения')) {
      continue;
    }
    const rows = new Map<Fuel, readonly unknown[]>();
    const duplicated = new Set<Fuel>();
    for (const row of data.slice(header + 1)) {
      const fuel = fuelLabels.get(normalized(row[0]));
      if (fuel) {
        if (rows.has(fuel)) {
          duplicated.add(fuel);
        }
        rows.set(fuel, row);
      }
    }
    for (const fuel of duplicated) {
      rows.delete(fuel);
    }
    for (const [column, cell] of data[header]!.entries()) {
      const date = observationDate(cell, year);
      if (date === undefined || date > now || date <= now - maximumObservationAge || (latest && date <= latest.date)) {
        continue;
      }
      const prices = new Map<Fuel, number>();
      for (const [fuel, row] of rows) {
        const price = row[column];
        if (typeof price === 'number' && Number.isFinite(price) && price >= 0.01) {
          prices.set(fuel, Number(price.toFixed(2)));
        }
      }
      if (prices.size) {
        latest = { date, prices };
      }
    }
  }
  return latest;
}

async function waitForRefresh(refresh: Promise<void>, signal: AbortSignal) {
  signal.throwIfAborted();
  let cancel: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
  });
  try {
    await Promise.race([refresh, cancelled]);
  }
  finally {
    signal.removeEventListener('abort', cancel!);
  }
}

export function createRoadTripFuelPriceReader(load: WorkbookLoader = fetchRosstatFuelWorkbook) {
  let observation: FuelObservation | undefined;
  let nextRefreshAt = 0;
  let refresh: Promise<void> | undefined;

  async function refreshPrices() {
    let updated: FuelObservation | undefined;
    try {
      updated = latestObservation(await load(AbortSignal.timeout(fuelWorkbookTimeout)), Date.now());
    }
    catch {
      updated = undefined;
    }
    const now = Date.now();
    if (updated && (!observation || updated.date >= observation.date)) {
      observation = updated;
      nextRefreshAt = Math.min(now + refreshInterval, observation.date + maximumObservationAge);
    }
    else {
      nextRefreshAt = now + retryInterval;
    }
  }

  return async (context: RoadTripContext, signal: AbortSignal): Promise<RoadTripFuelPrice | undefined> => {
    signal.throwIfAborted();
    const { fuel_in_budget, fuel_type, fuel_grade, budget_currency, budget_amount } = context;
    if (!fuel_in_budget || (budget_currency === undefined ? budget_amount !== undefined : budget_currency !== 'RUB')) {
      return;
    }
    const fuel = fuel_type === 'diesel' ? fuel_type : fuel_type === 'gasoline' ? fuel_grade ?? fuel_type : undefined;
    if (!fuel || fuel === '100') {
      return;
    }
    if (Date.now() >= nextRefreshAt) {
      refresh ??= refreshPrices().finally(() => {
        refresh = undefined;
      });
      await waitForRefresh(refresh, signal);
    }
    signal.throwIfAborted();
    const date = observation?.date;
    const amount = observation?.prices.get(fuel);
    const now = Date.now();
    if (date === undefined || amount === undefined || now < date || now >= date + maximumObservationAge) {
      return;
    }
    return {
      amount,
      currency: 'RUB',
      source_url: rosstatFuelWorkbookUrl,
      checked_at: new Date(date).toISOString(),
      valid_until: new Date(date + maximumObservationAge).toISOString(),
    };
  };
}

export const readRoadTripFuelPrice = createRoadTripFuelPriceReader();
