import { SaxesParser } from 'saxes';

export type CrossingSourceKey = 'lena_federal' | 'lena_khatassy' | 'teletskoye';

export type CrossingObservation = {
  status: 'unknown' | 'planned' | 'scheduled' | 'reported_open' | 'reported_closed';
  source: { name: string; url: string; published_on?: string; checked_at?: string };
  planned_opening?: string;
  max_vehicle_mass_kg?: number;
  departures?: readonly { from: string; to: string; time: string }[];
};

const regionalNewsUrl = 'https://xn--14-6kcik3dbdjfsh.xn--p1ai/index.php/novosti';
const regionalFeedUrl = `${regionalNewsUrl}?format=feed&type=rss`;
const regionalOpeningTitle = 'Открыто движение по региональной ледовой переправе через реку Лену';
const regionalRoute = /(?:^|[^а-яё])хатассы\s*-\s*нижний бестях(?=$|[^а-яё])/iu;
const federalRoute = /якутск\s*-\s*нижний бестях/iu;
const regionalClosureNotices = [
  /^(?:временная )?приостановка движения транспортных средств по региональному автозимнику хатассы\s*-\s*нижний бестях продлена(?=[ .]|$)/iu,
  /^(?:нарастающая )?наледь на региональной переправе через реку лену не позволяет организовать транспортное сообщение хатассы\s*-\s*нижний бестях[.]?$/iu,
  /^(?:минтранс якутии: новый приток наледных вод, )?переправа хатассы\s*-\s*нижний бестях (?:временно )?закрыта(?=[ .]|$)/iu,
  /^(?:движение|проезд) по (?:региональной )?(?:ледовой )?переправе хатассы\s*-\s*нижний бестях (?:временно |полностью )?(?:закрыто?|приостановлено?|запрещ[её]но?)(?=[ .]|$)/iu,
  /^(?:временно )?закрыто движение по (?:региональной )?(?:ледовой )?переправе хатассы\s*-\s*нижний бестях(?=[ .]|$)/iu,
];
const regionalOpeningConflict = /закры|приостан|запрещ|отмен|обновл[её]н|не позволяет организовать транспортное сообщение/iu;
const itemFields = new Set(['title', 'link', 'description', 'pubDate']);

const sources = {
  lena_federal: {
    name: 'ФКУ Упрдор «Вилюй»',
    url: 'https://vl.rosavtodor.gov.ru/department/press-center/novosti/726384',
    timeZone: 'Asia/Yakutsk',
  },
  lena_khatassy: {
    name: 'ГКУ «Управтодор РС(Я)»',
    url: regionalNewsUrl,
    timeZone: 'Asia/Yakutsk',
  },
  teletskoye: {
    name: 'Речпорт Телецкий',
    url: 'https://rechport-teletskoe.ru/barge',
    timeZone: 'Asia/Barnaul',
  },
} as const satisfies Record<CrossingSourceKey, { name: string; url: string; timeZone: string }>;

const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const maximumPageBytes = 1_250_000;
const pageTimeoutMs = 5_000;
const cacheDurationMs = 5 * 60_000;
const regionalFeedMaxAgeMs = 60 * 60_000;

