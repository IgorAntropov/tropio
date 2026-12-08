import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { readAiDialogInput } from '../src/ai/ai-dialog-intent.js';
import { AiRoadTripDialog } from '../src/ai/ai-road-trip-dialog.js';
import { RoadTripCrossingDialog } from '../src/ai/road-trip-crossing-dialog.js';

const source = { name: 'Оператор', url: 'https://operator.example/status' };
const signal = new AbortController().signal;

describe('crossing questions in the road trip dialog', () => {
  it('distinguishes the federal and regional Lena crossings and compares exact calendar dates', async () => {
    const read = vi.fn().mockResolvedValue({ status: 'planned', source, planned_opening: '2027-01-05' });
    const dialog = new RoadTripCrossingDialog(read);
    const federal = await dialog.interpret('Откроется ли зимник Якутск — Нижний Бестях 05.01.2027?', undefined, signal);
    expect(federal).toMatchObject({
      action: 'crossing_status',
      date: '2027-01-05',
      status: 'planned',
      planned_opening: '2027-01-05',
      source,
    });
    expect(read).toHaveBeenLastCalledWith('lena_federal', '2027-01-05', signal);

    read.mockResolvedValueOnce({ status: 'reported_open', source, max_vehicle_mass_kg: 3000 });
    const regional = await dialog.interpret('Работает ли переправа Хатассы — Нижний Бестях 8 декабря 2026 года?', undefined, signal);
    expect(regional).toMatchObject({
      action: 'crossing_status',
      date: '2026-12-08',
      status: 'reported_open',
      max_vehicle_mass_kg: 3000,
    });
    expect(regional?.crossing_id).not.toBe(federal?.crossing_id);
    expect(read).toHaveBeenLastCalledWith('lena_khatassy', '2026-12-08', signal);
  });

  it('keeps the known crossing while clarifying its date and does not infer a date range', async () => {
    const read = vi.fn().mockResolvedValue({ status: 'scheduled', source });
    const dialog = new RoadTripCrossingDialog(read);
    const question = await dialog.interpret('Проверь паром на Телецком озере', undefined, signal);
    expect(question).toMatchObject({ question: 'date', kind: 'ferry', status: 'unknown' });
    expect(await dialog.interpret('Проверь паром на Телецком озере 15 июля', undefined, signal)).toMatchObject({ question: 'date' });
    const previous = { crossing_id: question!.crossing_id };
    expect(await dialog.interpret('на 15 июля', previous, signal)).toMatchObject({ question: 'date' });
    expect(await dialog.interpret('Проверь паром на Телецком с 5 по 9 июля 2027', previous, signal)).toMatchObject({ question: 'date' });
    expect(await dialog.interpret('на 31.02.2027', previous, signal)).toMatchObject({ question: 'date' });
    expect(read).not.toHaveBeenCalled();
    expect(await dialog.interpret('на 15 июля 2027', previous, signal)).toMatchObject({ status: 'scheduled', date: '2027-07-15', source });
    expect(read).toHaveBeenLastCalledWith('teletskoye', '2027-07-15', signal);
  });

  it('keeps the requested day when the user clarifies the banks and leaves route commands alone', async () => {
    const read = vi.fn().mockResolvedValue({ status: 'unknown', source });
    const dialog = new RoadTripCrossingDialog(read);
    expect(await dialog.interpret('Что с переправой на Лене 2027-01-05?', undefined, signal))
      .toEqual({
        action: 'crossing_status',
        status: 'unknown',
        question: 'crossing',
        date: '2027-01-05',
      });
    expect(await dialog.interpret('Якутск — Нижний Бестях', { date: '2027-01-05' }, signal))
      .toMatchObject({ name: expect.stringMatching(/^Якутск/), status: 'unknown', date: '2027-01-05' });
    expect(await dialog.interpret('На 2027-01-05 работает ли переправа Якутск — Нижний Бестях?', undefined, signal))
      .toMatchObject({ date: '2027-01-05', status: 'unknown', source });
    expect(await dialog.interpret('Работает ли переправа Салехард — Лабытнанги 2027-01-05?', undefined, signal))
      .toEqual({ action: 'crossing_status', status: 'unknown', date: '2027-01-05' });
    expect(await dialog.interpret('Построй маршрут на 2027-01-05 без парома', { date: '2027-01-05' }, signal)).toBeUndefined();
    expect(await dialog.interpret('Добавь «Переправа через Лену»', undefined, signal)).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('does not substitute different banks or vehicle modes or take over route requests', async () => {
    const read = vi.fn();
    const dialog = new RoadTripCrossingDialog(read);
    for (const message of [
      'Проверь паром Иогач — Яйлю на Телецком озере 5 июля 2026 года',
      'Проверь паром Якутск — Нижний Бестях 5 января 2027',
      'Проверь зимник Артыбаш — Кырсай на 05.01.2027',
      'Посмотри ледовую переправу не Хатассы — Нижний Бестях, а Мохсоголлох — Качикатцы 8 декабря 2026',
      'Проверь не Хатассы — Нижний Бестях, а переправу на Алдане 8 декабря 2026',
    ]) {
      await expect(dialog.interpret(message, undefined, signal)).resolves.toMatchObject({ status: 'unknown' });
    }
    for (const message of [
      'Хочу маршрут из Томска до Владивостока через паром Артыбаш — Кырсай на 5 июля 2026',
      'Включи паром Артыбаш — Кырсай в маршрут на 5 июля 2026',
      'Автопутешествие из Томска в Якутск через зимник на 5 января 2027',
      'Из Томска в Якутск через зимник на 5 января 2027',
    ]) {
      await expect(dialog.interpret(message, undefined, signal)).resolves.toBeUndefined();
    }
    expect(await dialog.interpret('Проверь переправу Хатассы — Нижний Бестях на 1 или 2.12.2026', undefined, signal))
      .toMatchObject({ question: 'date' });
    expect(await dialog.interpret('Проверь переправу Хатассы — Нижний Бестях на 2026-12-08 или 9 декабря', undefined, signal))
      .toMatchObject({ question: 'date' });
    expect(read).not.toHaveBeenCalled();
  });

  it('validates the input and verifies ownership of an attached road trip token before accessing sources', async () => {
    const messages = [{ role: 'user' as const, text: 'Работает ли паром на Телецком озере 15.07.2026?' }];
    expect(() => readAiDialogInput({ messages, crossing_context: { date: '2026-02-31' } })).toThrow('INVALID_REQUEST');
    expect(() => readAiDialogInput({ messages, crossing_context: { url: 'https://example.com' } })).toThrow('INVALID_REQUEST');
    const read = vi.fn();
    const dialog = new AiRoadTripDialog(Buffer.alloc(32, 1), undefined, undefined, new RoadTripCrossingDialog(read));
    const initial = await dialog.interpret('owner', { messages: [{ role: 'user', text: 'Автопутешествие из Томска до Барнаула.' }] }, signal);
    expect(() => dialog.interpretCrossing('other', { messages, roadTripToken: initial!.context_token }, signal)).toThrow('NOT_FOUND');
    expect(read).not.toHaveBeenCalled();
  });
});
