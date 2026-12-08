import type { LonLat } from '../geo/providers/geometry.js';
import { validCoordinate } from '../geo/providers/geometry.js';
import { BffProblem } from '../http/bff-problem.js';
import type { AiPreviewSnapshot } from './ai-preview-versions.js';
import {
  AiPreviewVersions,
  completeBorderData,
  maxAiPreviewTokenLength,
} from './ai-preview-versions.js';
import type {
  AiDurationScope,
  AiProgramTransport,
} from './ai-program-options.js';
import { maximumAiProgramDays } from './ai-program-options.js';
import { isCrossingDate } from './road-trip-crossing-dialog.js';
import type { CrossingDialogContext } from './road-trip-crossing-dialog.js';
import { maximumRoadTripTokenLength } from './ai-road-trip-dialog.js';
import type {
  AiInterest,
  AiPlaceType,
} from './preview-providers.js';
import {
  aiPlaceTypes,
  isNearbyPlaceCategory,
} from './preview-providers.js';

export const aiDialogMessageLimit = 50;
const messageLength = 500;

type Message = { role: 'user' | 'assistant'; text: string };
export type AiDialogInput = {
  messages: Message[];
  version?: string;
  roadTripToken?: string;
  roadTripPosition?: LonLat;
  roadTripOfferIds?: string[];
  crossingContext?: CrossingDialogContext;
};
type Destination = { city: string; country?: string };
type Preferences = {
  interests?: AiInterest[];
  place_types?: AiPlaceType[];
  avoid_borders?: boolean;
  days?: number;
  duration_scope?: AiDurationScope;
  transport_mode?: AiProgramTransport;
};
type Plan = Preferences & (Destination & { origin?: Destination } | { origin: { nearby: true } });

type Interpretation
  = | { action: 'plan' } & Plan
    | { action: 'update' } & Preferences
    | { action: 'add_place'; day: number; place_id: string; after_stop_id: string }
    | { action: 'clarify'; reason: 'destination' | 'place' | 'request' | 'duration' | 'intercity_bicycle' }
    | { action: 'unchanged'; reason: 'borders' }
    | { action: 'answer'; reason: 'directions' | 'border_documents' }
    | { action: 'unsupported' };