const ferryMonthFields = new Map([
  ['05', { label: 'Май', desktop: ['1717525073932', '1717525073967'], mobile: ['1772348604931000013', '1772348604931000040'] }],
  ['06', { label: 'Июнь', desktop: ['1717525074007', '1717525074061'], mobile: ['1772348604931000054', '1772348604932000081'] }],
  ['07', { label: 'Июль', desktop: ['1717525074098', '1717525074131'], mobile: ['1772348604933000134', '1772348604933000162'] }],
  ['08', { label: 'Август', desktop: ['1717525074172', '1717525074222'], mobile: ['1772348604932000095', '1772348604932000122'] }],
]);

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    return false;
  }
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function crossingLocalDate(date: number, timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function htmlText(fragment: string) {
  return fragment
    .replace(/<[^<>]*>/gu, ' ')
    .replace(/&(?:nbsp|#160);/gu, ' ')
    .replace(/&(?:[mn]dash|#821[12]);|[–—−]/gu, '-')
    .replace(/&laquo;/gu, '«')
    .replace(/&raquo;/gu, '»')
    .replace(/\s+/gu, ' ')
    .trim();
}

function russianDate(day: string, month: string, year: string) {
  const monthNumber = months.indexOf(month) + 1;
  const value = `${year}-${String(monthNumber).padStart(2, '0')}-${day.padStart(2, '0')}`;
  return isCalendarDate(value) ? value : undefined;
}

function dateCell(value: string) {
  const [, day, month, year] = /^(\d{2})\.(\d{2})\.(\d{4})$/u.exec(value) ?? [];
  const date = `${year}-${month}-${day}`;
  return isCalendarDate(date) ? date : undefined;
}

function federalForecast(html: string, date: string, today: string, observation: CrossingObservation) {
  const articleDate = /<p\b[^>]*\bclass=["']postText["'][^>]*>([\s\S]*?)<\/p>/u.exec(html)?.[1];
  const [, day, month, year] = /^- Размещено (\d{1,2}) ([а-я]+) (\d{4}),/u.exec(htmlText(articleDate ?? '')) ?? [];
  const published = day && month && year ? russianDate(day, month, year) : undefined;
  if (!published || published > today) {
    return observation;
  }
  const source = { ...observation.source, published_on: published };
  const tables = [...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gu)];
  const tablesWithForecast = tables.filter(table => htmlText(table[1] ?? '').includes('Ориентировочные сроки открытия'));
  if (tablesWithForecast.length !== 1) {
    return { ...observation, source };
  }
  const rows = [...(tablesWithForecast[0]?.[1] ?? '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gu)]
    .map(row => [...(row[1] ?? '').matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gu)].map(cell => htmlText(cell[1] ?? '')))
    .filter(cells => cells[1] === 'км 6 - км 18 а/д Р-504 «Колыма» «Якутск - Нижний Бестях» р. Лена');
  if (rows.length !== 1 || rows[0]?.length !== 7) {
    return { ...observation, source };
  }
  const cells = rows[0].slice(2);
  const dates = cells.filter(cell => cell !== '-').map(dateCell);
  const planned = dates[0];
  const last = dates.at(-1);
  if (!planned || !last || dates.some((value, index) => !value || value < (dates[index - 1] ?? published))) {
    return { ...observation, source };
  }
  return today <= planned && date >= published && date <= last
    ? { status: 'planned' as const, source, planned_opening: planned }
    : { ...observation, source };
}

function articleBody(html: string) {
  const start = /<div\b[^<>]*\bitemprop=["']articleBody["'][^<>]*>/u.exec(html);
  if (!start) {
    return;
  }
  const body = html.slice(start.index + start[0].length);
  let depth = 1;
  for (const tag of body.matchAll(/<\/?div\b[^<>]*>/giu)) {
    depth += tag[0].startsWith('</') ? -1 : 1;
    if (depth === 0) {
      return body.slice(0, tag.index);
    }
  }
}

function regionalArticleConfirmsOpening(html: string, date: string, checkedAt: number, mass: number) {
  const heading = /<h1\b[^>]*\bitemprop=["']headline["'][^>]*>([\s\S]*?)<\/h1>/u.exec(html)?.[1];
  const publication = /<time\b[^>]*\bdatetime=["']([^"']+)["'][^>]*\bitemprop=["']datePublished["'][^>]*>/u.exec(html);
  const timestamp = Date.parse(publication?.[1] ?? '');
  const body = articleBody(html) ?? '';
  return htmlText(heading ?? '') === regionalOpeningTitle && Number.isFinite(timestamp) && timestamp <= checkedAt
    && crossingLocalDate(timestamp, sources.lena_khatassy.timeZone) === date
    && regionalOpeningMass(body, date) === mass;
}

function regionalOpeningMass(fragment: string, date: string) {
  const firstParagraph = /^\s*<p\b[^<>]*>([\s\S]*?)<\/p>/u.exec(fragment)?.[1];
  if (regionalOpeningConflict.test(htmlText(fragment))) {
    return;
  }
  const [, day, month, year, mass] = /(?:^| )с (\d{1,2}) ([а-я]+) (\d{4}) года разреш[её]н проезд автомобилей общей массой до (\d{1,2}) тонн через реку Лену по маршруту Хатассы - Нижний Бестях\.$/u.exec(htmlText(firstParagraph ?? '')) ?? [];
  const effective = day && month && year ? russianDate(day, month, year) : undefined;
  return effective === date && Number(mass) > 0 ? Number(mass) * 1_000 : undefined;
}

function regionalFeed(xml: string) {
  const parser = new SaxesParser();
  const metadata = new Map<string, string>();
  const items: Map<string, string>[] = [];
  const path: string[] = [];
  let hasChannel = false;
  let item: Map<string, string> | undefined;
  let field: { name: string; values: Map<string, string> } | undefined;
  parser.on('doctype', () => {
    throw new Error('Regional RSS cannot declare a document type');
  });
  parser.on('opentag', ({ name, attributes }) => {
    path.push(name);
    if (field || (path.length === 1 && (name !== 'rss' || attributes.version !== '2.0'))) {
      throw new Error('Unexpected structure in regional RSS');
    }
    if (path.length === 2 && name === 'channel') {
      if (hasChannel) {
        throw new Error('Duplicate regional RSS channel');
      }
      hasChannel = true;
    }
    if (path[1] !== 'channel') {
      return;
    }
    if (path.length === 3 && name === 'item') {
      item = new Map();
    }
    if ((path.length === 3 && name === 'lastBuildDate') || (path.length === 4 && item && itemFields.has(name))) {
      const values = item ?? metadata;
      if (values.has(name)) {
        throw new Error('Duplicate field in regional RSS');
      }
      values.set(name, '');
      field = { name, values };
    }
  });
  const append = (value: string) => {
    if (field) {
      field.values.set(field.name, (field.values.get(field.name) ?? '') + value);
    }
  };
  parser.on('text', append);
  parser.on('cdata', append);
  parser.on('closetag', () => {
    if (field) {
      field = undefined;
    }
    if (path.length === 3 && path[2] === 'item' && item) {
      if ([...itemFields].some(name => !item?.get(name)?.trim())) {
        throw new Error('Incomplete item in regional RSS');
      }
      items.push(item);
      item = undefined;
    }
    path.pop();
  });
  parser.write(xml).close();
  return { builtAt: rssTimestamp(metadata.get('lastBuildDate')), items };
}

function rssTimestamp(raw: string | undefined) {
  const value = raw?.trim().replace(/ \+0000$/u, ' GMT');
  const time = Date.parse(value ?? '');
  return Number.isFinite(time) && new Date(time).toUTCString() === value ? time : undefined;
}

function latestRegionalItem(items: Map<string, string>[], builtAt: number) {
  const candidates = items.flatMap((item) => {
    const title = htmlText(item.get('title') ?? '');
    const description = item.get('description') ?? '';
    const content = `${title} ${htmlText(description)}`;
    const exact = regionalRoute.test(content);
    const possible = (/хатасс/iu.test(content) && /переправ|зимник/iu.test(content))
      || (!federalRoute.test(content) && /ледов[а-яё]+ переправ[а-яё]+ через реку лену/iu.test(title));
    if (!exact && !possible) {
      return [];
    }
    const time = rssTimestamp(item.get('pubDate'));
    if (time === undefined || time > builtAt) {
      throw new Error('Unexpected publication timestamp in regional RSS');
    }
    return [{
      exact,
      title,
      description,
      content,
      url: item.get('link')?.trim() ?? '',
      time,
    }];
  }).sort((left, right) => right.time - left.time);
  const [latest, previous] = candidates;
  return latest?.time !== previous?.time ? latest : undefined;
}

function isRegionalArticleUrl(value: string) {
  return value.startsWith(`${regionalNewsUrl}/`) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(value.slice(regionalNewsUrl.length + 1));
}

async function readRegionalNotice(date: string, fetcher: typeof fetch, clock: () => number, signal: AbortSignal) {
  const { name, url, timeZone } = sources.lena_khatassy;
  const xml = await fetchCrossingPage(regionalFeedUrl, 'application/rss+xml', fetcher, signal);
  const checkedAt = clock();
  const observation: CrossingObservation = { status: 'unknown', source: { name, url, checked_at: new Date(checkedAt).toISOString() } };
  if (!xml || crossingLocalDate(checkedAt, timeZone) !== date) {
    return observation;
  }
  const { builtAt, items } = regionalFeed(xml);
  if (builtAt === undefined || builtAt > checkedAt || checkedAt - builtAt >= regionalFeedMaxAgeMs
    || crossingLocalDate(builtAt, timeZone) !== date) {
    return observation;
  }
  const latest = latestRegionalItem(items, builtAt);
  if (!latest || !latest.exact || !isRegionalArticleUrl(latest.url) || crossingLocalDate(latest.time, timeZone) !== date) {
    return observation;
  }
  const source = { ...observation.source, url: latest.url, published_on: date };
  const summary = htmlText(latest.description);
  if (latest.title !== regionalOpeningTitle
    && regionalClosureNotices.some(pattern => pattern.test(latest.title) || pattern.test(summary))
    && !/открыто движение|разреш[её]н проезд|опроверг|недостовер|(?:^| )не (?:закрыт|приостанов|запрещ)/iu.test(latest.content)) {
    return { status: 'reported_closed' as const, source };
  }
  const mass = latest.title === regionalOpeningTitle ? regionalOpeningMass(latest.description, date) : undefined;
  if (mass === undefined) {
    return { ...observation, source };
  }
  const article = await fetchCrossingPage(latest.url, 'text/html', fetcher, signal);
  return article && regionalArticleConfirmsOpening(article, date, checkedAt, mass)
    ? { status: 'reported_open' as const, source, max_vehicle_mass_kg: mass }
    : { ...observation, source };
}

function tildaFieldValues(html: string, field: string) {
  const atoms = new RegExp(String.raw`<(div|h2)\b[^>]*\bfield=["']tn_text_${field}["'][^>]*>([\s\S]*?)<\/\1>`, 'gu');
  return [...html.matchAll(atoms)].map(match => htmlText(match[2] ?? ''));
}

function ferryDays(raw: string, onDay: number) {
  if (raw === 'ежедневно') {
    return true;
  }
  const tokens = raw.split(',').map(token => token.trim());
  if (tokens.some(token => !/^(?:[1-9]|[12]\d|3[01])$|^с (?:[1-9]|[12]\d|3[01]) ежедневно$/u.test(token))) {
    return false;
  }
  return tokens.some(token => /^\d+$/u.test(token) ? onDay === Number(token) : onDay >= Number(token.split(' ')[1]));
}

function publishedFerrySchedule(html: string, date: string, today: string, observation: CrossingObservation) {
  const fields = ferryMonthFields.get(date.slice(5, 7));
  if (!fields || date < today || !html.includes('Артыбаш') || !html.includes('Кырсай')) {
    return observation;
  }
  const years = tildaFieldValues(html, '1717525074257');
  const [desktopDate, desktopLabel] = fields.desktop.map(field => tildaFieldValues(html, field));
  const [mobileDate, mobileLabel] = fields.mobile.map(field => tildaFieldValues(html, field));
  const dateText = desktopDate?.[0];
  return years.length === 2
    && years.every(heading => /^Расписание рейсов (\d{4})(?: паром «Восток»)?$/u.exec(heading)?.[1] === date.slice(0, 4))
    && desktopLabel?.length === 1 && desktopLabel[0] === fields.label
    && mobileLabel?.length === 1 && mobileLabel[0] === fields.label
    && desktopDate?.length === 1 && mobileDate?.length === 1 && dateText === mobileDate[0]
    && dateText && ferryDays(dateText, Number(date.slice(8)))
    ? { ...observation, status: 'scheduled' as const }
    : observation;
}

async function fetchCrossingPage(url: string, mediaType: string, fetcher: typeof fetch, signal: AbortSignal) {
  const response = await fetcher(url, {
    signal,
    redirect: 'error',
    credentials: 'omit',
    headers: {
      'Accept': mediaType,
      'User-Agent': 'Trulala-Crossings/1.0 (+https://tru-la-la.ru)',
    },
  });
  if (!response.ok || response.redirected || (response.url && response.url !== url)
    || response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== mediaType
    || Number(response.headers.get('content-length')) > maximumPageBytes || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let html = '';
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) {
        return html + decoder.decode();
      }
      bytes += value.byteLength;
      if (bytes > maximumPageBytes) {
        return undefined;
      }
      html += decoder.decode(value, { stream: true });
    }
  }
  finally {
    await reader.cancel().catch(() => undefined);
  }
}

export function createCrossingSourceReader(fetcher: typeof fetch = fetch, clock: () => number = Date.now) {
  const pages = new Map<CrossingSourceKey, { html: string; checkedAt: number }>();
  let regionalGeneration = 0;
  let regional: { date: string; observation: CrossingObservation; checkedAt: number; generation: number } | undefined;
  return async (key: CrossingSourceKey, date: string, signal: AbortSignal): Promise<CrossingObservation> => {
    signal.throwIfAborted();
    const { name, url, timeZone } = sources[key];
    const source = { name, url };
    const unknown: CrossingObservation = { status: 'unknown', source };
    if (!isCalendarDate(date)) {
      return unknown;
    }
    if (key === 'lena_khatassy') {
      const now = clock();
      if (crossingLocalDate(now, timeZone) !== date) {
        return unknown;
      }
      if (regional?.date === date && regional.generation === regionalGeneration
        && now >= regional.checkedAt && now - regional.checkedAt < cacheDurationMs) {
        return regional.observation;
      }
      const generation = ++regionalGeneration;
      const providerSignal = AbortSignal.any([signal, AbortSignal.timeout(pageTimeoutMs)]);
      const observation = await readRegionalNotice(date, fetcher, clock, providerSignal).catch(() => undefined);
      signal.throwIfAborted();
      if (crossingLocalDate(clock(), timeZone) !== date) {
        return unknown;
      }
      if (generation !== regionalGeneration) {
        return regional?.date === date && regional.generation === regionalGeneration ? regional.observation : unknown;
      }
      if (!observation || providerSignal.aborted) {
        return unknown;
      }
      regional = {
        date,
        observation,
        checkedAt: now,
        generation,
      };
      return observation;
    }
    let page = pages.get(key);
    if (!page || clock() - page.checkedAt >= cacheDurationMs || clock() < page.checkedAt) {
      const providerSignal = AbortSignal.any([signal, AbortSignal.timeout(pageTimeoutMs)]);
      const html = await fetchCrossingPage(url, 'text/html', fetcher, providerSignal).catch(() => undefined);
      signal.throwIfAborted();
      if (!html) {
        return unknown;
      }
      page = { html, checkedAt: clock() };
      pages.set(key, page);
    }
    const observation: CrossingObservation = {
      status: 'unknown',
      source: { ...source, checked_at: new Date(page.checkedAt).toISOString() },
    };
    const today = crossingLocalDate(clock(), timeZone);
    switch (key) {
      case 'lena_federal': return federalForecast(page.html, date, today, observation);
      case 'teletskoye': return publishedFerrySchedule(page.html, date, today, observation);
    }
  };
}
