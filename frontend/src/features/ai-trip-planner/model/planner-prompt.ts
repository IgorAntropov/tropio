import type { AiTripPreviewRequest } from '@fsd/shared/api';

export type PlannerInterest = AiTripPreviewRequest['interests'][number];

export const plannerPromptLimit = 500;

const routeFields = [
  /^(?:томск|в томске?|по томску)(?= |$)/u,
  /^(?:на )?(?:три|3) дня(?= |$)/u,
  /^(?:пешком|пеш(?:ий|ая|ее|ие)|пешеходн(?:ый|ая|ое|ые))(?= |$)/u,
];
const routeWords = /^(?:я|давай|хочу|покажи|предложи|спланируй|собери|подбери|придумай|составь|построй|маршрут|план|путешествие|прогулка|прогулку|пожалуйста)(?= |$)/u;
const interestPrefix = /^(?:и )?(?:(добавь|добавим)|больше|побольше|с|интересуют|хочу(?: посмотреть)?) /u;
const interestWords: ReadonlyArray<readonly [PlannerInterest, RegExp]> = [
  ['culture', /^(?:культур[аыеуой]|музе(?:й|и|ев|ями|я)|истори[яиюей])$/u],
  ['city_walks', /^(?:(?:городск(?:ие|их|ими) )?прогул(?:ки|ок|ками)|погулять)$/u],
];

function readInterests(text: string) {
  const prefix = interestPrefix.exec(text);
  const interests = new Set<PlannerInterest>();
  const terms = text.slice(prefix?.[0].length ?? 0).split(' и ');
  for (const term of terms) {
    const interest = interestWords.find(([, words]) => words.test(term))?.[0];
    if (!interest) {
      return null;
    }
    interests.add(interest);
  }
  return { interests: [...interests], additive: !!prefix?.[1] };
}

export function resolvePlannerPrompt(text: string, context: readonly PlannerInterest[] | null): PlannerInterest[] | null {
  if (text.length > plannerPromptLimit) {
    return null;
  }
  let rest = text.toLowerCase().replaceAll('ё', 'е').replace(/[,.:!?…]/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (context !== null) {
    const followUp = readInterests(rest);
    if (followUp) {
      return followUp.additive ? [...new Set([...context, ...followUp.interests])] : followUp.interests;
    }
  }
  const fields = new Set<RegExp>();
  while (rest) {
    if (fields.size === routeFields.length) {
      const request = readInterests(rest);
      if (request) {
        return request.interests;
      }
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
  return fields.size === routeFields.length ? [] : null;
}
