import type { AiTripPreviewRequest } from '@fsd/shared/api';

export type PlannerInterest = AiTripPreviewRequest['interests'][number];
export type PlannerCity = AiTripPreviewRequest['city'];
export type PlannerPlaceType = NonNullable<AiTripPreviewRequest['place_types']>[number];
export type PlannerIntent = { city: PlannerCity; interests: PlannerInterest[]; placeTypes: PlannerPlaceType[] };

export const plannerPromptLimit = 500;
export const plannerCities: readonly PlannerCity[] = ['Томск', 'Казань', 'Стамбул'];
export const plannerPlaceTypes: PlannerPlaceType[] = ['cafe', 'coffee_shop', 'hotel'];

const cityWords: ReadonlyArray<readonly [PlannerCity, RegExp]> = [
  ['Томск', /^(?:томск|в томске?|по томску)(?= |,|$)/u],
  ['Казань', /^(?:казань|в казан[ьи]|по казани)(?= |,|$)/u],
  ['Стамбул', /^(?:стамбул|в стамбуле?|по стамбулу|istanbul)(?= |,|$)/u],
];
const routeFields = [
  /^(?:на )?(?:три|3) дня(?= |,|$)/u,
  /^(?:пешком|пеш(?:ий|ая|ее|ие)|пешеходн(?:ый|ая|ое|ые))(?= |,|$)/u,
];
const routeWords = /^(?:я|давай|хочу|покажи|предложи|спланируй|собери|подбери|придумай|составь|построй|маршрут|план|путешествие|прогулка|прогулку|пожалуйста)(?= |,|$)/u;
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

export function resolvePlannerPrompt(text: string, context: PlannerIntent | null, selectedCity?: PlannerCity): PlannerIntent | null {
  if (text.length > plannerPromptLimit) {
    return null;
  }
  let rest = text.toLowerCase().replaceAll('ё', 'е').replaceAll('\u0307', '').replace(/[.:!?…]/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (context) {
    const followUp = readPreferences(rest);
    if (followUp) {
      const { interests, placeTypes, additive } = followUp;
      return {
        city: context.city,
        interests: additive ? [...new Set([...context.interests, ...interests])] : interests.length ? interests : context.interests,
        placeTypes: [...new Set([...context.placeTypes, ...placeTypes])],
      };
    }
  }
  let city: PlannerCity | undefined;
  const fields = new Set<RegExp>();
  while (rest) {
    rest = rest.replace(/^, */u, '');
    const destination = cityWords.find(([, words]) => words.test(rest));
    if (destination) {
      if (city) {
        return null;
      }
      city = destination[0];
      rest = rest.replace(destination[1], '').trimStart();
      continue;
    }
    const availableCity = city ?? selectedCity;
    const preferences = availableCity && fields.size === routeFields.length ? readPreferences(rest) : null;
    if (availableCity && preferences) {
      return { city: availableCity, interests: preferences.interests, placeTypes: preferences.placeTypes };
    }
    const phrase = routeWords.exec(rest);
    if (phrase) {
      rest = rest.slice(phrase[0].length).trimStart();
      continue;
    }
    const field = routeFields.find(pattern => pattern.test(rest));
    if (!field || fields.has(field)) {
      return null;
    }
    fields.add(field);
    rest = rest.replace(field, '').trimStart();
  }
  const availableCity = city ?? selectedCity;
  return availableCity && (fields.size === routeFields.length || (city && fields.size === 0))
    ? { city: availableCity, interests: [], placeTypes: [] }
    : null;
}
