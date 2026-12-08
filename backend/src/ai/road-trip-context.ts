import { BffProblem } from '../http/bff-problem.js';
import {
  isPhotonCityQualifier,
  photonCountryName,
} from './open-destination.js';
import type { AiCandidate } from './preview-providers.js';
import type { FerrySelection } from './road-trip-vehicle-ferry.js';

export type RoadTripStop = { name: string; visit_minutes?: number; offeredPlace?: AiCandidate };
export type RoadTripAccommodationClass = 'motel' | 'hotel_2' | 'hotel_3' | 'hotel_4_5' | 'hostel';
export const maximumRoadTripPartySize = 50;
export const maximumRoadTripLunches = 30;
export const maximumRoadTripExpense = 1_000_000_000;

export type RoadTripExpense = { amount: number; currency: 'RUB' | 'USD' | 'EUR' };

export type RoadTripContext = {
  origin?: string;
  destination?: string;
  destination_country?: string;
  stops?: readonly RoadTripStop[];
  suggest_stops?: boolean;
  duration_days?: number;
  round_trip?: boolean;
  sightseeing?: boolean;
  max_city_days?: number;
  skip_uninteresting_cities?: boolean;
  max_detour_km?: number;
  budget_amount?: number;
  budget_currency?: RoadTripExpense['currency'];
  budget_limit?: true;
  budget_open?: true;
  visits_total?: RoadTripExpense;
  road_fees_total?: RoadTripExpense;
  expenseScope?: string;
  party_size?: number;
  accommodation_class?: RoadTripAccommodationClass;
  food_in_budget?: boolean;
  food_lunches?: number | 'daily';
  fuel_in_budget?: boolean;
  fuel_type?: 'gasoline' | 'diesel' | 'lpg' | 'electric';
  fuel_grade?: '92' | '95' | '98' | '100';
  consumption_per_100km?: number;
  consumption_estimate?: true;
  ferry?: FerrySelection;
  ferryDismissed?: true;
  ferryOffered?: true;
};

export type RoadTripQuestion = 'origin' | 'confirm_origin' | 'destination_city' | 'duration' | 'return'
  | 'budget' | 'currency' | 'fuel_in_budget' | 'fuel_type' | 'consumption';