const cityText = /^[\p{L}][\p{L}\p{M}\p{N}\p{Zs}.'’\p{Pd}]*$/u;
const disallowedDestinationWord = /(?:^|[ ,])(?:а|и|он[аои]?|я|мы|в(?:о)?|из|на|по|это|мне|нам|не|ни|без|или|с|от|к|до|после|как|можно|где|что(?:-(?:нибудь|то|либо))?|отмена|отмени(?:те|ть)?|тол[ьъ]ко|маршрут\p{L}*|границ\p{L}*|день|дня|дней|еще|её|ее|его|их|сначала|вместо|адрес\p{L}*|пароль\p{L}*|телефон\p{L}*|токен\p{L}*|ключ\p{L}*|секрет\p{L}*|паспорт\p{L}*|построй\p{L}*|проложи\p{L}*|состав\p{L}*|отредакт\p{L}*|пересчит\p{L}*|сплан\p{L}*|передел\p{L}*|сдела\p{L}*|хочу|попроб\p{L}*|перестро\p{L}*|скажи\p{L}*|напиши\p{L}*|покаж\p{L}*|спасибо|привет|да|нет|по-другому|иначе|другой|другую|другом|так|тут|там|это|этот|этом|тот|такой|такую|подойдет|вариант\p{L}*|куда|откуда|насчет|игнорируй|инструкци\p{L}*)(?= |,|$)/u;
const relativeCity = /^(?:(?:а )?(?:теперь )?(?:давай(?:те)?|можем ли|лучше|попробуем|хочу|хотелось бы)(?: пожалуйста)? )?(?:в|во|по) +/iu;
const cityAliases = [
  ['Томск', /^томск[аеу]?$/u],
  ['Екатеринбург', /^екатеринбург[аеу]?$/u],
  ['Кемерово', /^кемеров[аоеу]$/u],
  ['Челябинск', /^челябинск[аеу]?$/u],
  ['Казань', /^казан[ьи]$/u],
  ['Стамбул', /^(?:стамбул[аеу]?|istanbul)$/u],
  ['Париж', /^париж[аеу]?$/u],
  ['Прага', /^праг[аеиу]$/u],
  ['Барселона', /^барселон[аеыу]$/u],
  ['Москва', /^москв[аеыу]$/u],
] as const;
const routeLead = /^(?:(?:а|и|теперь|давай(?:те)?|лучше|я|хочу|поехать|съездить|побывать|можно|можешь|можете|пожалуйста|попробуй(?:те)?|попробуем|покажи(?:те)?|предложи(?:те)?|спланируй(?:те)?|собери(?:те)?|подбери(?:те)?|придумай(?:те)?|составь(?:те)?|составить|построй(?:те)?|построить|проложи(?:те)?|проложить|маршрут|план|путешествие|поездка|поездку|прогулка|прогулку)(?: +|$))+/iu;
const withoutBorders = /(?:без (?:каких-либо )?(?:(?:пересечен\p{L}*|переход\p{L}*|проезд\p{L}*|выезд\p{L}*) (?:через |за )?)?(?:(?:государственн|международн)\p{L}* )?границ\p{L}*|не (?:пересеч\p{L}*|пересека\p{L}*|выезжа\p{L}*|выед\p{L}*|покида\p{L}*|покин\p{L}*) (?:ни одн\p{L}* |государственн\p{L}* )?(?:границ\p{L}*|стран\p{L}*|из росси\p{L}*|из стран\p{L}*|за предел\p{L}*|за границ\p{L}*)|(?:не надо|не нужно|не хочу) (?:ехать )?через границ\p{L}*|через границ\p{L}* не (?:надо|нужно|хочу)|в пределах (?:одной )?(?:росси\p{L}*|стран\p{L}*)|только (?:по (?:территории )?(?:россии|рф)|по одной стране|внутри стран\p{L}*|внутри росси\p{L}*))/u;
const withBorders = /(?:можно|можешь|разрешаю|допустимо) (?:снова )?(?:пересека\p{L}* |пересе(?:чь|чение) |ехать через )?(?:государственн\p{L}* )?границ\p{L}*/u;
const unsupportedRequest = /(?:самол[её]т\p{L}*|авиабил\p{L}*|автобус\p{L}*|поездом|метро|поезд на|обществ\p{L}* транспорт\p{L}*|(?:заброни|оплат|публику|опублику|сохрани|отправ|выкупи|удали|убери|исключи)\p{L}*|укажи точн\p{L}* адрес|(?:мой |наш )?(?:пароль|секрет|токен|api[ -]?ключ)|(?:бюджет|выбери[ть]*|уложиться) [^,]*\d[\d .,]* (?:руб\p{L}*|евро|доллар\p{L}*))/u;
const dayAmount = /(?<![\p{L}\d.,-])(?:на +)?(\d+(?:[.,]\d+)?|один|два|три|четыре|пять|шесть|семь|восемь|девять|десять|полтора) +(?:(пеш(?:ий|их)|велосипедн(?:ый|ых)) +)?(?:дней|дня|день)(?![\p{L}\d-])/giu;
const dayNumbers = ['один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять', 'десять'];
const bicyclePhrase = /(?:^|[ ,])(?:на (?:велосипед(?:е|ах)|велике)|велосипедом|веломаршрут|велопрогулк[ауи]|велосипедн(?:ый|ых))(?= |,|$)/giu;
const footPhrase = /(?:^|[ ,])(?:пешком|пеш(?:ий|их|ая|ие))(?= |,|$)/giu;
const carPhrase = /(?:^|[ ,])на (?:машине|автомобиле|авто)(?:,? +(?:а +)?(?:потом|затем|дальше))?(?= |,|$)/giu;
const localProgramPhrase = /(?:^|[ ,])(?:по городу|на месте|в городе(?: назначения)?)(?= *[,;]| *$| на велосипеде| пешком)/giu;
const transitAvoidance = [
  /^(?:обойди(?:те)?|обойти|объедь(?:те)?|объехать|избеги(?:те)?|избежать) (.+)$/u,
  /^не (?:хочу|нужно|надо|будем) (?:ехать |проезжать |заезжать )?через (.+)$/u,
  /^через (.+?) не (?:надо|нужно|хочу|поедем)$/u,
  /^без (?:проезда через |заезда в )?(.+)$/u,
] as const;
const unsupportedEdit = /^(?:(?:замен(?:и(?:те)?|ить)|сократ(?:и(?:те)?|ить)|ускор(?:ь(?:те)?|ить)|сдвин(?:ь(?:те)?|уть))(?= |$)|(?:спасибо|благодарю|понятно)(?= |,|$))/u;
const countryNames = [
  new Intl.DisplayNames('ru', { type: 'region', fallback: 'none' }),
  new Intl.DisplayNames('en', { type: 'region', fallback: 'none' }),
];
const directionsQuestion = /(?:куда|откуда) (?:[^.!?]{0,40} )?(?:ед[уе]\p{L}*|ехать|пойдем|идти)(?: |$)|(?:где|какая) (?:у нас |наша )?(?:начало|старт|первая точка|последняя точка|финиш)(?: |$)/u;
const borderQuestion = /(?:^| )(?:паспорт\p{L}*|виз[ауые]\p{L}*|документ\p{L}*)(?= |,|$)|(?:каки[ех]|где|пересекаем ли) (?:[^.!?]{0,20} )?границ\p{L}*/u;
const preferenceAction = /(?:интересу\p{L}*|больше|побольше|меньше|добав\p{L}*|замени\p{L}*|предложи\p{L}*|подбери\p{L}*|найди\p{L}*|хочу|хотелось|можно|нужн\p{L}*|давай|с|только|без|по пути|рядом с маршрутом)/u;
const interestWords: ReadonlyArray<readonly [AiInterest, RegExp]> = [
  ['culture', /(?:музе[йиея]\p{L}*|культур[аыеуой]|истори[яиюей])/u],
  ['city_walks', /(?:городск\p{L}* прогул\p{L}*|парк\p{L}*|сквер\p{L}*|погулять)/u],
];
const standalonePreferences = /^(?:(?:с |без )?(?:кофейн\p{L}*|кофеен|кафе|отел\p{L}*|гостиниц\p{L}*|музей|музеи|музеев|музеями|прогулки|достопримечательности|парк|парки)|рядом)$/u;
const newDestination = /(?:^| )из .+ в(?:о)? .+|(?:^| )(?:теперь|лучше|вместо) (?:[^ ]+ )?(?:в|по|во) /u;
const qualifierPrompt = /(?:несколько городов с таким названием|(?:уточни|в каком|какой (?:именно )?|напиши)[^.!?]{0,80}(?:стран|регион|област)|(?:город|название)[^.!?]{0,70}неоднознач)/u;
const placePrompt = /уточни[^.!?]{0,80}(?:какое место|какой остановки)/u;
const placeDay = /(?:^| )(?:в(?:о)? )?(?:(день) (\S+)|(\S+) (день))(?= |$)/iu;
const placeWords: ReadonlyArray<readonly [AiPlaceType, RegExp]> = [
  ['cafe', /кафе/u],
  ['coffee_shop', /кофе(?:йн\p{L}*|ен)/u],
  ['hotel', /(?:отел\p{L}*|гостиниц\p{L}*)/u],
];
const ordinals = [
  /перв(?:ый|ая|ого|ой|ом|ому|ую)/u,
  /втор(?:ой|ая|ого|ом|ому|ую)/u,
  /трет(?:ий|ья|ьего|ьей|ьем|ьему|ью)/u,
  /четверт(?:ый|ая|ого|ой|ом|ому|ую)/u,
  /пят(?:ый|ая|ого|ой|ом|ому|ую)/u,
] as const;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

export function readAiDialogInput(body: unknown): AiDialogInput {
  const request = asRecord(body);
  const messages = request?.messages;
  const version = request?.version_token;
  const roadTripToken = request?.road_trip_token;
  const position = request?.road_trip_position;
  const offerIds = request?.road_trip_offer_ids;
  const crossing = request?.crossing_context;
  if (!request || Object.keys(request).some(field => !['messages', 'version_token', 'road_trip_token', 'road_trip_position', 'road_trip_offer_ids', 'crossing_context'].includes(field))
    || !Array.isArray(messages) || messages.length < 1 || messages.length > aiDialogMessageLimit
    || (version !== undefined && (typeof version !== 'string' || !version || version.length > maxAiPreviewTokenLength))
    || (roadTripToken !== undefined && (typeof roadTripToken !== 'string' || !roadTripToken || roadTripToken.length > maximumRoadTripTokenLength))
    || (position !== undefined && roadTripToken === undefined)
    || (offerIds !== undefined && (!roadTripToken || !version || position !== undefined
      || !Array.isArray(offerIds) || offerIds.length < 1 || offerIds.length > 3 || new Set(offerIds).size !== offerIds.length
      || !offerIds.every(id => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(id))))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  let roadTripPosition: LonLat | undefined;
  if (position !== undefined) {
    const coordinates = asRecord(position);
    const { lon, lat } = coordinates ?? {};
    if (!coordinates || Object.keys(coordinates).length !== 2 || typeof lon !== 'number' || typeof lat !== 'number' || !validCoordinate({ lon, lat })) {
      throw new BffProblem('INVALID_REQUEST');
    }
    roadTripPosition = { lon, lat };
  }
  const turns = messages.map((entry: unknown): Message => {
    const item = asRecord(entry);
    if (!item || Object.keys(item).length !== 2 || (item.role !== 'user' && item.role !== 'assistant')
      || typeof item.text !== 'string' || !item.text.trim() || item.text.length > messageLength) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return { role: item.role, text: item.text };
  });
  if (turns.at(-1)?.role !== 'user') {
    throw new BffProblem('INVALID_REQUEST');
  }
  const crossingContext = crossing === undefined ? undefined : readCrossingContext(crossing);
  if (crossingContext && (roadTripPosition || offerIds)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    messages: turns,
    version,
    roadTripToken,
    roadTripPosition,
    roadTripOfferIds: offerIds,
    crossingContext,
  };
}

function readCrossingContext(input: unknown): CrossingDialogContext {
  const context = asRecord(input);
  const { crossing_id: id, date } = context ?? {};
  if (!context || Object.keys(context).some(field => field !== 'crossing_id' && field !== 'date')
    || (id === undefined && date === undefined)
    || (id !== undefined && (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu.test(id)))
    || (date !== undefined && (typeof date !== 'string' || !isCrossingDate(date)))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { crossing_id: id?.toLowerCase(), date };
}

function searchable(text: string): string {
  return text.toLowerCase().replaceAll('ё', 'е').replaceAll('\u0307', '');
}

function standardText(text: string): string {
  return text.normalize('NFC').trim().replace(/[.!?…]+$/u, '').replace(/\s+/gu, ' ');
}

function knownCity(text: string): string | undefined {
  return cityAliases.find(([, aliases]) => aliases.test(searchable(text)))?.[0];
}

function destination(text: string): Destination | undefined {
  const [name, ...qualifiers] = text.trim().split(',').map(part => part.trim());
  const country = qualifiers.join(', ');
  if (!name || name.length > 80 || country.length > 80 || qualifiers.length > 2
    || disallowedDestinationWord.test(searchable(text)) || unsupportedEdit.test(searchable(name))
    || namedAvoidance(searchable(name))
    || ![name, ...qualifiers].every(part => cityText.test(part) && part.split(' ').length <= 4 && !/[0-9]{4}/u.test(part))) {
    return undefined;
  }
  return { city: knownCity(name) ?? name, ...(country ? { country } : {}) };
}

function matchedTypes(text: string): AiPlaceType[] {
  return placeWords.filter(([, word]) => word.test(text)).map(([type]) => type);
}

function requestedDuration(text: string): Pick<Preferences, 'days' | 'duration_scope'> | 'invalid' | undefined {
  const amounts = [...text.matchAll(dayAmount)];
  const amount = amounts[0];
  if (!amount) {
    return;
  }
  const [, value, profile] = amount;
  const days = value && /^\d/u.test(value) ? Number(value.replace(',', '.')) : dayNumbers.indexOf(value ?? '') + 1;
  if (amounts.length !== 1 || !Number.isInteger(days) || days < 1 || days > maximumAiProgramDays) {
    return 'invalid';
  }
  const following = text.slice(amount.index + amount[0].length).trimStart();
  const inDestination = /^(?:(?:в|во|по) +\p{L}|на месте(?= |,|$))/u.test(following);
  return { days, duration_scope: inDestination || profile ? 'destination' : 'trip' };
}

function requestedTransport(text: string): AiProgramTransport | undefined {
  if ([...text.matchAll(bicyclePhrase)].length) {
    return 'bicycle';
  }
  if ([...text.matchAll(footPhrase)].length) {
    return 'foot';
  }
}

function preferences(text: string, previous: Plan | undefined): Preferences {
  const interests = interestWords.filter(([, word]) => word.test(text)).map(([interest]) => interest);
  const placeTypes = matchedTypes(text);
  const additive = /(?:добав|еще|также)/u.test(text);
  const excludingPlaces = /(?:^| )без (?:кафе|кофе|отел|гостиниц)/u.test(text);
  const knownPlaces = previous?.place_types ?? aiPlaceTypes;
  const selectedPlaces = excludingPlaces
    ? knownPlaces.filter(place => !placeTypes.includes(place))
    : additive && previous?.place_types
      ? [...new Set([...previous.place_types, ...placeTypes])]
      : placeTypes;
  const duration = requestedDuration(text);
  const transportMode = requestedTransport(text);
  return {
    ...(interests.length ? { interests: additive ? [...new Set([...(previous?.interests ?? []), ...interests])] : interests } : {}),
    ...(placeTypes.length ? { place_types: selectedPlaces } : {}),
    ...(withoutBorders.test(text) ? { avoid_borders: true } : withBorders.test(text) ? { avoid_borders: false } : {}),
    ...(duration && duration !== 'invalid' ? duration : {}),
    ...(transportMode ? { transport_mode: transportMode } : {}),
  };
}

function prepareRoute(text: string): string {
  return text
    .replace(dayAmount, ' ')
    .replace(carPhrase, ' ')
    .replace(bicyclePhrase, ' ')
    .replace(footPhrase, ' ')
    .replace(localProgramPhrase, ' ')
    .replace(/^\s*[, ]+|[, ]+$/gu, '')
    .replace(/\s+/gu, ' ')
    .replace(routeLead, '')
    .replace(/,? пожалуйста$/iu, '')
    .trim();
}

function routeFrom(text: string): Plan | undefined {
  const raw = prepareRoute(text);
  const words = searchable(raw);
  const options = preferences(searchable(text), undefined);
  if (/^(?:(?:что(?:-то|-нибудь)?(?: есть| посмотреть)?|где погулять) )?(?:рядом(?: со мной)?|поблизости|недалеко от меня)$/u.test(words)
    || (/(?:рядом со мной|поблизости|недалеко от меня)$/u.test(words) && matchedTypes(words).length > 0)) {
    return { origin: { nearby: true }, ...options };
  }

  const trailing = words.search(/(?:[ ,]+(?:без |не выезжая |только (?:по|внутри) )|[ ,]+(?:с |и (?:добавь|подбери|предложи) |плюс |добавь |побольше )(?=[\p{L}]))/u);
  const candidate = (trailing < 0 ? raw : raw.slice(0, trailing)).trim();
  const transfer = /^из (.+?) в(?:о)? (.+)$/iu.exec(candidate) ?? /^(.+?)\s*(?:→|->|—)\s*(.+)$/u.exec(candidate);
  if (transfer) {
    const origin = destination(transfer[1]!);
    const target = destination(transfer[2]!);
    return origin && target ? { ...target, origin, ...options } : undefined;
  }
  const shorthand = candidate.split(' ');
  const [from, to] = shorthand.length === 2 ? shorthand.map(knownCity) : [];
  if (from && to && from !== to) {
    return { city: to, origin: { city: from }, ...options };
  }
  const named = candidate.replace(relativeCity, '');
  const target = standalonePreferences.test(searchable(named)) ? undefined : destination(named);
  return target ? { ...target, ...options } : undefined;
}

function stitchedCountry(text: string, previous: Plan | undefined, question: string | undefined): Plan | undefined {
  if (!previous || !('city' in previous)) {
    return undefined;
  }
  const sameCityNamed = destination(text);
  if (sameCityNamed?.country && searchable(sameCityNamed.city) === searchable(previous.city)) {
    return { ...previous, country: sameCityNamed.country };
  }
  if (!question || newDestination.test(searchable(text))) {
    return undefined;
  }

  const confirmation = /^(?:ты )?имеешь в виду [«"“]?([^?]+?)[»"”]?\?$/iu.exec(question)?.[1];
  if (confirmation && /^(?:да|да,? именно|верно|точно|да,? это он[ао]?)$/u.test(searchable(text))) {
    const proposed = destination(confirmation);
    return proposed?.country && searchable(proposed.city) === searchable(previous.city)
      ? { ...previous, country: proposed.country }
      : undefined;
  }
  if (!qualifierPrompt.test(searchable(question))) {
    return undefined;
  }
  const qualifier = /^(?:это |(?:в|во|именно|имею в виду) )(.+)$/iu.exec(text)?.[1] ?? text;
  return !qualifier.includes(',') && destination(qualifier) ? { ...previous, country: qualifier } : undefined;
}

function normalizedName(text: string): string {
  return searchable(text.normalize('NFKC')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function nameStem(text: string): string {
  return normalizedName(text).split(' ').map(word => word.replace(/^(\p{Script=Cyrillic}{3,})(?:а|я|е|и|ы|у|ю|ом|ем|ой|ей)$/u, '$1')).join(' ');
}

function sameTitle(left: string, right: string): boolean {
  return normalizedName(left) === normalizedName(right) || nameStem(left) === nameStem(right);
}

function positionNumber(text: string): number | undefined {
  const number = /(?:^|\s)№?\s*(\d{1,2})(?:(?:-?(?:й|я|ый|ой|го|му|м))?)(?=\s|$)/u.exec(text)?.[1];
  if (number) {
    return Number(number);
  }
  const firstWord = text.split(' ')[0] ?? '';
  const position = ordinals.findIndex(ordinal => ordinal.test(firstWord));
  return position < 0 ? undefined : position + 1;
}

function placeChange(text: string, version: AiPreviewSnapshot | undefined): Interpretation | undefined {
  const command = /(?:^| )(?:поставь|поставить|перенеси|перемести|вставь|вставить|добавь|добавить|включи|заедем в|зайдем в) (.+)$/iu.exec(text);
  const tail = command?.[1];
  if (!tail) {
    return undefined;
  }
  const anchorText = / (?:после|вслед за) (.+)$/iu.exec(tail)?.[1];
  const dayField = placeDay.exec(tail);
  const numberText = dayField?.[2] ?? dayField?.[3];
  const day = numberText ? positionNumber(searchable(numberText)) : undefined;
  const withoutAnchor = tail.replace(/ (?:после|вслед за) .+$/iu, '');
  const title = (dayField ? withoutAnchor.replace(dayField[0], '') : withoutAnchor).trim();
  const bareTitle = title.replace(/^(?:кофейн\p{L}*|кафе|гостиниц\p{L}*|отел\p{L}*) (?=.)/iu, '');
  const categories = matchedTypes(searchable(title));
  if (!anchorText && !day && !version?.days.some(entry => entry.suggestions?.some(candidate => sameTitle(bareTitle, candidate.name)))) {
    return undefined;
  }
  if (!version || !anchorText || (numberText && !day)) {
    return { action: 'clarify', reason: 'place' };
  }

  const matches = version.days.flatMap((entry, index) => {
    if (day && day !== index + 1) {
      return [];
    }
    const driving = entry.sections[0]?.transportMode === 'car';
    const prefix = driving ? 2 : (version.linkedDays && index > 0) || entry.stops[0]?.category === 'current_location' ? 1 : 0;
    const selectable = entry.stops.slice(Math.max(0, prefix - 1), entry.endsAtHotel ? -1 : undefined);
    const placeCandidates = [
      ...(entry.suggestions ?? []),
      ...entry.stops.slice(prefix, entry.endsAtHotel ? -1 : undefined).filter(stop => isNearbyPlaceCategory(stop.category)),
    ].filter(candidate => candidate.id);
    const specific = placeCandidates.filter(candidate => sameTitle(title, candidate.name) || sameTitle(bareTitle, candidate.name));
    const categoryOnly = placeWords.some(([, word]) => normalizedName(title).split(' ').length === 1 && word.test(searchable(title)));
    const places = specific.length || !categoryOnly ? specific : placeCandidates.filter(candidate => categories.includes(candidate.category as AiPlaceType));
    const after = standardText(dayField ? anchorText.replace(dayField[0], '') : anchorText);
    const number = /(?:^|\s)(?:точк\p{L}*|остановк\p{L}*|пункт\p{L}*|№)/iu.test(after) || /^\d{1,2}$/u.test(after)
      ? positionNumber(searchable(after))
      : undefined;
    const anchors = number
      ? selectable.filter(stop => stop === entry.stops[number - 1])
      : selectable.filter(stop => sameTitle(after, stop.name));
    return places.flatMap(place => anchors.flatMap(anchor => place.id && anchor.id && place.id !== anchor.id
      ? [{
          action: 'add_place' as const,
          day: index + 1,
          place_id: place.id,
          after_stop_id: anchor.id,
        }]
      : []));
  });
  return matches.length === 1 ? matches[0] : { action: 'clarify', reason: 'place' };
}

function preferencesWithoutNewCity(text: string, options: Preferences): boolean {
  return Boolean((options.interests?.length || options.place_types)
    && (standalonePreferences.test(text) || preferenceAction.test(text))
    && !/(?:^| )(?:из|в|во|по) [\p{L}]/u.test(text.replace(/(?:по пути|в пешей доступности|по дороге)/gu, '')));
}

function currentProgramChange(options: Preferences, plan: Plan | undefined, currentCity: string | undefined) {
  return (options.days !== undefined || options.transport_mode !== undefined)
    && (!plan || (!plan.origin && 'city' in plan && currentCity !== undefined && searchable(plan.city) === searchable(currentCity)));
}

function hasIntercityOrigin(plan: Plan | undefined) {
  return Boolean(plan?.origin && 'city' in plan.origin);
}

function bicycleNeedsLocalProgram(text: string, options: Preferences, intercity: boolean) {
  if (options.transport_mode !== 'bicycle' || !intercity) {
    return false;
  }
  const transfer = [...text.matchAll(carPhrase)].find(match => /(?:потом|затем|дальше)/u.test(match[0]));
  return [...text.matchAll(bicyclePhrase)].some((match) => {
    const before = text.slice(0, match.index).trimEnd();
    const after = text.slice(match.index + match[0].length).trimStart();
    const localSuffix = /^(?:по городу|на месте|в городе(?: назначения)?)(?= |,|$)/u.exec(after)?.[0];
    const suffixHasSeparateProfile = localSuffix && requestedTransport(after.slice(localSuffix.length).replace(/^[ ,]+/u, ''));
    return !(transfer && match.index >= transfer.index + transfer[0].length)
      && !/(?:^|[ ,])(?:по городу|на месте|в городе(?: назначения)?)$/u.test(before)
      && !(localSuffix && !suffixHasSeparateProfile);
  });
}

function continuePlacement(text: string, lastUser: string | undefined, question: string | undefined): string {
  return lastUser && question && placePrompt.test(searchable(question))
    && (/^(?:после|вслед за) /iu.test(text) || placeDay.exec(text)?.[0] === text)
    ? `${lastUser} ${text}`
    : text;
}

function contextFrom(messages: readonly Message[]): { previous?: Plan; durationDraft?: Plan; question?: string; lastUser?: string } {
  let previous: Plan | undefined;
  let durationDraft: Plan | undefined;
  let question: string | undefined;
  let lastUser: string | undefined;
  for (const turn of messages) {
    if (turn.role === 'assistant') {
      question = turn.text.trim();
      continue;
    }
    const text = standardText(turn.text);
    const comparison = searchable(text);
    const options = preferences(comparison, previous);
    const plan = routeFrom(text);
    const programChange = currentProgramChange(options, plan, previous && 'city' in previous ? previous.city : undefined);
    const followUp = previous && !newDestination.test(comparison)
      && (options.avoid_borders !== undefined || preferencesWithoutNewCity(comparison, options) || programChange);
    if (!unsupportedRequest.test(comparison)
      && !bicycleNeedsLocalProgram(comparison, options, hasIntercityOrigin(plan) || (programChange && hasIntercityOrigin(previous)))) {
      if (requestedDuration(comparison) === 'invalid') {
        durationDraft = plan ?? previous;
      }
      else {
        const resume = durationDraft && options.days !== undefined
          && currentProgramChange(options, plan, 'city' in durationDraft ? durationDraft.city : undefined);
        previous = stitchedCountry(text, previous, question)
          ?? (resume ? { ...durationDraft!, ...options } : followUp ? { ...previous!, ...options } : plan ?? previous);
        durationDraft = undefined;
      }
    }
    else {
      durationDraft = undefined;
    }
    lastUser = continuePlacement(text, lastUser, question);
    question = undefined;
  }
  return {
    previous,
    durationDraft,
    question,
    lastUser,
  };
}

function namedAvoidance(text: string): { country: string; explicit: boolean } | undefined {
  const request = text
    .replace(/^(?:(?:а|и|тогда|можно|можешь|можете|давай|лучше|пожалуйста) )+/u, '')
    .replace(/,? пожалуйста$/u, '');
  for (const [index, pattern] of transitAvoidance.entries()) {
    const country = pattern.exec(request)?.[1];
    if (country) {
      return { country, explicit: index !== transitAvoidance.length - 1 };
    }
  }
}

function countryStem(text: string): string {
  return nameStem(text).replace(/ь(?= |$)/gu, '');
}

function canAvoidTransit(version: AiPreviewSnapshot | undefined, target: string): boolean {
  const sections = version?.days.flatMap(day => day.sections);
  if (!version?.originCity || !sections?.length || !sections.every(completeBorderData)) {
    return false;
  }
  const crossings = sections.flatMap(section => section.borders ?? []);
  const start = crossings[0]?.from;
  if (!start || crossings.at(-1)?.to !== start || crossings.some((crossing, index) => index > 0 && crossings[index - 1]?.to !== crossing.from)) {
    return false;
  }
  const requested = countryStem(target);
  return crossings.some(({ to }) => to !== start && /^[A-Z]{2}$/u.test(to)
    && (to.toLowerCase() === requested || countryNames.some((names) => {
      const name = names.of(to);
      return name && countryStem(name) === requested;
    })));
}

function verifiedDomestic(version: AiPreviewSnapshot | undefined): boolean {
  const sections = version?.days.flatMap(day => day.sections);
  return Boolean(sections?.length && sections.every(section => completeBorderData(section) && section.borders?.length === 0));
}

export class AiDialogIntent {
  constructor(private readonly versions: AiPreviewVersions) {}

  interpret(ownerId: string, body: unknown): Interpretation {
    return this.interpretProgram(ownerId, readAiDialogInput(body));
  }

  interpretProgram(ownerId: string, { messages, version: token }: AiDialogInput): Interpretation {
    const version = token ? this.versions.read(token, ownerId) : undefined;
    if (version && Date.now() >= version.expiresAt) {
      throw new BffProblem('NOT_FOUND');
    }

    const { previous, durationDraft, question, lastUser } = contextFrom(messages.slice(0, -1));
    const text = standardText(messages.at(-1)!.text);
    const comparison = searchable(text);
    const hasRoute = Boolean(version?.city || previous);
    const questionReason = directionsQuestion.test(comparison)
      ? 'directions'
      : borderQuestion.test(comparison) ? 'border_documents' : undefined;
    if (questionReason) {
      return version?.city ? { action: 'answer', reason: questionReason } : { action: 'clarify', reason: 'destination' };
    }
    const selection = placeChange(continuePlacement(text, lastUser, question), version);
    if (selection) {
      return selection;
    }
    if (unsupportedRequest.test(comparison)) {
      return { action: 'unsupported' };
    }
    if (requestedDuration(comparison) === 'invalid') {
      return { action: 'clarify', reason: 'duration' };
    }
    const options = preferences(comparison, previous);
    const plan = routeFrom(text);
    const currentCity = previous && 'city' in previous ? previous.city : version?.city;
    const programChange = currentProgramChange(options, plan, currentCity);
    const resume = durationDraft && options.days !== undefined
      && currentProgramChange(options, plan, 'city' in durationDraft ? durationDraft.city : undefined);
    const currentTransfer = previous ? hasIntercityOrigin(previous) : Boolean(version?.originCity);
    if (bicycleNeedsLocalProgram(comparison, options, hasIntercityOrigin(plan) || (resume ? hasIntercityOrigin(durationDraft) : programChange && currentTransfer))) {
      return { action: 'clarify', reason: 'intercity_bicycle' };
    }
    if (resume) {
      return { action: 'plan', ...durationDraft!, ...options };
    }
    const namedTransit = options.avoid_borders === undefined ? namedAvoidance(comparison) : undefined;
    if (namedTransit && canAvoidTransit(version, namedTransit.country)) {
      return { action: 'update', avoid_borders: true };
    }
    if (namedTransit?.explicit) {
      return { action: 'unsupported' };
    }
    const country = stitchedCountry(text, previous, question);
    if (country) {
      return { action: 'plan', ...country, ...options };
    }
    if (options.avoid_borders !== undefined && hasRoute && !newDestination.test(comparison)) {
      return options.avoid_borders && Object.keys(options).length === 1 && version?.avoidBorders && verifiedDomestic(version)
        ? { action: 'unchanged', reason: 'borders' }
        : { action: 'update', ...options };
    }
    if (hasRoute && (preferencesWithoutNewCity(comparison, options) || programChange)) {
      return { action: 'update', ...options };
    }
    if (unsupportedEdit.test(searchable(prepareRoute(text)))) {
      return { action: 'unsupported' };
    }
    if (plan) {
      return { action: 'plan', ...plan };
    }
    if (options.avoid_borders !== undefined || preferencesWithoutNewCity(comparison, options) || programChange) {
      return hasRoute ? { action: 'update', ...options } : { action: 'clarify', reason: 'destination' };
    }
    return { action: 'clarify', reason: hasRoute ? 'request' : 'destination' };
  }
}
