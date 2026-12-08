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
const workbookTimeout = 7_000;
const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
type PriceItem = 'gasoline' | 'diesel' | '92' | '95' | '98' | NonNullable<RoadTripContext['accommodation_class']> | 'lunch';
const priceFamilies = ['fuel', 'accommodation', 'food'] as const;
type PriceFamily = (typeof priceFamilies)[number];
const priceLabels = new Map<string, readonly [PriceFamily, PriceItem]>([
  ['бензин автомобильный', ['fuel', 'gasoline']],
  ['бензин автомобильный марки аи-92, л', ['fuel', '92']],
  ['бензин автомобильный марки аи-95, л', ['fuel', '95']],
  ['бензин автомобильный марки аи-98 и выше, л', ['fuel', '98']],
  ['дизельное топливо, л', ['fuel', 'diesel']],
  ['проживание в гостинице 1* или в мотеле, сутки с человека', ['accommodation', 'motel']],
  ['проживание в гостинице 2*, сутки с человека', ['accommodation', 'hotel_2']],
  ['проживание в гостинице 3*, сутки с человека', ['accommodation', 'hotel_3']],
  ['проживание в гостинице 4*-5*, сутки с человека', ['accommodation', 'hotel_4_5']],
  ['проживание в хостеле, сутки с человека', ['accommodation', 'hostel']],
  ['обед в столовой, кафе, закусочной (кроме столовой в организации), на 1 человека', ['food', 'lunch']],
]);

type WorkbookLoader = (signal: AbortSignal) => Promise<readonly RosstatFuelSheet[]>;
type PriceObservation = { date: number; prices: Map<PriceItem, number> };
type PriceObservations = Partial<Record<PriceFamily, PriceObservation>>;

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

function latestObservations(sheets: readonly RosstatFuelSheet[], now: number): PriceObservations {
  const latest: PriceObservations = {};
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
    const rows = new Map<PriceItem, { family: PriceFamily; cells: readonly unknown[] }>();
    const duplicated = new Set<PriceItem>();
    for (const cells of data.slice(header + 1)) {
      const label = priceLabels.get(normalized(cells[0]));
      if (label) {
        const [family, item] = label;
        if (rows.has(item)) {
          duplicated.add(item);
        }
        rows.set(item, { family, cells });
      }
    }
    for (const item of duplicated) {
      rows.delete(item);
    }
    for (const [column, cell] of data[header]!.entries()) {
      const date = observationDate(cell, year);
      if (date === undefined || date > now || date <= now - maximumObservationAge) {
        continue;
      }
      const prices = {
        fuel: new Map<PriceItem, number>(),
        accommodation: new Map<PriceItem, number>(),
        food: new Map<PriceItem, number>(),
      };
      for (const [item, { family, cells }] of rows) {
        const price = cells[column];
        if (typeof price === 'number' && Number.isFinite(price) && price >= 0.01) {
          prices[family].set(item, Number(price.toFixed(2)));
        }
      }
      for (const family of priceFamilies) {
        const previous = latest[family];
        if (prices[family].size && (!previous || date > previous.date)) {
          latest[family] = { date, prices: prices[family] };
        }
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

function canUseRubPrices({ budget_currency, budget_amount }: RoadTripContext) {
  return budget_currency === 'RUB' || (budget_currency === undefined && budget_amount === undefined);
}

export function createRoadTripPriceReaders(load: WorkbookLoader = fetchRosstatFuelWorkbook) {
  const observations: PriceObservations = {};
  const nextRefreshAt: Record<PriceFamily, number> = { fuel: 0, accommodation: 0, food: 0 };
  let refresh: Promise<void> | undefined;

  async function refreshPrices() {
    let updated: PriceObservations;
    try {
      updated = latestObservations(await load(AbortSignal.timeout(workbookTimeout)), Date.now());
    }
    catch {
      updated = {};
    }
    const now = Date.now();
    for (const family of priceFamilies) {
      const next = updated[family];
      const previous = observations[family];
      if (next && (!previous || next.date >= previous.date)) {
        observations[family] = next;
        nextRefreshAt[family] = Math.min(now + refreshInterval, next.date + maximumObservationAge);
      }
      else {
        nextRefreshAt[family] = now + retryInterval;
      }
    }
  }

  async function readPrice(family: PriceFamily, item: PriceItem, signal: AbortSignal): Promise<RoadTripFuelPrice | undefined> {
    if (Date.now() >= nextRefreshAt[family]) {
      refresh ??= refreshPrices().finally(() => {
        refresh = undefined;
      });
      await waitForRefresh(refresh, signal);
    }
    signal.throwIfAborted();
    const observation = observations[family];
    const date = observation?.date;
    const amount = observation?.prices.get(item);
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
  }

  return {
    async readFuelPrice(context: RoadTripContext, signal: AbortSignal) {
      signal.throwIfAborted();
      const { fuel_in_budget, fuel_type, fuel_grade } = context;
      if (!fuel_in_budget || !canUseRubPrices(context)) {
        return;
      }
      const fuel = fuel_type === 'diesel' ? fuel_type : fuel_type === 'gasoline' ? fuel_grade ?? fuel_type : undefined;
      if (fuel && fuel !== '100') {
        return readPrice('fuel', fuel, signal);
      }
    },
    async readAccommodationPrice(context: RoadTripContext, signal: AbortSignal) {
      signal.throwIfAborted();
      const { accommodation_class, party_size } = context;
      if (accommodation_class && party_size !== undefined && Number.isSafeInteger(party_size) && party_size > 0 && canUseRubPrices(context)) {
        return readPrice('accommodation', accommodation_class, signal);
      }
    },
    async readFoodPrice(context: RoadTripContext, signal: AbortSignal) {
      signal.throwIfAborted();
      const { food_in_budget, food_lunches, party_size } = context;
      const plansLunches = food_lunches === 'daily' || (typeof food_lunches === 'number' && Number.isSafeInteger(food_lunches) && food_lunches > 0);
      if (food_in_budget !== false && plansLunches && party_size !== undefined && Number.isSafeInteger(party_size) && party_size > 0 && canUseRubPrices(context)) {
        return readPrice('food', 'lunch', signal);
      }
    },
  };
}

export function createRoadTripFuelPriceReader(load?: WorkbookLoader) {
  return createRoadTripPriceReaders(load).readFuelPrice;
}

export const {
  readFuelPrice: readRoadTripFuelPrice,
  readAccommodationPrice: readRoadTripAccommodationPrice,
  readFoodPrice: readRoadTripFoodPrice,
} = createRoadTripPriceReaders();
