import type { AiTripPreviewRequest } from '@fsd/shared/api';

export type PlannerInterest = AiTripPreviewRequest['interests'][number];
export type PlannerCity = NonNullable<AiTripPreviewRequest['city']>;
export type PlannerPlaceType = NonNullable<AiTripPreviewRequest['place_types']>[number];
export type PlannerTransportMode = AiTripPreviewRequest['transport_mode'];
type Destination = { city: PlannerCity; country?: string };
type CityOrigin = Destination & { kind: 'city' };
type NearbyOrigin = { kind: 'nearby' };
type PlannerRoute = (Destination & { origin?: CityOrigin }) | (Partial<Destination> & { origin: NearbyOrigin });
export type PlannerIntent = PlannerRoute & {
  interests: PlannerInterest[];
  placeTypes: PlannerPlaceType[];
  avoidBorders?: boolean;
  days?: AiTripPreviewRequest['days'];
  durationScope?: AiTripPreviewRequest['duration_scope'];
  transportMode?: PlannerTransportMode;
};

export const plannerPromptLimit = 500;
export const plannerPlaceTypes: PlannerPlaceType[] = ['cafe', 'coffee_shop', 'hotel'];

const cityAliases: ReadonlyArray<readonly [string, RegExp]> = [
  ['Томск', /^томск[аеу]?$/u],
  ['Кемерово', /^кемеров[аоеу]$/u],
  ['Челябинск', /^челябинск[аеу]?$/u],
  ['Казань', /^казан[ьи]$/u],
  ['Стамбул', /^(?:стамбул[аеу]?|istanbul)$/u],
  ['Париж', /^париж[аеу]?$/u],
  ['Прага', /^праг[аеиу]$/u],
  ['Барселона', /^барселон[аеыу]$/u],
  ['Москва', /^москв[аеыу]$/u],
];
const routeFields = [
  /(?:^|[ ,])(?:на )?(?:три|3) дня(?= |,|$)/giu,
  /(?:^|[ ,])(?:пешком|пеш(?:ий|ая|ее|ие)|пешеходн(?:ый|ая|ое|ые))(?= |,|$)/giu,
];
const routeLead = /^(?:(?:я|давай|хочу|поехать|съездить|побывать|покажи|предложи|спланируй|собери|подбери|придумай|составь|построй|маршрут|план|путешествие|прогулка|прогулку|пожалуйста)(?: +|$))+/iu;
const routeWithSeparator = /(?:^|[ ,])маршрут\s+.+(?:→|\p{Pd})./iu;
const destinationLead = /^(?:в|во|по|для) +/iu;
const transferPhrase = /^из (.+?) в(?:о)? (.+)$/iu;
const nearbyPhrase = /^(?:(?:что(?:-то|-нибудь)?(?: есть| посмотреть)?|где погулять) )?(?:рядом(?: со мной)?|поблизости|недалеко от меня)(?: что-(?:то|нибудь))?$/u;
const nearbyPlaces = /^(.+?) (рядом(?: со мной)?|поблизости|недалеко от меня)$/u;
const destinationName = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .\p{Pd}'’]*$/u;
const conversationWords = /(?:^|[ ,])(?:я|мы|просто|хочу|хотим|мне|нам|отмена|что(?:-то|-нибудь)?|расскажи|покажи|подскажи|поесть|посмотреть|маршрут|город|страна)(?= |,|$)/u;
const incompatibleWords = /(?:^|[ ,])(?:без|в|во|из|по|для|потом|через|или|только|с|около|рядом|поблизости|недалеко|геопозиц\p{L}*|координат\p{L}*|до|после|когда|сколько|больше|добавь|бюджет|рублей|евро|долларов|имя|адрес|телефон|паспорт|пароль|личн\p{L}*|секрет\p{L}*|машин\p{L}*|автомобил\p{L}*|авто[ -]?(?:путешеств|поезд|тур|маршрут|трип|пробег)\p{L}*|поезд\p{L}*|автобус\p{L}*|самолет\p{L}*|велосипед\p{L}*|вело(?:маршрут|прогул|поезд|тур)\p{L}*|велик(?:е|а|у|ом)?|дней|день|дня|недел\p{L}*|сегодня|завтра|послезавтра)(?= |,|$)/u;
const preferenceStart = /[ ,]+(?=(?:с|добавь|добавим|больше|побольше|интересуют|предложи|подбери|найди) )/iu;
const preferencePrefix = /^(?:и )?(?:(добавь|добавим)|больше|побольше|с|интересуют|предложи|подбери|найди|хочу(?: посмотреть)?) /u;
const interestWords: ReadonlyArray<readonly [PlannerInterest, RegExp]> = [
  ['culture', /^(?:культур[аыеуой]|музе(?:й|и|ев|ями|я)|истори[яиюей])$/u],
  ['city_walks', /^(?:(?:городск(?:ие|их|ими) )?прогул(?:ки|ок|ками)|погулять)$/u],
];
const placeWords: ReadonlyArray<readonly [PlannerPlaceType, RegExp]> = [
  ['cafe', /^кафе$/u],
  ['coffee_shop', /^кофе(?:йн(?:я|ю|и|ей|ями)|ен)$/u],
  ['hotel', /^(?:отел(?:ь|и|ей|ем|ями|я)|гостиниц(?:а|у|ы|ей|ами)?)$/u],
];

