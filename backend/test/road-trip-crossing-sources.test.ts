import {
  expect,
  it,
  vi,
} from 'vitest';
import { createCrossingSourceReader } from '../src/ai/road-trip-crossing-sources.js';

const signal = new AbortController().signal;
const december = Date.parse('2026-12-08T08:30:00Z');
const federalForecast = `
  <table><tbody><tr><td>Ориентировочные сроки открытия</td></tr>
  <tr><td>до 4 тонн</td><td>до 10 тонн</td><td>до 20 тонн</td><td>до 30 тонн</td><td>до 40 тонн</td></tr>
  <tr><td>5</td><td>км 6 – км 18<br>а/д Р-504 «Колыма»<br>«Якутск – Нижний Бестях»<br>р. Лена</td>
  <td>-</td><td>05.01.2027</td><td>15.01.2027</td><td>20.01.2027</td><td>05.02.2027</td></tr>
  <tr><td>6</td><td>км 365 а/д Р-504 «Колыма» «Хандыга — Мегино-Алдан» р. Алдан</td>
  <td>27.11.2026</td><td>30.11.2026</td><td>25.12.2026</td><td>15.01.2027</td><td>20.01.2027</td></tr></tbody></table>
  <p class="postText">— Размещено 30 ноября 2026, 10:54 (МСК)</p>`;
const khatassyNews = `
  <main><h1 itemprop="headline">Открыто движение по региональной ледовой переправе через реку Лену</h1>
  <time datetime="2026-12-08T00:51:11+00:00" itemprop="datePublished">08 декабря 2026</time>
  <div itemprop="articleBody"><p>Приказом ГКУ «Управтодор РС(Я)» с 8 декабря 2026 года разрешен проезд
  автомобилей общей массой до 3 тонн через реку Лену по маршруту Хатассы – Нижний Бестях.</p></div></main>`;

function ferrySchedule(year = 2026, mobileDays = '1, 2, 8, 10, 30') {
  return `<title>Речпорт Телецкий | Паром</title>
  <h2 class='tn-atom'field='tn_text_1717525074257'>Расписание рейсов ${year} паром «Восток»</h2>
  <h2 class='tn-atom'field='tn_text_1717525074257'>Расписание рейсов ${year}</h2>
  <div class="tn-atom" field="tn_text_1717525073932">1, 2, 8, 10, 30</div>
  <div class="tn-atom" field="tn_text_1717525073967">Май</div>
  <div class="tn-atom" field="tn_text_1772348604931000013">${mobileDays}</div>
  <div class="tn-atom" field="tn_text_1772348604931000040">Май</div>
  <p>Артыбаш — Кырсай</p>`;
}

function fetchPage(html: string) {
  return vi.fn<typeof fetch>().mockImplementation(async () => new Response(html, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } }));
}

it('treats the exact federal route row as a forecast and never inherits an unrelated weight limit', async () => {
  const fetcher = fetchPage(federalForecast);
  const read = createCrossingSourceReader(fetcher, () => december);
  expect(await read('lena_federal', '2027-01-05', signal)).toEqual({
    status: 'planned',
    planned_opening: '2027-01-05',
    source: {
      name: 'ФКУ Упрдор «Вилюй»',
      url: 'https://vl.rosavtodor.gov.ru/department/press-center/novosti/726384',
      published_on: '2026-11-30',
      checked_at: '2026-12-08T08:30:00.000Z',
    },
  });
  expect(await read('lena_federal', '2027-01-06', signal)).not.toHaveProperty('max_vehicle_mass_kg');
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error' });
  const afterForecast = createCrossingSourceReader(fetchPage(federalForecast), () => Date.parse('2027-01-06T00:00:00Z'));
  expect(await afterForecast('lena_federal', '2027-01-06', signal)).toMatchObject({ status: 'unknown' });
});

