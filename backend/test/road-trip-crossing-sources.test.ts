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
const roadNews = 'https://xn--14-6kcik3dbdjfsh.xn--p1ai/index.php/novosti';
const khatassyOpening = {
  title: 'Открыто движение по региональной ледовой переправе через реку Лену',
  url: `${roadNews}/otkryto-dvizhenie-po-regionalnoj-ledovoj-pereprave-cherez-reku-lenu`,
  publication: 'Mon, 07 Dec 2026 21:51:11 +0000',
  description: `<p>В связи с обеспечением безопасного и беспрепятственного проезда приказом ГКУ «Управтодор РС(Я)» с 8 декабря 2026 года разрешен проезд
  автомобилей общей массой до 3 тонн через реку Лену по маршруту Хатассы – Нижний Бестях.</p>`,
};
const khatassyClosure = {
  title: 'Наледь на региональной переправе через реку Лену не позволяет организовать транспортное сообщение Хатассы — Нижний Бестях',
  url: `${roadNews}/naled-na-regionalnoj-pereprave-cherez-reku-lenu`,
  publication: 'Tue, 08 Dec 2026 07:51:11 +0000',
  description: '<p>Все полосы движения залиты водой.</p>',
};

function roadFeed(items: readonly typeof khatassyOpening[], builtAt = 'Tue, 08 Dec 2026 08:15:00 +0000') {
  const entries = items.map(({ title, url, publication, description }) => `
    <item><title>${title}</title><link>${url}</link><description><![CDATA[${description}]]></description>
    <pubDate>${publication}</pubDate></item>`).join('');
  return `<?xml version="1.0" encoding="utf-8"?>
    <rss version="2.0"><channel><title>Новости</title><link>${roadNews}</link>
    <lastBuildDate>${builtAt}</lastBuildDate>${entries}</channel></rss>`;
}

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

