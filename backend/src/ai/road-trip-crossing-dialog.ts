import type {
  createCrossingSourceReader,
  CrossingObservation,
  CrossingSourceKey,
} from './road-trip-crossing-sources.js';

export type CrossingDialogContext = { crossing_id?: string; date?: string };

type Crossing = { id: string; key: CrossingSourceKey; name: string; kind: 'ice_road' | 'ferry' };

const crossings = {
  lena_federal: {
    id: '6031a394-34ee-47b6-b447-3151956c7843',
    key: 'lena_federal',
    name: 'Якутск — Нижний Бестях, ледовая переправа Р-504',
    kind: 'ice_road',
  },
  lena_khatassy: {
    id: 'b17ace31-0909-44f2-8235-20ba9454dea9',
    key: 'lena_khatassy',
    name: 'Хатассы — Нижний Бестях, ледовая переправа',
    kind: 'ice_road',
  },
  teletskoye: {
    id: '4c7dfcc3-759d-4559-8501-061de903e4ac',
    key: 'teletskoye',
    name: 'Артыбаш — Кырсай, автомобильный паром',
    kind: 'ferry',
  },
} as const satisfies Record<CrossingSourceKey, Crossing>;
const crossingById = new Map<string, Crossing>(Object.values(crossings).map(crossing => [crossing.id, crossing]));
const monthNames = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const datePattern = /(?<![\p{L}\d.-])(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\.(\d{1,2})\.(\d{4})|(\d{1,2})\s+(\p{L}+)\s+(\d{4})(?:\s+года)?)(?![\p{L}\d-]|\.\d)/gu;
const incompleteDate = /^(?:на\s+)?(?:сегодня|завтра|послезавтра|\d{1,2}(?:\.\d{1,2}|\s+\p{L}+))[.!?]?$/u;
const namedMonth = String.raw`(?:${monthNames.join('|')})`;
const dateRange = new RegExp(String.raw`(?<![\p{L}\d.-])\d{1,2}(?:\.\d{1,2}|\s+${namedMonth})?\s*(?:[—–-]|\s(?:по|до|и|или)\s)\s*\d{1,2}(?:\.\d{1,2}\.\d{4}|\s+${namedMonth}(?!\p{L})(?:\s+\d{4}(?:\s+года)?)?)`, 'u');
const dateFragment = new RegExp(String.raw`(?<![\p{L}\d.-])\d{1,2}(?:\.\d{1,2}|\s+${namedMonth})(?![\p{L}\d-]|\.\d)`, 'gu');
const crossingTopic = /(?<!\p{L})(?:переправ|паром|зимник|автозимник)[\p{L}]*(?!\p{L})/u;
const crossingQuestion = /(?:провер|посмотр|работа|откры|закры|доступ|расписани|можно\s+ли\s+проехать|проед\p{L}*\s+ли|почему|какой статус|что с|когда|будет ли|\?)/u;
const crossingLead = /^(?:(?:ледовая|автомобильн[а-я]+)\s+)?(?:переправ|паром|зимник|автозимник)/u;
const planCommand = /(?<!\p{L})(?:построй|проложи|составь|спланируй|объедь|исключи|добавь|включи|замени|убери|заедь|заехать|(?:хочу|нужен|сделай|покажи)\s+(?:автомобильный\s+)?(?:авто)?маршрут)(?!\p{L})|^(?:(?:авто)?маршрут|автопутешествие|автопоездка|автотур)(?!\p{L})/u;
const namedBanks = /\p{L}\s+[—–-]\s+\p{L}/u;
const namedBankPairs = /\p{L}\s+[—–-]\s+\p{L}/gu;
const bankCorrection = /(?<!\p{L})не\s+[^,;.!?]{1,90}(?:,\s*|\s+)а\s+\p{L}|(?<!\p{L})не\s+(?:через\s+)?(?:хатасс|нижн|якутск|арт[ыи]баш|кырса)\p{L}*/u;
const ferryTopic = /(?<!\p{L})паром\p{L}*(?!\p{L})/u;
const iceTopic = /(?<!\p{L})(?:(?:авто)?зимник\p{L}*|(?:ледов\p{L}*|ледян\p{L}*)\s+переправ\p{L}*)(?!\p{L})/u;
const bareLakeFerry = /^(?:(?:проверь|что с|работает ли|открыт ли|доступен ли|будет ли)\s+)?(?:автомобильный\s+)?паром\s+(?:на|по)\s+телецк\p{L}*(?:\s+озер\p{L}*)?(?:[,\s]+(?:на|с))?[.?!\s]*$/u;