it('requires a current local day and exact route for the regional notice', async () => {
  const fetcher = fetchPage(khatassyNews);
  const read = createCrossingSourceReader(fetcher, () => december);
  expect(await read('lena_khatassy', '2026-12-08', signal)).toMatchObject({
    status: 'reported_open',
    max_vehicle_mass_kg: 3_000,
    source: { published_on: '2026-12-08', checked_at: '2026-12-08T08:30:00.000Z' },
  });
  expect(await read('lena_khatassy', '2026-12-09', signal)).toMatchObject({ status: 'unknown' });
  expect(await read('lena_federal', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
  const nextLocalDay = createCrossingSourceReader(fetchPage(khatassyNews), () => Date.parse('2026-12-08T16:00:00Z'));
  expect(await nextLocalDay('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
  const otherCrossing = createCrossingSourceReader(fetchPage(khatassyNews.replace('Хатассы – Нижний Бестях', 'Хатассы – Павловск')), () => december);
  expect(await otherCrossing('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
});

it('reads ferry dates only when both layouts agree and the year and month match', async () => {
  const read = createCrossingSourceReader(fetchPage(ferrySchedule()), () => Date.parse('2026-04-28T00:00:00Z'));
  expect(await read('teletskoye', '2026-05-08', signal)).toMatchObject({ status: 'scheduled' });
  expect(await read('teletskoye', '2026-05-09', signal)).toMatchObject({ status: 'unknown' });
  expect(await read('teletskoye', '2027-05-08', signal)).toMatchObject({ status: 'unknown' });
  expect(await read('teletskoye', '2026-06-08', signal)).toMatchObject({ status: 'unknown' });
  const disagreeing = createCrossingSourceReader(fetchPage(ferrySchedule(2026, '8, 10')), () => Date.parse('2026-04-28T00:00:00Z'));
  expect(await disagreeing('teletskoye', '2026-05-08', signal)).toMatchObject({ status: 'unknown' });
});

it('rejects invalid dates, excessive pages and redirects while respecting caller cancellation', async () => {
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => new Response('a'.repeat(1_500_000), {
    headers: { 'Content-Type': 'text/html' },
  }));
  const read = createCrossingSourceReader(fetcher, () => december);
  expect(await read('lena_federal', '2027-02-29', signal)).toMatchObject({ status: 'unknown' });
  expect(fetcher).not.toHaveBeenCalled();
  expect(await read('lena_federal', '2027-01-05', signal)).toMatchObject({ status: 'unknown' });
  fetcher.mockImplementation(async () => Response.redirect('https://example.net'));
  expect(await read('lena_federal', '2027-01-05', signal)).toMatchObject({ status: 'unknown' });
  const controller = new AbortController();
  controller.abort();
  await expect(read('lena_federal', '2027-01-05', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
});

it('does not reuse an expired opening notice when rechecking its source fails', async () => {
  let now = december;
  const fetcher = fetchPage(khatassyNews);
  const read = createCrossingSourceReader(fetcher, () => now);
  expect(await read('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'reported_open' });
  now += 5 * 60_000;
  fetcher.mockRejectedValueOnce(new Error('Source unavailable'));
  expect(await read('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('keeps the status unknown when the operator adds a closure to the opening notice', async () => {
  const updated = khatassyNews.replace('</div></main>',
    '<div><p>Обновление 16:00: в связи с оттепелью движение по этой переправе временно закрыто.</p></div></div></main>');
  const read = createCrossingSourceReader(fetchPage(updated), () => december);
  expect(await read('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
  const singleParagraph = khatassyNews.replace('<p>Приказом', '<p>Обновление 16:00: проезд закрыт. Напомним, приказом');
  const readSingleParagraph = createCrossingSourceReader(fetchPage(singleParagraph), () => december);
  expect(await readSingleParagraph('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
});

it('degrades an elapsed provider deadline to unknown and propagates an in-flight caller abort', async () => {
  const deadline = new AbortController();
  using timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal);
  const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
  }));
  const read = createCrossingSourceReader(fetcher, () => december);
  const slow = read('lena_federal', '2027-01-05', signal);
  deadline.abort(new DOMException('Crossing provider deadline', 'TimeoutError'));
  expect(await slow).toMatchObject({ status: 'unknown' });
  expect(timeout).toHaveBeenCalledWith(5_000);
  const controller = new AbortController();
  const stopped = read('lena_federal', '2027-01-05', controller.signal);
  controller.abort();
  await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
});