function readPreferences(text: string) {
  const prefix = preferencePrefix.exec(text);
  const interests = new Set<PlannerInterest>();
  const placeTypes = new Set<PlannerPlaceType>();
  const terms = text.slice(prefix?.[0].length ?? 0).split(/ и |, *(?:и )?/u);
  for (const input of terms) {
    const term = input.replace(preferencePrefix, '');
    const interest = interestWords.find(([, words]) => words.test(term))?.[0];
    const place = term.replace(/ (?:по пути|рядом(?: с маршрутом)?|в пешей доступности)$/u, '');
    const placeType = placeWords.find(([, words]) => words.test(place))?.[0];
    if (interest) {
      interests.add(interest);
    }
    else if (placeType) {
      placeTypes.add(placeType);
    }
    else {
      return null;
    }
  }
  return { interests: [...interests], placeTypes: [...placeTypes], additive: !!prefix?.[1] };
}

function comparison(text: string) {
  return text.toLowerCase().replaceAll('ё', 'е').replaceAll('\u0307', '');
}

function readDestination(text: string): Destination | null {
  const [name, ...qualifiers] = text.split(',').map(part => part.trim());
  const country = qualifiers.join(', ');
  if (!name || name.length > 80 || country.length > 80 || incompatibleWords.test(comparison(text)) || conversationWords.test(comparison(text))
    || /(?:^| )и(?= |$)/iu.test(name)
    || ![name, ...qualifiers].every(part => destinationName.test(part) && /\p{L}/u.test(part))) {
    return null;
  }
  const city = knownCity(name) ?? name;
  return { city, ...(country ? { country } : {}) };
}

function knownCity(text: string) {
  return cityAliases.find(([, aliases]) => aliases.test(comparison(text)))?.[0];
}

function readTransfer(text: string) {
  const route = text.replace(/ (?:на машине|на автомобиле|на авто)$/iu, '');
  const match = transferPhrase.exec(route);
  if (match) {
    const origin = readDestination(match[1]!);
    const destination = readDestination(match[2]!);
    return origin && destination ? { origin, destination } : null;
  }
  const words = route.split(' ');
  if (words.length !== 2) {
    return null;
  }
  const from = knownCity(words[0]!);
  const to = knownCity(words[1]!);
  return from && to && from !== to ? { origin: { city: from }, destination: { city: to } } : null;
}

function readNearby(text: string): PlannerIntent | null {
  const phrase = text.replace(routeLead, '').trim();
  if (nearbyPhrase.test(phrase)) {
    return { origin: { kind: 'nearby' }, interests: [], placeTypes: [] };
  }
  const match = nearbyPlaces.exec(text);
  const preferences = match ? readPreferences(match[1]!) : null;
  if (!preferences?.placeTypes.length || (preferences.additive && match?.[2] === 'рядом')) {
    return null;
  }
  return {
    origin: { kind: 'nearby' },
    interests: preferences.interests,
    placeTypes: preferences.placeTypes,
  };
}

export function resolvePlannerPrompt(text: string, context: PlannerIntent | null, { defaultsOnly = false } = {}): PlannerIntent | null {
  if (text.length > plannerPromptLimit) {
    return null;
  }
  const clean = text.normalize('NFC').trim().replace(/[.!?…]+$/u, '').replace(/\s+/gu, ' ');
  if (defaultsOnly && routeWithSeparator.test(clean)) {
    return null;
  }
  const comparable = comparison(clean);
  const nearby = readNearby(comparable);
  if (nearby) {
    return nearby;
  }
  const followUp = readPreferences(comparable);
  if (followUp) {
    if (!context) {
      return null;
    }
    const { interests, placeTypes, additive } = followUp;
    return {
      ...context,
      interests: additive ? [...new Set([...context.interests, ...interests])] : interests.length ? interests : context.interests,
      placeTypes: [...new Set([...context.placeTypes, ...placeTypes])],
    };
  }
  let rest = clean.replace(/,? пожалуйста$/iu, '').replace(/(?:три|3) пеших дня/iu, 'три дня пешком');
  const separator = rest.search(preferenceStart);
  const preferences = separator < 0 ? undefined : readPreferences(comparison(rest.slice(separator).replace(/^[ ,]+/u, '')));
  if (preferences === null) {
    return null;
  }
  rest = (separator < 0 ? rest : rest.slice(0, separator)).trim();
  const fields = routeFields.map(pattern => rest.match(pattern)?.length ?? 0);
  if (fields.some(Boolean) && (defaultsOnly || fields.some(count => count !== 1))) {
    return null;
  }
  for (const pattern of routeFields) {
    rest = rest.replace(pattern, ' ');
  }
  rest = rest.trim().replace(/^[ ,]+|[ ,]+$/gu, '').replace(routeLead, '').replace(destinationLead, '').trim();
  if (!rest) {
    if (!context || !fields.every(count => count === 1)) {
      return null;
    }
    return {
      ...context,
      interests: preferences?.interests.length ? preferences.interests : context.interests,
      placeTypes: preferences?.placeTypes.length ? preferences.placeTypes : context.placeTypes,
    };
  }
  const nearbyRoute = readNearby(comparison(rest));
  if (nearbyRoute) {
    return {
      ...nearbyRoute,
      interests: preferences?.interests.length ? preferences.interests : nearbyRoute.interests,
      placeTypes: [...new Set([...nearbyRoute.placeTypes, ...(preferences?.placeTypes ?? [])])],
    };
  }
  const transfer = readTransfer(rest);
  const destination = transfer?.destination ?? readDestination(rest);
  if (!destination) {
    return null;
  }
  const refinement = destination.country && context?.city && comparison(destination.city) === comparison(context.city) ? context : null;
  const origin = transfer ? { kind: 'city' as const, ...transfer.origin } : refinement?.origin?.kind === 'city' ? refinement.origin : undefined;
  return {
    ...destination,
    ...(origin ? { origin } : {}),
    interests: preferences?.interests.length ? preferences.interests : refinement?.interests ?? [],
    placeTypes: preferences?.placeTypes.length ? preferences.placeTypes : refinement?.placeTypes ?? [],
  };
}