function fetchFeed(xml: string) {
  return vi.fn<typeof fetch>().mockImplementation(async (url) => {
    if (url === khatassyOpening.url) {
      return new Response(`<h1 itemprop="headline">${khatassyOpening.title}</h1>
        <time datetime="2026-12-08T00:51:11+00:00" itemprop="datePublished">08 декабря 2026</time>
        <div itemprop="articleBody">${khatassyOpening.description}</div>`, { headers: { 'Content-Type': 'text/html' } });
    }
    return new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });
  });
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
  const feed = roadFeed([khatassyOpening]);
  const fetcher = fetchFeed(feed);
  const read = createCrossingSourceReader(fetcher, () => december);
  expect(await read('lena_khatassy', '2026-12-08', signal)).toMatchObject({
    status: 'reported_open',
    max_vehicle_mass_kg: 3_000,
    source: {
      url: khatassyOpening.url,
      published_on: '2026-12-08',
      checked_at: '2026-12-08T08:30:00.000Z',
    },
  });
  expect(fetcher.mock.calls[0]?.[0]).toBe(`${roadNews}?format=feed&type=rss`);
  expect(await read('lena_khatassy', '2026-12-09', signal)).toMatchObject({ status: 'unknown' });
  expect(await read('lena_federal', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
  const nextLocalDay = createCrossingSourceReader(fetchFeed(feed), () => Date.parse('2026-12-08T16:00:00Z'));
  expect(await nextLocalDay('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
  const otherCrossing = createCrossingSourceReader(fetchFeed(feed.replace('Хатассы – Нижний Бестях', 'Якутск – Нижний Бестях')), () => december);
  expect(await otherCrossing('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
});

it('uses the latest publication for Khatassy even when the RSS items are returned out of chronological order', async () => {
  const olderClosure = { ...khatassyClosure, publication: 'Sun, 06 Dec 2026 00:00:23 +0000' };
  const otherClosure = { ...khatassyClosure, title: khatassyClosure.title.replace('Хатассы', 'Якутск') };
  const opening = createCrossingSourceReader(fetchFeed(roadFeed([olderClosure, otherClosure, khatassyOpening])), () => december);
  expect(await opening('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'reported_open' });
  const closure = createCrossingSourceReader(fetchFeed(roadFeed([khatassyOpening, khatassyClosure])), () => december);
  expect(await closure('lena_khatassy', '2026-12-08', signal)).toMatchObject({
    status: 'reported_closed',
    source: { url: khatassyClosure.url, published_on: '2026-12-08' },
  });
  expect(await closure('lena_khatassy', '2026-12-08', signal)).not.toHaveProperty('max_vehicle_mass_kg');
});

it.each([
  ['publication timestamp conflict', roadFeed([khatassyOpening, { ...khatassyClosure, publication: khatassyOpening.publication }])],
  ['ambiguous update', roadFeed([khatassyOpening, { ...khatassyClosure, title: 'О ситуации на переправе Хатассы — Нижний Бестях' }])],
  ['denial of closure', roadFeed([khatassyOpening, { ...khatassyClosure, title: 'Движение по переправе Хатассы — Нижний Бестях не закрыто' }])],
  ['report about a closure rumor', roadFeed([khatassyOpening, {
    ...khatassyClosure,
    title: 'Сообщения о том, что движение закрыто на переправе Хатассы — Нижний Бестях, опровергнуты',
  }])],
  ['different crossing closed in a combined report', roadFeed([khatassyOpening, {
    ...khatassyClosure,
    title: 'На участке Якутск — Нижний Бестях движение закрыто, переправа Хатассы — Нижний Бестях работает',
  }])],
  ['alternate landing name in a later report', roadFeed([khatassyOpening, { ...khatassyClosure, title: khatassyClosure.title.replace('Нижний Бестях', 'Павловск') }])],
  ['reversed landing names in a later report', roadFeed([khatassyOpening, {
    ...khatassyClosure,
    title: 'Движение закрыто на переправе Нижний Бестях — Хатассы',
  }])],
  ['colloquial crossing name in a later report', roadFeed([khatassyOpening, {
    ...khatassyClosure,
    title: 'Временно закрыта Хатассовская ледовая переправа',
  }])],
  ['noncanonical source', roadFeed([khatassyOpening, { ...khatassyClosure, url: `${khatassyClosure.url}?redirect=foreign` }])],
  ['stale feed', roadFeed([khatassyOpening], 'Mon, 07 Dec 2026 08:15:00 +0000')],
  ['old feed from the same day', roadFeed([khatassyOpening], 'Tue, 08 Dec 2026 07:15:00 +0000')],
  ['future build', roadFeed([khatassyOpening], 'Tue, 08 Dec 2026 09:00:00 +0000')],
  ['future relevant item', roadFeed([khatassyOpening, { ...khatassyClosure, publication: 'Tue, 08 Dec 2026 09:00:00 +0000' }])],
  ['truncated XML', roadFeed([khatassyOpening]).replace('</rss>', '')],
  ['missing publication date', roadFeed([khatassyOpening, { ...khatassyClosure, publication: '' }])],
])('returns unknown for %s without falling back to an opening notice', async (_, feed) => {
  const read = createCrossingSourceReader(fetchFeed(feed), () => december);
  expect(await read('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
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
  const fetcher = fetchFeed(roadFeed([khatassyOpening]));
  const read = createCrossingSourceReader(fetcher, () => now);
  expect(await read('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'reported_open' });
  now += 5 * 60_000;
  fetcher.mockRejectedValueOnce(new Error('Source unavailable'));
  expect(await read('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('does not let a slow opening lookup replace a newer closure during concurrent refreshes', async () => {
  let startArticleRequest!: () => void;
  const articleStarted = new Promise<void>((resolve) => {
    startArticleRequest = resolve;
  });
  let releaseArticleResponse!: (response: Response) => void;
  const articleResponse = new Promise<Response>((resolve) => {
    releaseArticleResponse = resolve;
  });
  const opening = fetchFeed(roadFeed([khatassyOpening]));
  const closing = fetchFeed(roadFeed([khatassyClosure, khatassyOpening]));
  const fetcher = vi.fn<typeof fetch>()
    .mockImplementationOnce(opening)
    .mockImplementationOnce(async () => {
      startArticleRequest();
      return articleResponse;
    })
    .mockImplementationOnce(closing);
  const read = createCrossingSourceReader(fetcher, () => december);
  const pendingOpening = read('lena_khatassy', '2026-12-08', signal);
  await articleStarted;
  expect(await read('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'reported_closed' });
  releaseArticleResponse(await opening(khatassyOpening.url));
  expect(await pendingOpening).toMatchObject({ status: 'reported_closed' });
  expect(await read('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'reported_closed' });
});

it('keeps the status unknown when the operator adds a closure to the opening notice', async () => {
  const updated = `${khatassyOpening.description}<p>Обновление 16:00: в связи с оттепелью движение по этой переправе временно закрыто.</p>`;
  const read = createCrossingSourceReader(fetchFeed(roadFeed([{ ...khatassyOpening, description: updated }])), () => december);
  expect(await read('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
  const singleParagraph = khatassyOpening.description.replace('<p>', '<p>Обновление 16:00: проезд закрыт. Напомним, ');
  const readSingleParagraph = createCrossingSourceReader(fetchFeed(roadFeed([{ ...khatassyOpening, description: singleParagraph }])), () => december);
  expect(await readSingleParagraph('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
  const fetcher = fetchFeed(roadFeed([khatassyOpening]));
  fetcher.mockImplementationOnce(fetchFeed(roadFeed([khatassyOpening])))
    .mockResolvedValueOnce(new Response(`<h1 itemprop="headline">${khatassyOpening.title}</h1>
      <time datetime="2026-12-08T00:51:11+00:00" itemprop="datePublished">08 декабря 2026</time>
      <div itemprop="articleBody">${updated}</div>`, { headers: { 'Content-Type': 'text/html' } }));
  const readEditedArticle = createCrossingSourceReader(fetcher, () => december);
  expect(await readEditedArticle('lena_khatassy', '2026-12-08', signal)).toMatchObject({ status: 'unknown' });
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
