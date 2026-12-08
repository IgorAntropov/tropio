import { zipSync } from 'fflate';
import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { RoadTripContext } from '../src/ai/road-trip-context.js';
import {
  createRoadTripFuelPriceReader,
  createRoadTripPriceReaders,
} from '../src/ai/road-trip-fuel-prices.js';
import { readRosstatFuelWorkbook } from '../src/ai/rosstat-fuel-workbook.js';

const source = 'https://rosstat.gov.ru/storage/mediabank/Nedel_sred_cen.xlsx';
const fuel: RoadTripContext = { fuel_in_budget: true, fuel_type: 'gasoline', fuel_grade: '95' };
const accommodation: RoadTripContext = { party_size: 2, accommodation_class: 'hotel_2' };
const food: RoadTripContext = { party_size: 2, food_lunches: 'daily' };
const signal = new AbortController().signal;

function workbook(dates: string[] = ['на 23 ноября', 'на 30 ноября'], prices: (number | null)[] = [76.58, 77.12]) {
  return [{ name: '2026', data: [
    [null, 'Еженедельные средние потребительские цены на отдельные товары и услуги по Российской Федерации в 2026 г.*'],
    [null, 'на конец периода, рублей за единицу измерения'],
    ['Наименование', ...dates],
    ['Дизельное топливо, л', 87.73, 88.13, 89.2],
    ['Бензин автомобильный', 74.41, 74.93, 75.21],
    ['Бензин автомобильный марки АИ-92, л', 70.31, 70.83, 71.2],
    ['Бензин автомобильный марки АИ-95, л', ...prices],
    ['Бензин автомобильный марки АИ-98 и выше, л', 104.39, 104.58, 104.92],
    ['Проживание в гостинице 1* или в мотеле, сутки с человека', 1_755.4, 1_845.78],
    ['Проживание в гостинице 2*, сутки с человека', 1_906.8, 1_945.56],
    ['Проживание в гостинице 3*, сутки с человека', 2_443.2, 2_560.75],
    ['Проживание в гостинице 4*-5*, сутки с человека', 4_510.45, 4_670.33],
    ['Проживание в хостеле, сутки с человека', 814.7, 846.49],
    ['Обед в столовой, кафе, закусочной (кроме столовой в организации), на 1 человека', 628.2, 637.51],
  ] }];
}