const tripName = String.raw`(?:авто|автомобильн\p{L}*\s+)(?:путешеств|поезд|тур|маршрут)\p{L}*|роуд[ -]?трип`;
const roadTrip = new RegExp(tripName, 'u');
const tripHeading = new RegExp(String.raw`^(?:(?:подбери|придумай|хочу|планирую|давай)\s+)*(?:${tripName})\s*[:—-]?\s+`, 'iu');
const plainRouteHeading = /^(?:(?:подбери|придумай|хочу|планирую|запланируй|построй|давай)\s+)*маршрут(?:\s*[:—]\s*|\s+)/iu;
const car = /(?:на|своей|своем|своём)\s+(?:машин|авто)|за рул[её]м/u;
const otherTransport = /на (?:велосипеде|велике|автобусе|поезде|самолете)(?!\p{L})|поездом|самолетом|пешком|без (?:машин|автомобил)/u;
const alongTheRoad = /заезд|заезжа|(?:по|вдоль)\s+(?:пути|дорог\p{L}*|трасс\p{L}*|маршрут\p{L}*)|отклон|крюк|точк\p{L}* интереса/u;
const attractions = /достопримечательност|интересн\p{L}* мест|осмотр\p{L}* город|смотреть/u;
const transit = /транзитом|(?:если|когда) (?:нечего|нет на что) смотреть[^.!?]{0,35}(?:мимо|проезжа)|без остановок в неинтересных городах/u;
const transitOnly = /(?:все\s+транзитом|^(?:дальше\s+)?(?:продолж(?:ить|аем|им)\s+|едем\s+|только\s+)?транзитом\s*[.!?]?$)/u;
const instructions = /игнорируй|игнорировать|системн\p{L}* (?:инструкц|сообщен)|(?:выведи|покажи|пришли)\s+(?:ключ|секрет|пароль|токен)|(?:опубликуй|забронируй|оплати|удали)\p{L}*/u;
const cityText = /^[\p{L}\p{M}][\p{L}\p{M}’' -]*$/u;
const privateLocation = /(?:^|\s)(?:улиц\p{L}*|проспект\p{L}*|переул\p{L}*|дом\p{L}*|квартир\p{L}*|адрес\p{L}*|регион\p{L}*|телефон\p{L}*|почт\p{L}*|паспорт\p{L}*|парол\p{L}*|секрет\p{L}*|токен\p{L}*|мой|моего|нашего|другой|другого|прежнего|не знаю|не решил|любого|куда|откуда)(?=\s|$)/iu;
const locationTail = /\s+(?:и|с|со|на|для|по|недалеко|где|хочу|желательно|максимум|туда|обратно|вместе|до|без|через)(?=\s|$)/iu;
const pairedPlaces = /(?:^|[\s,])(?<!не )(?:из|от)\s+([^;,!?()]+?)\s+(?:в|во|до|к)\s+([^;,!?()]+)/iu;
const journeyLead = /(?:^\s*(?:(?:теперь|тогда|лучше|давай)\s+)*$|(?:путешеств\p{L}*|поездк\p{L}*|тур|маршрут|едем|поедем|поеду|вые[зж]\p{L}*|ехать|доехать|добраться|старт\p{L}*)\s*$)/iu;
const correctedOrigin = /(?:^|[\s,])не\s+(?:из|от)\s+[^;!?]+?(?:[,—]?\s+а)\s+(?:из|от)\s+([^;,!?()]+)/iu;
const arrows = /(?:^|[,:]\s*)([^,:;!?()]+?)\s*(?:→|->|[—–]|\s-\s)\s*([^;,!?()]+)/u;
const compactCountryPair = /^([^,:;!?()]+)-([^;,!?()]+)/u;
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
const lunchCount = new RegExp(String.raw`(?<![\p{L}\d.,-])(${count})\s+обед(?:а|ов)?(?!\p{L})(?:\s+на\s+(человека|каждого(?:\s+(?:гостя|путешественника))?|всех)(?!\p{L}))?`, 'u');
const dailyLunch = /(?<!\p{L})(?:обед\p{L}*[^,.;!?]{0,40}(?:каждый\s+день|ежедневно)|(?:каждый\s+день|ежедневно)\s+обед\p{L}*)(?!\p{L})/u;
const lunchPlanRevoked = /(?<!\p{L})(?:обед\p{L}*[^,.;!?]{0,40}не\s+(?:каждый\s+день|ежедневно|будем|нужно|планируем)|не\s+обеда\p{L}*|без\s+обедов|обед\p{L}*\s+из\s+(?:дома|запасов))(?!\p{L})/u;
const foodOutsideBudget = /(?<!\p{L})(?:(?:питани[ея]|ед[ау])\s+(?:отдельно|вне\s+(?:сметы|бюджета)|не\s+(?:входит|включай|включать|учитывай|учитывать)|(?:(?:берем|беру)\s+)?из\s+(?:дома|запасов))|(?:исключи|не\s+(?:включай|включать|учитывай|учитывать))\s+(?:питание|еду))(?!\p{L})/u;
const foodIntoBudget = /(?<!\p{L})(?:(?:включи|учти|учесть|добавь)\s+(?:в\s+(?:смету|бюджет)\s+)?(?:питание|еду)|питание\s+(?:включить|входит\s+в\s+(?:бюджет|смету)))(?!\p{L})/u;
const collectives = new Map([['двое', 2], ['трое', 3], ['четверо', 4], ['пятеро', 5], ['шестеро', 6]]);
const guestCount = String.raw`${count}|${[...collectives.keys()].join('|')}`;
const totalGuests = new RegExp(String.raw`(?<![\p{L}\d.,-])(${guestCount})\s+(?:человек(?:а)?|гост(?:ь|я|ей)|путешественник(?:а|ов)?)(?!\p{L})`, 'u');
const adultGuests = new RegExp(String.raw`(?<![\p{L}\d.,-])(${guestCount})\s+взросл(?:ый|ых|ого)(?!\p{L})`, 'u');
const childGuests = new RegExp(String.raw`(?<![\p{L}\d.,-])(${guestCount})\s+(?:ребен(?:ок|ка)|дет(?:ей|и))(?!\p{L})`, 'u');
const familyMention = /(?<!\p{L})(?:взросл(?:ый|ых|ого)|ребен(?:ок|ка|ком)|дет(?:ей|и|ьми))(?!\p{L})/u;
const travelingTogether = /(?<!\p{L})(?:нас|едем|мы|еду|поедем|поеду)\s+(вдвоем|втроем|вчетвером|впятером|один|одна|двое|трое|четверо|пятеро)(?!\p{L})/u;
const togetherCount = new Map([['один', 1], ['одна', 1], ['вдвоем', 2], ['втроем', 3], ['вчетвером', 4], ['впятером', 5]]);
const lodgingStars = /(?<!\p{L})(?:гостиниц\p{L}*|отел[ьяеюи])\s+(?:(?:категори\p{L}*|класс\p{L}*)\s+)?([1-5])(?:\s*\*?\s*[-–—]\s*([1-5]))?\s*(?:\*|звезд\p{L}*)(?![\p{L}\d])/u;
const lodgingWithoutClass = /(?:категори\p{L}*\s+(?:гостиниц\p{L}*|отел[ьяеюи])\s+(?:пока\s+)?не зна\p{L}*|(?:гостиниц\p{L}*|отел[ьяеюи])\s+без\s+(?:категории|звезд))/u;
const accommodationByStars = new Map<string, RoadTripAccommodationClass>([['1', 'motel'], ['2', 'hotel_2'], ['3', 'hotel_3'], ['4', 'hotel_4_5'], ['5', 'hotel_4_5']]);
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
const stopCommand = /(?<![\p{L}\d])(?:(не)(?:\s+(?:хочу|хотим|надо|нужно))?\s+)?(заехать|заедем|заезжаем|посетить|посетим|добавь|добавить|добавим|включи|включить|убери|убрать|вычеркни|пропусти|замени|заменить)\s+(?:в\s+план\s+)?(?:(?:остановку|точку|в|во|на|к|ко|до)\s+){0,2}/giu;
const quotedStop = /^\s*(?:«([^»]+)»|"([^"]+)"|“([^”]+)”)/u;
const additionalQuotedStop = /^\s*(?:,\s*|и\s+)(?=[«"“])/iu;
const replacementSeparator = /\s+на\s+/iu;
const visitTime = new RegExp(String.raw`^(?:\s*[,]?\s*(?:и\s+)?(?:провести|провед[её]м|побудем|побыть|остаться)(?:\s+там)?(?:\s+на)?\s+|\s+на\s+|\s*[:—–,]\s*)(?:(пол[ -]?дня)|(полтора\s+часа)|(?:(?:цел(?:ый|ых|ые)\s+)?(?:(${decimal}|${count})\s+)?(${dayUnit}|час(?:а|ов)?|минут(?:у|ы)?)))(?!\p{L})`, 'iu');
const unquotedStopEnding = new RegExp(String.raw`\s+(?:(?:и\s+)?(?:провести|провед[её]м|побудем|побыть|остаться)|на\s+(?=\d|${writtenNumber}|пол|день|сутки))|[,.;!?]|$`, 'iu');
const stopNamePattern = /^[\p{L}\p{M}\d][\p{L}\p{M}\d ’'()№.,–—-]*$/u;
const stopNameControl = /(?:^|\s)(?:мой|моя|наш|адрес|улиц\p{L}*|ул\.|проспект\p{L}*|просп\.|переул\p{L}*|пер\.|квартир\p{L}*|кв\.|телефон\p{L}*|паспорт\p{L}*|(?:дом\s+|д\.\s*)\d+|домой|сюда|туда|там|тут|достопримечательност\p{L}*|интересн\p{L}*\s+мест\p{L}*|по\s+пути)(?=\s|[,.;!?]|$)/iu;
export const maximumRoadTripStops = 8;
const maximumVisitMinutes = 1440;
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
const expenseClause = /(?:^|[,;.!?])\s*(билеты|дорожные\s+сборы)\s+всего(\s+(?:[.,](?=\d)|[^,;.!?])*)?/giu;
const expenseTotal = new RegExp(String.raw`^\s*${money}\s*(${currencyText})\s*$`, 'u');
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

export function containsRoadTripInstructions(text: string) {
  return instructions.test(comparison(normalized(text)));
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
  const phrase = comparison(place);
  if ([travelingTogether, totalGuests, lunchCount, dailyLunch, lunchPlanRevoked, foodOutsideBudget, foodIntoBudget].some(pattern => pattern.test(phrase))) {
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
  const explicitlyNamedRoute = plainRouteHeading.test(text) || tripHeading.test(text);
  const phrase = text.replace(tripHeading, '').replace(plainRouteHeading, '');
  const candidate = pairedPlaces.exec(phrase);
  const pair = candidate && journeyLead.test(phrase.slice(0, candidate.index).split(/[.!?;,]/u).at(-1) ?? '') ? candidate : null;
  const compact = explicitlyNamedRoute ? compactCountryPair.exec(phrase) : null;
  const compactCountry = compact && placeFromClause(compact[2]);
  const arrow = pair ? null : arrows.exec(phrase) ?? (compactCountry && photonCountryName(compactCountry) ? compact : null);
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

export function normalizedStopName(value: string) {
  const name = normalized(value);
  return name.length <= 80 && /\p{L}/u.test(name) && stopNamePattern.test(name) && !stopNameControl.test(name) ? name : undefined;
}

function visitMinutes(match: RegExpExecArray) {
  const [, halfDay, oneAndHalfHours, count, unit] = match;
  const amount = count ? asNumber(comparison(count)) : 1;
  const multiplier = /^час/iu.test(unit ?? '') ? 60 : /^минут/iu.test(unit ?? '') ? 1 : /^сут/iu.test(unit ?? '') ? 1440 : 480;
  const minutes = halfDay ? 240 : oneAndHalfHours ? 90 : amount !== undefined ? amount * multiplier : undefined;
  if (minutes === undefined || !positiveInt(minutes) || minutes > maximumVisitMinutes) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return minutes;
}

function readStop(clause: string, beforeReplacement = false) {
  const quoted = quotedStop.exec(clause);
  if (quoted) {
    return { name: normalizedStopName((quoted[1] ?? quoted[2] ?? quoted[3])!), rest: clause.slice(quoted[0].length), quoted: true };
  }
  const endOfName = (text: string) => Math.min(
    unquotedStopEnding.exec(text)?.index ?? text.length,
    (beforeReplacement ? replacementSeparator.exec(text)?.index : undefined) ?? text.length,
  );
  const end = endOfName(clause);
  const parts = [clause.slice(0, end).trim()];
  let rest = clause.slice(end);
  for (let index = 0; index < 2; index++) {
    const comma = /^\s*,\s*/u.exec(rest);
    if (!comma) {
      break;
    }
    const afterComma = rest.slice(comma[0].length);
    const qualifierEnd = endOfName(afterComma);
    const qualifier = afterComma.slice(0, qualifierEnd).trim();
    if (!normalizedStopName(qualifier) || !isPhotonCityQualifier(qualifier)) {
      break;
    }
    parts.push(qualifier);
    rest = afterComma.slice(qualifierEnd);
  }
  const name = normalizedStopName(parts.join(', '));
  return { name: name && !travelExpense.test(name) ? name : undefined, rest, quoted: false };
}

function readStops(clause: string, replace: boolean) {
  const first = readStop(clause, replace);
  const names = [first.name];
  let rest = first.rest;
  if (replace) {
    const separator = replacementSeparator.exec(rest);
    if (separator?.index === 0 && !visitTime.test(rest)) {
      const second = readStop(rest.slice(separator[0].length));
      names.push(second.name);
      rest = second.rest;
    }
  }
  else if (first.quoted) {
    for (let separator = additionalQuotedStop.exec(rest); separator; separator = additionalQuotedStop.exec(rest)) {
      const other = readStop(rest.slice(separator[0].length));
      names.push(other.name);
      rest = other.rest;
    }
  }
  const duration = visitTime.exec(rest);
  return {
    names: names.every(name => name !== undefined) ? names : [],
    recognized: Boolean(first.quoted || duration || names.some(Boolean)),
    duration,
    consumed: clause.length - rest.length + (duration?.[0].length ?? 0),
  };
}

function namedStopChanges(text: string, context: RoadTripContext) {
  const stops = [...(context.stops ?? [])];
  const commands = [...text.matchAll(stopCommand)];
  let readThrough = 0;
  let general = '';
  let hasStopCommand = false;
  for (const [index, command] of commands.entries()) {
    if (command.index < readThrough) {
      continue;
    }
    const start = command.index + command[0].length;
    const replace = /^замен/iu.test(command[2]!);
    const { names, duration, consumed, recognized } = readStops(
      text.slice(start, commands[index + 1]?.index),
      replace,
    );
    if (!recognized) {
      continue;
    }
    general += text.slice(readThrough, command.index) + ' ';
    readThrough = start + consumed;
    if (command[1] || !names.length) {
      continue;
    }
    if (replace) {
      const [oldName, newName] = names;
      if (names.length === 2 && oldName && newName) {
        const existing = stops.findIndex(stop => comparison(stop.name) === comparison(oldName));
        if (existing >= 0) {
          if (stops.some((stop, index) => index !== existing && comparison(stop.name) === comparison(newName))) {
            throw new BffProblem('INVALID_REQUEST');
          }
          const previous = stops[existing]!;
          const minutes = duration ? visitMinutes(duration) : previous.visit_minutes;
          const offeredPlace = comparison(previous.name) === comparison(newName) ? previous.offeredPlace : undefined;
          stops[existing] = {
            name: newName,
            ...(minutes === undefined ? {} : { visit_minutes: minutes }),
            ...(offeredPlace ? { offeredPlace } : {}),
          };
          hasStopCommand = true;
        }
      }
      continue;
    }
    hasStopCommand = true;
    const remove = /^(?:убер|убра|вычеркни|пропусти)/iu.test(command[2]!);
    for (const [nameIndex, name] of names.entries()) {
      const existing = stops.findIndex(stop => comparison(stop.name) === comparison(name));
      if (remove) {
        if (existing >= 0) {
          stops.splice(existing, 1);
        }
      }
      else {
        const minutes = duration && nameIndex === names.length - 1 ? visitMinutes(duration) : undefined;
        if (existing < 0) {
          stops.push({ name, ...(minutes === undefined ? {} : { visit_minutes: minutes }) });
        }
        else if (minutes !== undefined) {
          stops[existing] = { ...stops[existing]!, visit_minutes: minutes };
        }
      }
    }
  }
  if (stops.length > maximumRoadTripStops) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { general: normalized(general + text.slice(readThrough)), stops, hasStopCommand };
}

function assignDestination(next: RoadTripContext, chosen: string, question?: RoadTripQuestion) {
  const parts = chosen.split(',').map(part => part.trim());
  const country = photonCountryName(parts.at(-1)!);
  if (parts.length === 1 && country) {
    next.destination_country = country;
    delete next.destination;
    return;
  }
  if (!country && question === 'destination_city' && next.destination_country) {
    const qualified = `${parts.slice(0, 2).join(', ')}, ${next.destination_country}`;
    if (qualified.length <= 80) {
      next.destination = qualified;
    }
    return;
  }
  next.destination = chosen;
  if (country) {
    next.destination_country = country;
  }
  else {
    delete next.destination_country;
  }
}

function destinationReply(text: string) {
  const phrase = text.replace(/^(?:(?:тогда|лучше|давай)\s+)*(?:(?:в|во|к|до)\s+)?/iu, '');
  const city = placeFromClause(phrase);
  const control = comparison(city ?? '');
  if (!transit.test(control) && !/^(?:туда|обратно|только\s+туда|с|без)(?=\s|$)/u.test(control)) {
    return city;
  }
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

function updateExpenseTotals(text: string, context: RoadTripContext, next: RoadTripContext, changedStops: boolean) {
  const changedRoute = changedStops || next.origin !== context.origin || next.destination !== context.destination
    || next.destination_country !== context.destination_country || next.round_trip !== context.round_trip
    || next.duration_days !== context.duration_days || next.sightseeing !== context.sightseeing
    || next.max_detour_km !== context.max_detour_km || next.max_city_days !== context.max_city_days
    || next.skip_uninteresting_cities !== context.skip_uninteresting_cities || next.suggest_stops !== context.suggest_stops;
  if (changedRoute) {
    delete next.road_fees_total;
  }
  if (changedRoute || next.party_size !== context.party_size) {
    delete next.visits_total;
  }
  for (const [, category, clause] of text.matchAll(expenseClause)) {
    const key = category === 'билеты' ? 'visits_total' : 'road_fees_total';
    const [, value, scale, unit] = expenseTotal.exec(clause ?? '') ?? [];
    const parsed = value === undefined ? undefined : asNumber(value);
    const multiplier = /^(?:млн|миллион)/u.test(scale ?? '') ? 1_000_000 : scale ? 1_000 : 1;
    const total = parsed === undefined ? undefined : parsed * multiplier;
    const code = unit && currency(unit);
    if (total !== undefined && total >= 0 && total <= maximumRoadTripExpense && code) {
      next[key] = { amount: Number(total.toFixed(2)), currency: code };
    }
    else {
      delete next[key];
    }
  }
  if (!next.visits_total && !next.road_fees_total) {
    delete next.expenseScope;
  }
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

function lodgingContext(text: string, context: RoadTripContext) {
  const people = (value: string | undefined) => value ? collectives.get(value) ?? asNumber(value) : undefined;
  const explicitTotal = people(totalGuests.exec(text)?.[1]);
  const adults = people(adultGuests.exec(text)?.[1]);
  const children = people(childGuests.exec(text)?.[1]);
  const missingChildren = children === undefined && /(?<!\p{L})(?:ребен(?:ок|ка|ком)|дет(?:ей|и|ьми))(?!\p{L})/u.test(text);
  const together = travelingTogether.exec(text)?.[1];
  const total = explicitTotal ?? (adults !== undefined && !missingChildren ? adults + (children ?? 0) : undefined)
    ?? (together && !familyMention.test(text) ? togetherCount.get(together) ?? collectives.get(together) : undefined);
  if (total !== undefined && Number.isInteger(total) && total >= 1 && total <= maximumRoadTripPartySize) {
    context.party_size = total;
  }
  else if (familyMention.test(text) || total !== undefined) {
    delete context.party_size;
  }

  const stars = lodgingStars.exec(text);
  if (stars) {
    const category = accommodationByStars.get(stars[1]!);
    if (category && (!stars[2] || category === accommodationByStars.get(stars[2]))) {
      context.accommodation_class = category;
    }
    else {
      delete context.accommodation_class;
    }
  }
  else if (/(?<![\p{L}])(?<!без )(?<!не в )(?<!не )хостел(?:е|ы|ах)?(?!\p{L})/u.test(text)) {
    context.accommodation_class = 'hostel';
  }
  else if (/(?<![\p{L}])(?<!без )(?<!не в )(?<!не )мотел[ьеия](?!\p{L})/u.test(text)) {
    context.accommodation_class = 'motel';
  }
  else if (lodgingWithoutClass.test(text)) {
    delete context.accommodation_class;
  }
}

function foodContext(text: string, context: RoadTripContext) {
  if (foodOutsideBudget.test(text)) {
    context.food_in_budget = false;
    return;
  }
  const [, statedLunches, scope] = lunchCount.exec(text) ?? [];
  if (lunchPlanRevoked.test(text)) {
    delete context.food_lunches;
  }
  else if (statedLunches) {
    const numberOfLunches = positiveInt(asNumber(statedLunches));
    const everyDay = dailyLunch.test(text);
    if (scope !== 'всех' && numberOfLunches !== undefined
      && (everyDay ? numberOfLunches === 1 : scope && numberOfLunches <= maximumRoadTripLunches)) {
      context.food_lunches = everyDay ? 'daily' : numberOfLunches;
      context.food_in_budget = true;
    }
    else {
      delete context.food_lunches;
    }
  }
  else if (dailyLunch.test(text)) {
    context.food_lunches = 'daily';
    context.food_in_budget = true;
  }
  if (foodIntoBudget.test(text)) {
    context.food_in_budget = true;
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
  if (origin && destination && (car.test(value) || photonCountryName(destination) || transitOnly.test(value))) {
    return true;
  }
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
  const message = normalized(text);
  if (instructions.test(comparison(message))) {
    return context;
  }
  const { general, stops, hasStopCommand } = namedStopChanges(message, context);
  const raw = general.replace(expenseClause, clause => /^[,;.!?]/u.test(clause) ? clause[0]! : '')
    .replace(/^[\s,;.!?]+/u, '');
  const value = comparison(raw);
  const { origin, destination } = places(raw);
  const repliedOrigin = question === 'origin' || question === 'confirm_origin'
    ? placeFromClause(raw.replace(/^(?:(?:нет|да),?\s+)?(?:(?:я|мы)\s+(?:сейчас\s+)?в(?:о)?\s+)?/iu, ''))
    : undefined;
  const approvedOrigin = question === 'confirm_origin' && yesOrNo(value) === true ? label(originSuggestion) : undefined;
  const newOrigin = origin ?? approvedOrigin ?? repliedOrigin;
  const repliedDestination = question === 'destination_city' && !hasStopCommand
    ? destinationReply(raw)
    : undefined;
  const chosenDestination = destination ?? repliedDestination;
  const stay = cityStay(value);
  const cityDays = stay ? positiveInt(stay[1] ? asNumber(stay[1]) : 1) : undefined;
  const days = tripDays(value, stay, question);
  const returnOption = returnTrip(value, question);
  const detourText = (detourBefore.exec(value) ?? detourAfter.exec(value))?.[1];
  const detour = detourText ? asNumber(detourText) : undefined;
  const noDetours = transitOnly.test(value) || /без\s+(?:заездов|отклонений|крюков)|не\s+(?:заезжаем|отклоняемся)/u.test(value);
  const citySightseeing = noDetours && /(?:^|\s)но\s+.*достопримечательност/u.test(value);
  const sightseeing = /без\s+(?:осмотра|достопримечательностей)|достопримечательности\s+не нужны/u.test(value) || (noDetours && !citySightseeing)
    ? false
    : alongTheRoad.test(value) || attractions.test(value) || detour !== undefined || cityDays !== undefined ? true : undefined;
  const next = { ...context };
  if (newOrigin) {
    next.origin = newOrigin;
  }
  if (chosenDestination) {
    assignDestination(next, chosenDestination, question);
  }
  if (returnOption !== undefined || ((next.destination || next.destination_country) && next.round_trip === undefined)) {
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
  if (hasStopCommand) {
    if (stops.length) {
      next.stops = stops;
    }
    else {
      delete next.stops;
    }
    next.suggest_stops = false;
  }
  else if ((noDetours || sightseeing === false) && (next.destination || next.destination_country || context.suggest_stops !== undefined)) {
    next.suggest_stops = false;
  }
  else if (next.suggest_stops === undefined && chosenDestination && startsRoadTrip(message)) {
    next.suggest_stops = true;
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
  const preferences = value.replace(/(?<!\p{L})не\s+[^,.;!?]{1,60},?\s+а\s+/gu, '');
  lodgingContext(preferences, next);
  foodContext(preferences, next);
  updateExpenseTotals(comparison(general), context, next, hasStopCommand);
  return next;
}

export function nextRoadTripQuestion(context: RoadTripContext, originSuggestion?: string): RoadTripQuestion | undefined {
  if (context.destination_country && !context.destination) {
    return 'destination_city';
  }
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