export type CrossingDialogReply = Partial<Omit<CrossingObservation, 'status'>> & {
  action: 'crossing_status';
  status: CrossingObservation['status'];
  crossing_id?: string;
  name?: string;
  kind?: Crossing['kind'];
  date?: string;
  question?: 'date' | 'crossing';
};

function comparison(text: string) {
  return text.normalize('NFC').trim().toLowerCase().replaceAll('ё', 'е');
}

export function isCrossingDate(value: string) {
  if (!/^(?:20\d{2})-\d{2}-\d{2}$/u.test(value)) {
    return false;
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseDate(matches: readonly RegExpMatchArray[]) {
  if (matches.length !== 1) {
    return;
  }
  const [, isoYear, isoMonth, isoDay, dotDay, dotMonth, dotYear, writtenDay, monthName, writtenYear] = matches[0]!;
  const year = isoYear ?? dotYear ?? writtenYear;
  const month = isoMonth ?? dotMonth ?? String(monthNames.indexOf(monthName ?? '') + 1);
  const day = isoDay ?? dotDay ?? writtenDay;
  const date = [year, month.padStart(2, '0'), day?.padStart(2, '0')].join('-');
  return isCrossingDate(date) ? date : undefined;
}

export function crossingDateIn(message: string) {
  const text = comparison(message);
  const competingDate = [...text.replace(datePattern, '').matchAll(dateFragment)].length > 0;
  return dateRange.test(text) || competingDate ? undefined : parseDate([...text.matchAll(datePattern)]);
}

function crossingIn(text: string): Crossing | undefined {
  if (bankCorrection.test(text) || [...text.matchAll(namedBankPairs)].length > 1) {
    return;
  }
  const lowerBestyakh = /(?<!\p{L})нижн\p{L}*\s+бестях\p{L}*(?!\p{L})/u.test(text);
  const yakutsk = /(?<!\p{L})якутск[ауе]?(?!\p{L})/u.test(text);
  const khatassy = /(?<!\p{L})хатасс\p{L}*(?!\p{L})/u.test(text);
  const teletskoyeBanks = /(?<!\p{L})арт[ыи]баш\p{L}*(?!\p{L})/u.test(text) && /(?<!\p{L})кырса[йяюе](?!\p{L})/u.test(text);
  const teletskoye = teletskoyeBanks || bareLakeFerry.test(text.replace(dateRange, '').replace(datePattern, '').replace(dateFragment, ''));
  const ferry = ferryTopic.test(text);
  const iceRoad = iceTopic.test(text);
  const candidates = [
    ...(lowerBestyakh && yakutsk && !ferry ? [crossings.lena_federal] : []),
    ...(lowerBestyakh && khatassy && !ferry ? [crossings.lena_khatassy] : []),
    ...(teletskoye && !iceRoad ? [crossings.teletskoye] : []),
  ];
  return candidates.length === 1 ? candidates[0] : undefined;
}

export class RoadTripCrossingDialog {
  constructor(private readonly readSource: ReturnType<typeof createCrossingSourceReader>) {}

  async interpret(message: string, previous: CrossingDialogContext | undefined, signal: AbortSignal): Promise<CrossingDialogReply | undefined> {
    const text = comparison(message);
    if (planCommand.test(text)) {
      return;
    }
    const topic = crossingTopic.test(text);
    const mentioned = crossingIn(text);
    const dates = [...text.matchAll(datePattern)];
    const dateOnly = dates.length === 1 && /^(?:на|дата)?\s*[.!?]?\s*$/u.test(text.replace(dates[0]![0], ''));
    const previousCrossing = (dateOnly || incompleteDate.test(text)) && previous?.crossing_id
      ? crossingById.get(previous.crossing_id)
      : undefined;
    const inquiry = topic && (crossingQuestion.test(text) || crossingLead.test(text));
    if (!inquiry && !previousCrossing && !(previous?.date && mentioned)) {
      return;
    }
    const date = crossingDateIn(text);
    const hasDateHint = dates.length > 0 || monthNames.some(month => text.includes(month))
      || /сегодня|завтра|\d{1,2}\.\d{1,2}/u.test(text);
    const requestedDate = date ?? (hasDateHint ? undefined : previous?.date);
    const crossing = mentioned ?? previousCrossing;
    const reply = { action: 'crossing_status' as const, ...(requestedDate ? { date: requestedDate } : {}) };
    if (!crossing) {
      return { ...reply, status: 'unknown', ...(namedBanks.test(text) ? {} : { question: 'crossing' }) };
    }
    const identified = {
      ...reply,
      crossing_id: crossing.id,
      name: crossing.name,
      kind: crossing.kind,
    };
    if (!requestedDate) {
      return { ...identified, status: 'unknown', question: 'date' };
    }
    return { ...identified, ...await this.readSource(crossing.key, requestedDate, signal) };
  }
}
