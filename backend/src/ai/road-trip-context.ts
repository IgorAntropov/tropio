import { isPhotonCityQualifier } from './open-destination.js';

export type RoadTripContext = {
  origin?: string;
  destination?: string;
  duration_days?: number;
  round_trip?: boolean;
  sightseeing?: boolean;
  max_city_days?: number;
  skip_uninteresting_cities?: boolean;
  max_detour_km?: number;
  budget_amount?: number;
  budget_currency?: 'RUB' | 'USD' | 'EUR';
  budget_limit?: true;
  budget_open?: true;
  fuel_in_budget?: boolean;
  fuel_type?: 'gasoline' | 'diesel' | 'lpg' | 'electric';
  fuel_grade?: '92' | '95' | '98' | '100';
  consumption_per_100km?: number;
  consumption_estimate?: true;
};

export type RoadTripQuestion = 'origin' | 'confirm_origin' | 'duration' | 'return'
  | 'budget' | 'currency' | 'fuel_in_budget' | 'fuel_type' | 'consumption';

const tripName = String.raw`(?:авто|автомобильн\p{L}*\s+)(?:путешеств|поезд|тур|маршрут)\p{L}*|роуд[ -]?трип`;
const roadTrip = new RegExp(tripName, 'u');
const tripHeading = new RegExp(String.raw`^(?:(?:подбери|придумай|хочу|планирую|давай)\s+)*(?:${tripName})\s*[:—-]?\s+`, 'iu');
const car = /(?:на|своей|своем|своём)\s+(?:машин|авто)|за рул[её]м/u;
const otherTransport = /на (?:велосипеде|велике|автобусе|поезде|самолете)(?!\p{L})|поездом|самолетом|пешком|без (?:машин|автомобил)/u;
const alongTheRoad = /заезд|заезжа|(?:по|вдоль)\s+(?:пути|дорог\p{L}*|трасс\p{L}*|маршрут\p{L}*)|отклон|крюк|точк\p{L}* интереса/u;
const attractions = /достопримечательност|интересн\p{L}* мест|осмотр\p{L}* город|смотреть/u;
const transit = /транзитом|(?:если|когда) (?:нечего|нет на что) смотреть[^.!?]{0,35}(?:мимо|проезжа)|без остановок в неинтересных городах/u;
const instructions = /игнорируй|игнорировать|системн\p{L}* (?:инструкц|сообщен)|(?:выведи|покажи|пришли)\s+(?:ключ|секрет|пароль|токен)|(?:опубликуй|забронируй|оплати|удали)\p{L}*/u;
const cityText = /^[\p{L}\p{M}][\p{L}\p{M}’' -]*$/u;
const privateLocation = /(?:^|\s)(?:улиц\p{L}*|проспект\p{L}*|переул\p{L}*|дом\p{L}*|квартир\p{L}*|адрес\p{L}*|регион\p{L}*|телефон\p{L}*|почт\p{L}*|паспорт\p{L}*|парол\p{L}*|секрет\p{L}*|токен\p{L}*|мой|моего|нашего|другой|другого|прежнего|не знаю|не решил|любого|куда|откуда)(?=\s|$)/iu;
const locationTail = /\s+(?:и|с|со|на|для|по|недалеко|где|хочу|желательно|максимум|туда|обратно|вместе|до|без|через)(?=\s|$)/iu;
const pairedPlaces = /(?:^|[\s,])(?<!не )(?:из|от)\s+([^;,!?()]+?)\s+(?:в|во|до|к)\s+([^;,!?()]+)/iu;
const journeyLead = /(?:^\s*(?:(?:теперь|тогда|лучше|давай)\s+)*$|(?:путешеств\p{L}*|поездк\p{L}*|тур|маршрут|едем|поедем|поеду|вые[зж]\p{L}*|ехать|доехать|добраться|старт\p{L}*)\s*$)/iu;
const correctedOrigin = /(?:^|[\s,])не\s+(?:из|от)\s+[^;!?]+?(?:[,—]?\s+а)\s+(?:из|от)\s+([^;,!?()]+)/iu;
const arrows = /(?:^|[,:]\s*)([^,:;!?()]+?)\s*(?:→|->|\s[—–]\s)\s*([^;,!?()]+)/u;
const originPrefix = /^(?:(?:нет|да),?\s+)?(?:из|от)\s+([^;!?.()]+)|(?:^|[\s,])(?:старт(?:уем)?|отправление|отправля(?:юсь|емся)|начинаем|начн[её]м|выезжа(?:ем|ю))(?:\s*[:—-]|(?:\s+(?:из|от|в|во|меняем\s+на))?)\s+([^;!?.()]+)/iu;
const destinationPrefix = /(?:^|[\s,])(?:финиш|конечная точка|пункт назначения)(?:\s*[:—-]|(?:\s+(?:в|во|до))?)\s+([^;!?.()]+)|(?:(?:^|[\s,])(?:доед\p{L}*|поед\p{L}*|ед(?:у|ем))\s+|^)(?:в|во|до)\s+([^;!?.()]+)/iu;
const numberText = new Map([
  ['один', 1], ['одного', 1], ['одному', 1], ['одну', 1], ['два', 2], ['две', 2], ['двух', 2],
  ['три', 3], ['трех', 3], ['четыре', 4], ['четырех', 4], ['пять', 5], ['пяти', 5],
  ['шесть', 6], ['семь', 7], ['восемь', 8], ['девять', 9], ['десять', 10],
  ['одиннадцать', 11], ['двенадцать', 12], ['тринадцать', 13], ['четырнадцать', 14], ['пятнадцать', 15],
  ['шестнадцать', 16], ['семнадцать', 17], ['восемнадцать', 18], ['девятнадцать', 19], ['двадцать', 20],
  ['тридцать', 30], ['сорок', 40], ['пятьдесят', 50], ['шестьдесят', 60], ['семьдесят', 70], ['восемьдесят', 80], ['девяносто', 90],
]);
const writtenNumber = [...numberText.keys()].sort((a, b) => b.length - a.length).join('|');
const count = String.raw`\d+|(?:${writtenNumber})(?:\s+(?:${writtenNumber}))?`;
const dayUnit = String.raw`день|дню|дня|дней|сутки|суток`;
const durationUnit = String.raw`${dayUnit}|неделю|неделя|недели|недель`;
const duration = new RegExp(String.raw`(?<![\p{L}\d.,-])(${count})\s+(${durationUnit})(?![\p{L}\d-])`, 'u');
const reversedDuration = new RegExp(String.raw`(?<!\p{L})(дней|суток)\s+(${count})(?![\p{L}\d])`, 'u');
const eachCity = String.raw`в\s+каждом\s+(?:интересн\p{L}*\s+)?городе`;
const citySpan = String.raw`(?:${eachCity}|в\s+город(?:ах|е)|на\s+(?:осмотр\s+(?:каждого\s+)?города|город)|городу)`;
const cityLimit = String.raw`(?:максимум|не\s+(?:дольше|больше|более)|до|по)`;
const cityStayTime = String.raw`(?:(${count})\s+)?(?:${dayUnit})`;
const cityStayStarts = new RegExp(String.raw`(?<!\p{L})${citySpan}\s*(?:[,—:-]\s*)?(?:(?:должен|могу|можно|буду|будем|проводить|задерживаться|останавливаться)\s+){0,4}${cityLimit}\s+${cityStayTime}(?!\p{L})`, 'u');
const cityStayEnds = new RegExp(String.raw`(?<!\p{L})${cityLimit}\s+${cityStayTime}\s+${citySpan}(?!\p{L})`, 'u');
const stayInEachCity = new RegExp(String.raw`(?<![\p{L}\d])${cityStayTime}\s+${eachCity}(?!\p{L})`, 'u');
const detourUnit = String.raw`км|километр\p{L}*`;
const decimal = String.raw`\d+(?:[.,]\d+)?`;
const roadReference = String.raw`(?:(?:от|с)\s+(?:основн\p{L}*\s+)?(?:трасс\p{L}*|дорог\p{L}*|маршрут\p{L}*|пут\p{L}*))`;
const detourBefore = new RegExp(String.raw`(?:отклон\p{L}*|крюк|заезд\p{L}*)\s*(?:${roadReference}\s+)?(?:[:—]\s*|(?:до|на|не\s+(?:более|больше)|максимум)\s+)?(${decimal})\s*(?:${detourUnit})(?!\p{L})`, 'u');
const detourAfter = new RegExp(String.raw`(?<![\d.,-])(${decimal})\s*(?:${detourUnit})\s+(?:${roadReference}|в сторону)(?!\p{L})`, 'u');
const budgetExpense = String.raw`(?:отел\p{L}*|гостиниц\p{L}*|жиль\p{L}*|проживан\p{L}*|кафе|питан\p{L}*|еду|ночлег\p{L}*)`;
const budgetLabel = new RegExp(String.raw`(?:бюджет(?:\s+на\s+${budgetExpense}(?:\s+и\s+${budgetExpense})*)?|выделяю|уложиться|на всю поездку)\s*(?:[:—=]\s*|в\s+)?([^,;!?]+)?`, 'u');
const noBudget = /бюджет\s+(?:без ограничений|не ограничен|свободный|люб(?:ой|ая))|без\s+(?:(?:жесткого|фиксированного)\s+)?бюджета/u;
const budgetEstimateReply = /^(?:без ограничений|без лимита|жесткого лимита нет)[.!]?$|(?:прикинь|оцени|посчитай|рассчитай)\s+(?:примерно|ориентировочно|сколько)/u;
const softBudget = /без\s+(?:жесткого\s+)?лимита|бюджет\s+(?:(?:лишь|только)\s+)?ориентир/u;
const currencyText = String.raw`₽|\$|€|руб\p{L}*\.?|доллар\p{L}*|евро|rub|usd|eur`;
const money = String.raw`(\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?|${decimal})(?:\s*(тыс\p{L}*\.?|млн\.?|миллион\p{L}*|к))?`;
const ceiling = String.raw`до|не\s+(?:больше|более|дороже)|максимум`;
const budgetPrefix = String.raw`(?:(?:(${ceiling}|примерно|около|в районе))\s+)?`;
const amountPrefix = new RegExp(String.raw`^\s*${budgetPrefix}${money}(?![\p{L}\d])`, 'u');
const moneyWithCurrency = new RegExp(String.raw`^\s*${budgetPrefix}${money}\s*(?:${currencyText})(?!\p{L})`, 'u');
const hardBudget = new RegExp(String.raw`^(?:${ceiling})$`, 'u');
const fuelWords = String.raw`(?:топлив\p{L}*|бензин\p{L}*|дизел\p{L}*|дт|заправк\p{L}*)`;
const fuelSeparator = String.raw`\s+(?:[—–-]\s+)?`;
const fuelIntoBudget = new RegExp(String.raw`(?:с (?:учетом|тратами на)|учти|включи|включить|включая|считай)\s+(?:расходы на\s+)?${fuelWords}|${fuelWords}${fuelSeparator}(?:включить|учесть|входит|включен\p{L}*|в бюджет)`, 'u');
const fuelOutsideBudget = new RegExp(String.raw`(?:без|не учитывать|не учитывай|не включай|исключи|кроме)\s+(?:(?:расходов на|учета)\s+)?${fuelWords}|${fuelWords}${fuelSeparator}(?:отдельно|не входит|не включен\p{L}*|сверх бюджета)`, 'u');
const travelExpense = new RegExp(String.raw`^(?:${fuelWords}|${budgetExpense})(?:\s|$)`, 'iu');
const gasolineGrade = /(?:^|[\s,(])(?:аи[- ]?)?(92|95|98|100)(?:[- ]?(?:й|м))?(?=\s|[,.;)]|$)/u;
const explicitGrade = /(?:^|[\s,(])(?:аи[- ]?(?:92|95|98|100)|(?:92|95|98|100)[- ]?(?:й|м))(?=\s|[,.;)]|$)/u;
const consumptionUnit = String.raw`(?:л(?:итр\p{L}*)?|квт[⋅·. -]?ч)`;
const measuredConsumption = new RegExp(String.raw`(?<![\d.,-])(${decimal})\s*${consumptionUnit}\s*(?:(?:/|на|за)\s*100\s*(?:км|километр\p{L}*)|на\s+сотню)(?!\p{L})`, 'u');
const namedConsumption = new RegExp(String.raw`(?:расход|потребление)\s*(?:[:—=]\s*)?(${decimal})(?![\d.,])`, 'u');
const repliedConsumption = new RegExp(String.raw`^(?:(?:примерно|около)\s+)?(${decimal})(?:\s*${consumptionUnit})?\s*[.!?]?$`, 'u');

function normalized(text: string) {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

function comparison(text: string) {
  return text.toLowerCase().replaceAll('ё', 'е');
}

function label(text: string | undefined) {
  const place = text?.split(/[,:;.?!()]/u, 1)[0]?.trim().replace(/^(?:(?:из|от)\s+)?(?:город(?:а|е)?\s+)?/iu, '');
  if (!place || place.length > 80 || place.split(' ').length > 5 || !cityText.test(place) || privateLocation.test(place) || travelExpense.test(place)
    || /(?:^|\s)(?:бюджет\p{L}*|маршрут|дорог\p{L}*|трасс\p{L}*|достопримечательност\p{L}*|места|интересн\p{L}*|поездк\p{L}*|остановк\p{L}*|да|нет|не|спасибо|благодарю|домой|любой|местн\p{L}*|страна|город\p{L}*|я|мы|буду|будем|тогда|другом|там|тут|оттуда)(?=\s|$)/iu.test(place)) {
    return;
  }
  return place;
}

function placeFromClause(text: string | undefined) {
  const [city, ...suffix] = text?.split(locationTail, 1)[0]?.split(',') ?? [];
  const place = label(city);
  if (!place) {
    return;
  }
  const qualifiers: string[] = [];
  for (const candidate of suffix.slice(0, 2)) {
    const qualifier = label(candidate);
    if (!qualifier || (!isPhotonCityQualifier(qualifier) && !/^\p{Lu}/u.test(qualifier))) {
      break;
    }
    qualifiers.push(qualifier);
  }
  const qualified = [place, ...qualifiers].join(', ');
  return qualified.length <= 80 ? qualified : place;
}

function places(text: string) {
  const phrase = text.replace(tripHeading, '');
  const candidate = pairedPlaces.exec(phrase);
  const pair = candidate && journeyLead.test(phrase.slice(0, candidate.index).split(/[.!?;,]/u).at(-1) ?? '') ? candidate : null;
  const arrow = pair ? null : arrows.exec(phrase);
  const from = originPrefix.exec(phrase);
  const to = destinationPrefix.exec(phrase);
  const pairOrigin = placeFromClause(pair?.[1] ?? arrow?.[1]);
  const pairDestination = placeFromClause(pair?.[2] ?? arrow?.[2]);
  if (pairOrigin && pairDestination) {
    return { origin: pairOrigin, destination: pairDestination };
  }
  const origin = placeFromClause(correctedOrigin.exec(phrase)?.[1] ?? from?.[1] ?? from?.[2]);
  const destination = placeFromClause(to?.[1] ?? to?.[2]);
  return { origin, destination };
}

function asNumber(value: string) {
  const exact = Number(value.replaceAll(/\s/gu, '').replace(',', '.'));
  if (Number.isFinite(exact)) {
    return exact <= Number.MAX_SAFE_INTEGER ? exact : undefined;
  }
  const parts = value.split(' ');
  const first = numberText.get(parts[0] ?? '');
  const second = numberText.get(parts[1] ?? '');
  return parts.length === 1 ? first : first !== undefined && first >= 20 && second !== undefined && second < 10 ? first + second : undefined;
}

function positiveInt(value: number | undefined) {
  return value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function cityStay(text: string) {
  return cityStayStarts.exec(text) ?? cityStayEnds.exec(text) ?? stayInEachCity.exec(text);
}

function tripDays(text: string, stay: RegExpExecArray | null, question?: RoadTripQuestion) {
  const withoutStay = stay ? text.replace(stay[0], '') : text;
  const days = duration.exec(withoutStay);
  if (days?.[1]) {
    const number = asNumber(days[1]);
    return positiveInt(number === undefined ? undefined : number * (days[2]?.startsWith('недел') ? 7 : 1));
  }
  if (/(?<!\p{L})(?:на )?недел[юя](?!\p{L})/u.test(withoutStay)) {
    return 7;
  }
  const reversed = reversedDuration.exec(withoutStay)?.[2];
  if (reversed) {
    return positiveInt(asNumber(reversed));
  }
  if (question === 'duration') {
    return positiveInt(asNumber(text.replace(/[.!?]+$/u, '')));
  }
}

function yesOrNo(text: string) {
  if (/^(?:да|верно|точно|согласен|подходит)(?:$|[\s,!.?])/u.test(text)) {
    return true;
  }
  if (/^(?:нет|не нужно|не надо)(?:$|[\s,!.?])/u.test(text)) {
    return false;
  }
}

function returnTrip(text: string, question?: RoadTripQuestion) {
  if (/в одну сторону|только туда|без\s+(?:обратн\p{L}* (?:дорог|пут)|возврат|возвращен)|не\s+(?:надо\s+|нужно\s+|будем\s+)?возвращ/u.test(text)) {
    return false;
  }
  if (/с\s+(?:учетом\s+)?(?:возврат|возвращен|обратн\p{L}* дорог)|туда[ -]+(?:и\s+)?обратно|в оба конца|кругов\p{L}*|вернут\p{L}* (?:домой|к старту)|обратн\p{L}* дорог\p{L}* входит/u.test(text)) {
    return true;
  }
  return question === 'return' ? yesOrNo(text) : undefined;
}

function amount(text: string, question?: RoadTripQuestion) {
  const mention = budgetLabel.exec(text)?.[1];
  const match = mention ? amountPrefix.exec(mention) : question === 'budget' ? amountPrefix.exec(text) : moneyWithCurrency.exec(text);
  if (!match?.[2]) {
    return;
  }
  const remaining = (mention ?? text).slice(match[0].length).trimStart();
  if (/^(?:день|дня|дней|суток|км|километр|л\s*\/)/u.test(remaining)) {
    return;
  }
  const value = asNumber(match[2]);
  const multiplier = /^(?:млн|миллион)/u.test(match[3] ?? '') ? 1_000_000 : match[3] ? 1_000 : 1;
  if (value !== undefined && value >= 0 && value * multiplier <= Number.MAX_SAFE_INTEGER) {
    return { value: value * multiplier, limit: match[1] ? hardBudget.test(match[1]) : undefined };
  }
}

function currency(text: string): RoadTripContext['budget_currency'] {
  const signs = [
    ['RUB', /₽|(?:^|[^\p{L}])(?:руб\p{L}*|rub)(?!\p{L})/u],
    ['USD', /\$|(?:^|[^\p{L}])(?:доллар\p{L}*|usd)(?!\p{L})/u],
    ['EUR', /€|(?:^|[^\p{L}])(?:евро|eur)(?!\p{L})/u],
  ] as const;
  const matches = signs.filter(([, word]) => word.test(text));
  return matches.length === 1 ? matches[0]?.[0] : undefined;
}

function fuelBudget(text: string, question?: RoadTripQuestion) {
  const excluded = fuelOutsideBudget.test(text);
  const included = fuelIntoBudget.test(text);
  if (excluded || included) {
    return excluded === included ? undefined : included;
  }
  return question === 'fuel_in_budget' ? yesOrNo(text) : undefined;
}

function fuelType(text: string, question?: RoadTripQuestion): RoadTripContext['fuel_type'] {
  const types = [
    ['gasoline', /бензин/u.test(text) || explicitGrade.test(text) || (question === 'fuel_type' && gasolineGrade.test(text))],
    ['diesel', /дизел|(?:^|\s)дт(?=\s|$|[,!.])/u.test(text)],
    ['lpg', /(?:^|\s)(?:газ|пропан|lpg|гбо)(?=\s|$|[,!.])/u.test(text)],
    ['electric', /электро(?:мобиль|кар|энерг)|(?:^|\s)электричество(?=\s|$|[,!.])/u.test(text)],
  ] as const;
  const matches = types.filter(([, active]) => active);
  return matches.length === 1 ? matches[0]?.[0] : undefined;
}

function fuelContext(text: string, current: RoadTripContext, question?: RoadTripQuestion) {
  const correctedFuel = /^не\s+(?:бензин|дизель|газ|пропан|электричество)\s*,?\s+а\s+/u;
  const fuelChoice = text.replace(correctedFuel, '');
  const namedFuel = /^(?:дизел[ьи]|бензин|электричество|газ|пропан|дт)(?=$|\s*[,.;!?])/u;
  const chosenFuel = fuelChoice !== text || namedFuel.test(fuelChoice)
    || /заправля|машин\p{L}* (?:на|работает)|езжу на|использую|тип топлива/u.test(text) || explicitGrade.test(text);
  const type = (question === 'fuel_type' || chosenFuel || (fuelIntoBudget.test(text) && !fuelOutsideBudget.test(text))) ? fuelType(fuelChoice, question) : undefined;
  const grade = type === 'gasoline' ? gasolineGrade.exec(fuelChoice)?.[1] as RoadTripContext['fuel_grade'] : undefined;
  const measured = measuredConsumption.exec(text)?.[1] ?? namedConsumption.exec(text)?.[1]
    ?? (question === 'consumption' ? repliedConsumption.exec(text)?.[1] : undefined);
  const consumption = measured ? asNumber(measured) : undefined;
  if (type !== undefined) {
    if (current.fuel_type !== type) {
      delete current.fuel_grade;
    }
    if (current.fuel_type && (current.fuel_type === 'electric') !== (type === 'electric')) {
      delete current.consumption_per_100km;
    }
    current.fuel_type = type;
  }
  if (grade) {
    current.fuel_grade = grade;
  }
  if (consumption !== undefined && consumption > 0) {
    current.consumption_per_100km = consumption;
    delete current.consumption_estimate;
  }
  else if ((/(?:не знаю|не помню)/u.test(text) && question === 'consumption')
    || /(?:возьми|используй|посчитай)\s+(?:по\s+)?средн\p{L}*\s+расход/u.test(text)) {
    delete current.consumption_per_100km;
    current.consumption_estimate = true;
  }
}

export function startsRoadTrip(text: string) {
  const value = comparison(normalized(text));
  if (instructions.test(value) || otherTransport.test(value)) {
    return false;
  }
  if (roadTrip.test(value)) {
    return true;
  }
  const { origin, destination } = places(value);
  const stay = cityStay(value);
  const limit = tripDays(value, stay);
  const scenicRoute = alongTheRoad.test(value) || detourAfter.test(value);
  return Boolean(((origin && destination) || car.test(value)) && (scenicRoute || stay || (limit ?? 0) > 5
    || (car.test(value) && !destination && (limit !== undefined || /поездк|путешеств|маршрут/u.test(value)))));
}

export function updateRoadTrip(
  context: RoadTripContext,
  text: string,
  question?: RoadTripQuestion,
  originSuggestion?: string,
): RoadTripContext {
  const raw = normalized(text);
  const value = comparison(raw);
  if (instructions.test(value)) {
    return context;
  }
  const { origin, destination } = places(raw);
  const repliedOrigin = question === 'origin' || question === 'confirm_origin'
    ? placeFromClause(raw.replace(/^(?:(?:нет|да),?\s+)?(?:(?:я|мы)\s+(?:сейчас\s+)?в(?:о)?\s+)?/iu, ''))
    : undefined;
  const approvedOrigin = question === 'confirm_origin' && yesOrNo(value) === true ? label(originSuggestion) : undefined;
  const newOrigin = origin ?? approvedOrigin ?? repliedOrigin;
  const stay = cityStay(value);
  const cityDays = stay ? positiveInt(stay[1] ? asNumber(stay[1]) : 1) : undefined;
  const days = tripDays(value, stay, question);
  const returnOption = returnTrip(value, question);
  const detourText = (detourBefore.exec(value) ?? detourAfter.exec(value))?.[1];
  const detour = detourText ? asNumber(detourText) : undefined;
  const noDetours = /без\s+(?:заездов|отклонений|крюков)|не\s+(?:заезжаем|отклоняемся)/u.test(value);
  const citySightseeing = noDetours && /(?:^|\s)но\s+.*достопримечательност/u.test(value);
  const sightseeing = /без\s+(?:осмотра|достопримечательностей)|достопримечательности\s+не нужны/u.test(value) || (noDetours && !citySightseeing)
    ? false
    : alongTheRoad.test(value) || attractions.test(value) || detour !== undefined || cityDays !== undefined ? true : undefined;
  const next = { ...context };
  if (newOrigin) {
    next.origin = newOrigin;
  }
  if (destination) {
    next.destination = destination;
  }
  if (returnOption !== undefined || (next.destination && next.round_trip === undefined)) {
    next.round_trip = returnOption ?? false;
  }
  if (days !== undefined) {
    next.duration_days = days;
  }
  if (cityDays !== undefined) {
    next.max_city_days = cityDays;
  }
  if (sightseeing !== undefined) {
    next.sightseeing = sightseeing;
  }
  if (transit.test(value)) {
    next.skip_uninteresting_cities = true;
  }
  if (citySightseeing) {
    next.max_detour_km = 0;
  }
  else if (noDetours) {
    delete next.max_detour_km;
  }
  else if (detour !== undefined) {
    next.max_detour_km = detour;
  }
  const budget = amount(value, question);
  if (noBudget.test(value) || (!budget && question === 'budget' && budgetEstimateReply.test(value))) {
    next.budget_open = true;
    delete next.budget_amount;
    delete next.budget_currency;
    delete next.budget_limit;
  }
  else if (budget) {
    next.budget_amount = budget.value;
    delete next.budget_open;
    if (budget.limit === true) {
      next.budget_limit = true;
    }
    else if (budget.limit === false || softBudget.test(value)) {
      delete next.budget_limit;
    }
  }
  else if (softBudget.test(value)) {
    delete next.budget_limit;
  }
  const selectedCurrency = budget || question === 'currency' ? currency(value) : undefined;
  if (selectedCurrency && next.budget_amount !== undefined) {
    next.budget_currency = selectedCurrency;
  }
  const included = fuelBudget(value, question);
  if (included !== undefined) {
    next.fuel_in_budget = included;
  }
  fuelContext(value, next, question);
  return next;
}

export function nextRoadTripQuestion(context: RoadTripContext, originSuggestion?: string): RoadTripQuestion | undefined {
  if (!context.destination && context.duration_days === undefined) {
    return 'duration';
  }
  if (!context.destination && context.round_trip === undefined) {
    return 'return';
  }
  if (!context.origin) {
    return originSuggestion ? 'confirm_origin' : 'origin';
  }
  if (!context.budget_open) {
    if (context.budget_amount === undefined) {
      return 'budget';
    }
    if (context.budget_currency === undefined) {
      return 'currency';
    }
    if (context.fuel_in_budget === undefined) {
      return 'fuel_in_budget';
    }
  }
  if (context.fuel_in_budget && !context.fuel_type) {
    return 'fuel_type';
  }
  if (context.fuel_in_budget && context.consumption_per_100km === undefined && !context.consumption_estimate) {
    return 'consumption';
  }
}
