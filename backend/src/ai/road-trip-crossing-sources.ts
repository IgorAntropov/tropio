export type CrossingSourceKey = 'lena_federal' | 'lena_khatassy' | 'teletskoye';

export type CrossingObservation = {
  status: 'unknown' | 'planned' | 'scheduled' | 'reported_open' | 'reported_closed';
  source: { name: string; url: string; published_on?: string; checked_at?: string };
  planned_opening?: string;
  max_vehicle_mass_kg?: number;
  departures?: readonly { from: string; to: string; time: string }[];
};

const sources = {
  lena_federal: {
    name: 'ФКУ Упрдор «Вилюй»',
    url: 'https://vl.rosavtodor.gov.ru/department/press-center/novosti/726384',
    timeZone: 'Asia/Yakutsk',
  },
  lena_khatassy: {
    name: 'ГКУ «Управтодор РС(Я)»',
    url: 'https://xn--14-6kcik3dbdjfsh.xn--p1ai/index.php/novosti/otkryto-dvizhenie-po-regionalnoj-ledovoj-pereprave-cherez-reku-lenu',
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

function regionalNotice(html: string, date: string, today: string, checkedAt: number, observation: CrossingObservation) {
  const heading = /<h1\b[^>]*\bitemprop=["']headline["'][^>]*>([\s\S]*?)<\/h1>/u.exec(html)?.[1];
  const publication = /<time\b[^>]*\bdatetime=["']([^"']+)["'][^>]*\bitemprop=["']datePublished["'][^>]*>([\s\S]*?)<\/time>/u.exec(html);
  const timestamp = Date.parse(publication?.[1] ?? '');
  if (htmlText(heading ?? '') !== 'Открыто движение по региональной ледовой переправе через реку Лену'
    || !Number.isFinite(timestamp) || timestamp > checkedAt) {
    return observation;
  }
  const published = crossingLocalDate(timestamp, sources.lena_khatassy.timeZone);
  const source = { ...observation.source, published_on: published };
  const body = articleBody(html);
  const firstParagraph = /^\s*<p\b[^<>]*>([\s\S]*?)<\/p>/u.exec(body ?? '');
  const paragraph = firstParagraph?.[1];
  if (/(?:закры|приостан|запрещ|отмен|обновлен)/iu.test(htmlText(body ?? ''))) {
    return { ...observation, source };
  }
  const [, day, month, year, mass] = /(?:^| )с (\d{1,2}) ([а-я]+) (\d{4}) года разреш[её]н проезд автомобилей общей массой до (\d{1,2}) тонн через реку Лену по маршруту Хатассы - Нижний Бестях\.$/u.exec(htmlText(paragraph ?? '')) ?? [];
  const effective = day && month && year ? russianDate(day, month, year) : undefined;
  const maxMass = Number(mass);
  return date === today && effective === date && published === effective && maxMass > 0
    ? { status: 'reported_open' as const, source, max_vehicle_mass_kg: maxMass * 1_000 }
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

async function fetchCrossingPage(url: string, fetcher: typeof fetch, signal: AbortSignal) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(pageTimeoutMs)]);
  const response = await fetcher(url, {
    signal: timeout,
    redirect: 'error',
    credentials: 'omit',
    headers: {
      'Accept': 'text/html',
      'User-Agent': 'Trulala-Crossings/1.0 (+https://tru-la-la.ru)',
    },
  });
  if (!response.ok || response.redirected || (response.url && response.url !== url)
    || !/^text\/html(?:;|$)/iu.test(response.headers.get('content-type') ?? '')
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
      timeout.throwIfAborted();
      const { done, value } = await reader.read();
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
  return async (key: CrossingSourceKey, date: string, signal: AbortSignal): Promise<CrossingObservation> => {
    signal.throwIfAborted();
    const { name, url, timeZone } = sources[key];
    const source = { name, url };
    const unknown: CrossingObservation = { status: 'unknown', source };
    if (!isCalendarDate(date)) {
      return unknown;
    }
    let page = pages.get(key);
    if (!page || clock() - page.checkedAt >= cacheDurationMs || clock() < page.checkedAt) {
      const html = await fetchCrossingPage(url, fetcher, signal).catch(() => undefined);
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
      case 'lena_khatassy': return regionalNotice(page.html, date, today, page.checkedAt, observation);
      case 'teletskoye': return publishedFerrySchedule(page.html, date, today, observation);
    }
  };
}