describe('Rosstat national fuel prices', () => {
  afterEach(() => vi.restoreAllMocks());

  it('uses the latest observation and shares it across requested fuel types', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-07T09:00:00Z'));
    const load = vi.fn().mockResolvedValue(workbook());
    const read = createRoadTripFuelPriceReader(load);
    const prices = await Promise.all([
      read(fuel, signal),
      read({ ...fuel, fuel_grade: '92' }, signal),
      read({ ...fuel, fuel_grade: '98' }, signal),
      read({ ...fuel, fuel_grade: undefined }, signal),
      read({ ...fuel, fuel_type: 'diesel' }, signal),
    ]);

    expect(prices.map(price => price?.amount)).toEqual([77.12, 70.83, 104.58, 74.93, 88.13]);
    expect(prices[0]).toMatchObject({ currency: 'RUB', source_url: source, checked_at: '2026-11-30T00:00:00.000Z' });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('refreshes for a newer observation and keeps a fresh price across a failed refresh', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-08T09:00:00Z'));
    const load = vi.fn().mockResolvedValueOnce(workbook())
      .mockRejectedValueOnce(new Error('source unavailable'))
      .mockResolvedValue(workbook(['на 23 ноября', 'на 30 ноября', 'на 7 декабря'], [76.58, 77.12, 77.46]));
    const read = createRoadTripFuelPriceReader(load);

    await expect(read(fuel, signal)).resolves.toMatchObject({ amount: 77.12 });
    clock.mockReturnValue(Date.parse('2026-12-08T15:00:00Z'));
    await expect(read(fuel, signal)).resolves.toMatchObject({ amount: 77.12 });
    await expect(read(fuel, signal)).resolves.toMatchObject({ amount: 77.12 });
    expect(load).toHaveBeenCalledTimes(2);
    clock.mockReturnValue(Date.parse('2026-12-09T17:00:00Z'));
    await expect(read(fuel, signal)).resolves.toMatchObject({ amount: 77.46, checked_at: '2026-12-07T00:00:00.000Z' });
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('returns no price when the last observation expires, even if a refresh fails', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-09T23:59:59Z'));
    const load = vi.fn().mockResolvedValueOnce(workbook()).mockRejectedValue(new Error('source unavailable'));
    const read = createRoadTripFuelPriceReader(load);

    await expect(read(fuel, signal)).resolves.toMatchObject({ amount: 77.12, valid_until: '2026-12-10T00:00:00.000Z' });
    clock.mockReturnValue(Date.parse('2026-12-10T00:00:00Z'));
    await expect(read(fuel, signal)).resolves.toBeUndefined();
  });

  it('picks the observation across December and January and skips future columns', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2027-01-03T09:00:00Z'));
    const [previous] = workbook(['на 21 декабря', 'на 28 декабря']);
    const [current] = workbook(['на 4 января', 'на 11 января']);
    const read = createRoadTripFuelPriceReader(vi.fn().mockResolvedValue([
      previous,
      { name: '2027', data: current!.data.map(row => row.map(cell => typeof cell === 'string' ? cell.replace('2026', '2027') : cell)) },
    ]));

    await expect(read(fuel, signal)).resolves.toMatchObject({ checked_at: '2026-12-28T00:00:00.000Z' });
  });

  it('leaves a missing or invalid grade in the latest observation unknown', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-07T09:00:00Z'));
    const read = createRoadTripFuelPriceReader(vi.fn().mockResolvedValue(workbook(undefined, [76.58, null])));

    await expect(read(fuel, signal)).resolves.toBeUndefined();
    await expect(read({ ...fuel, fuel_type: 'diesel' }, signal)).resolves.toMatchObject({ amount: 88.13 });
  });

  it('ignores a newer date with a completely empty column', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-08T09:00:00Z'));
    const [sheet] = workbook();
    sheet!.data[2]!.push('на 7 декабря');
    for (const row of sheet!.data.slice(3)) {
      row[3] = null;
    }
    const read = createRoadTripFuelPriceReader(vi.fn().mockResolvedValue([sheet]));

    await expect(read(fuel, signal)).resolves.toMatchObject({ amount: 77.12, checked_at: '2026-11-30T00:00:00.000Z' });
  });

  it('keeps refreshing after a malformed workbook while rejecting regional or index data', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-08T08:00:00Z'));
    const [regional] = workbook();
    regional!.data[0] = [null, 'Еженедельные средние потребительские цены по Томской области в 2026 г.'];
    const load = vi.fn().mockResolvedValueOnce([regional]).mockResolvedValue(workbook());
    const read = createRoadTripFuelPriceReader(load);

    await expect(read(fuel, signal)).resolves.toBeUndefined();
    clock.mockReturnValue(Date.parse('2026-12-08T08:15:00Z'));
    await expect(read(fuel, signal)).resolves.toMatchObject({ amount: 77.12 });
  });

  it.each<RoadTripContext>([
    { fuel_grade: '100' },
    { fuel_type: 'electric' },
    { fuel_type: 'lpg' },
    { fuel_in_budget: false },
    { budget_currency: 'USD' },
    { budget_amount: 80_000 },
  ])('skips the network when the source cannot price %o', async (context) => {
    const load = vi.fn();
    const read = createRoadTripFuelPriceReader(load);

    await expect(read({ ...fuel, ...context }, signal)).resolves.toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  it('lets one caller cancel without cancelling a shared refresh', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-07T09:00:00Z'));
    let finishDownload: (sheets: ReturnType<typeof workbook>) => void;
    const download = new Promise<ReturnType<typeof workbook>>((resolve) => {
      finishDownload = resolve;
    });
    const load = vi.fn().mockReturnValue(download);
    const read = createRoadTripFuelPriceReader(load);
    const caller = new AbortController();
    const cancelled = read(fuel, caller.signal);
    const remaining = read(fuel, signal);
    caller.abort(new Error('cancelled'));
    await expect(cancelled).rejects.toThrow('cancelled');
    finishDownload!(workbook());
    await expect(remaining).resolves.toMatchObject({ amount: 77.12 });
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('Rosstat national accommodation prices', () => {
  afterEach(() => vi.restoreAllMocks());

  it('uses the exact overnight category and shares one refresh with fuel', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-07T09:00:00Z'));
    const load = vi.fn().mockResolvedValue(workbook());
    const { readFuelPrice, readAccommodationPrice } = createRoadTripPriceReaders(load);
    const prices = await Promise.all([
      readFuelPrice(fuel, signal),
      readAccommodationPrice(accommodation, signal),
      readAccommodationPrice({ ...accommodation, accommodation_class: 'motel' }, signal),
      readAccommodationPrice({ ...accommodation, accommodation_class: 'hotel_3' }, signal),
      readAccommodationPrice({ ...accommodation, accommodation_class: 'hotel_4_5' }, signal),
      readAccommodationPrice({ ...accommodation, accommodation_class: 'hostel' }, signal),
    ]);

    expect(prices.map(price => price?.amount)).toEqual([77.12, 1_945.56, 1_845.78, 2_560.75, 4_670.33, 846.49]);
    expect(prices[1]).toMatchObject({ currency: 'RUB', source_url: source, checked_at: '2026-11-30T00:00:00.000Z' });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it.each<RoadTripContext>([
    { party_size: undefined },
    { party_size: 0 },
    { party_size: 1.5 },
    { accommodation_class: undefined },
    { budget_currency: 'EUR' },
    { budget_amount: 80_000 },
  ])('skips the network when accommodation cannot be priced: %o', async (context) => {
    const load = vi.fn();
    const { readAccommodationPrice } = createRoadTripPriceReaders(load);

    await expect(readAccommodationPrice({ ...accommodation, ...context }, signal)).resolves.toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  it('does not substitute a different category when the latest price is missing', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-07T09:00:00Z'));
    const [sheet] = workbook();
    sheet!.data.find(row => String(row[0]).startsWith('Проживание в гостинице 2*'))![2] = null;
    const { readAccommodationPrice } = createRoadTripPriceReaders(vi.fn().mockResolvedValue([sheet]));

    await expect(readAccommodationPrice(accommodation, signal)).resolves.toBeUndefined();
    await expect(readAccommodationPrice({ ...accommodation, accommodation_class: 'hostel' }, signal)).resolves.toMatchObject({ amount: 846.49 });
  });

  it.each(['fuel', 'accommodation'] as const)('uses the previous fresh observation when only %s is updated', async (family) => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-08T09:00:00Z'));
    const [sheet] = workbook();
    sheet!.data[2]!.push('на 7 декабря');
    for (const row of sheet!.data.slice(3)) {
      row[3] = null;
    }
    const isFuel = family === 'fuel';
    const label = isFuel ? 'Бензин автомобильный марки АИ-95' : 'Проживание в гостинице 2*';
    sheet!.data.find(row => String(row[0]).startsWith(label))![3] = isFuel ? 77.46 : 2_025.6;
    const load = vi.fn().mockResolvedValue([sheet]);
    const { readFuelPrice, readAccommodationPrice } = createRoadTripPriceReaders(load);
    const [fuelPrice, overnightPrice] = await Promise.all([readFuelPrice(fuel, signal), readAccommodationPrice(accommodation, signal)]);
    const previousDate = '2026-11-30T00:00:00.000Z';
    const nextDate = '2026-12-07T00:00:00.000Z';

    expect(fuelPrice).toMatchObject({ amount: isFuel ? 77.46 : 77.12, checked_at: isFuel ? nextDate : previousDate });
    expect(overnightPrice).toMatchObject({ amount: isFuel ? 1_945.56 : 2_025.6, checked_at: isFuel ? previousDate : nextDate });
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('Rosstat national food prices', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns the unit price for an explicitly planned lunch and shares one download with fuel and lodging', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-07T09:00:00Z'));
    const load = vi.fn().mockResolvedValue(workbook());
    const { readFuelPrice, readAccommodationPrice, readFoodPrice } = createRoadTripPriceReaders(load);
    const [lunch, gas, hotel] = await Promise.all([
      readFoodPrice(food, signal),
      readFuelPrice(fuel, signal),
      readAccommodationPrice(accommodation, signal),
    ]);

    expect([lunch?.amount, gas?.amount, hotel?.amount]).toEqual([637.51, 77.12, 1_945.56]);
    expect(lunch).toMatchObject({ currency: 'RUB', source_url: source, checked_at: '2026-11-30T00:00:00.000Z' });
    await expect(readFoodPrice({ ...food, food_lunches: 3 }, signal)).resolves.toEqual(lunch);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it.each<RoadTripContext>([
    { food_lunches: undefined },
    { food_lunches: 0 },
    { party_size: undefined },
    { party_size: 0 },
    { food_in_budget: false },
    { budget_currency: 'EUR' },
    { budget_amount: 80_000 },
  ])('skips the network when lunch cannot be priced: %o', async (context) => {
    const load = vi.fn();
    const { readFoodPrice } = createRoadTripPriceReaders(load);

    await expect(readFoodPrice({ ...food, ...context }, signal)).resolves.toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });

  it.each(['fuel', 'food'] as const)('ages lunch, fuel and lodging independently when only %s updates', async (family) => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-08T09:00:00Z'));
    const [sheet] = workbook();
    sheet!.data[2]!.push('на 7 декабря');
    for (const row of sheet!.data.slice(3)) {
      row[3] = null;
    }
    const isFood = family === 'food';
    sheet!.data.find(row => String(row[0]).startsWith(isFood ? 'Обед в столовой' : 'Бензин автомобильный марки АИ-95'))![3] = isFood ? 641.55 : 78.26;
    const { readFoodPrice, readFuelPrice, readAccommodationPrice } = createRoadTripPriceReaders(vi.fn().mockResolvedValue([sheet]));
    const [lunch, gas, hotel] = await Promise.all([readFoodPrice(food, signal), readFuelPrice(fuel, signal), readAccommodationPrice(accommodation, signal)]);
    const previousDate = '2026-11-30T00:00:00.000Z';
    const nextDate = '2026-12-07T00:00:00.000Z';

    expect(lunch).toMatchObject({ amount: isFood ? 641.55 : 637.51, checked_at: isFood ? nextDate : previousDate });
    expect(gas).toMatchObject({ amount: isFood ? 77.12 : 78.26, checked_at: isFood ? previousDate : nextDate });
    expect(hotel).toMatchObject({ amount: 1_945.56, checked_at: previousDate });
  });
});

describe('Rosstat workbook limits', () => {
  it.each([false, true])('rejects compressed content at the workbook limit, understated header %s', async (understated) => {
    const archive = zipSync({ 'xl/sharedStrings.xml': new Uint8Array(8 * 1024 * 1024 + 1) });
    if (understated) {
      new DataView(archive.buffer, archive.byteOffset, archive.byteLength).setUint32(22, 64, true);
    }

    await expect(readRosstatFuelWorkbook(archive)).rejects.toThrow('expanded size');
  });

  it.each(['<row r="99999"/>', '<row><c r="XFD10"/></row>'])('rejects oversized worksheet coordinates %s', async (row) => {
    const xml = new TextEncoder().encode(`<worksheet><sheetData>${row}</sheetData></worksheet>`);

    await expect(readRosstatFuelWorkbook(zipSync({ 'xl/worksheets/sheet3.xml': xml }))).rejects.toThrow('dimensions');
  });
});
