import type { WeekendInterest } from './landing-weekend';

export type DemoPlan = {
  interest: WeekendInterest;
  group: number;
};

export type DemoApplication = 'idle' | 'pending' | 'accepted';

const defaultPlan: DemoPlan = { interest: 'nature', group: 4 };
const countWords: Record<string, number> = {
  один: 1,
  одна: 1,
  двое: 2,
  вдвоем: 2,
  трое: 3,
  втроем: 3,
  четверо: 4,
  впятером: 5,
  пятеро: 5,
  шестеро: 6,
  семеро: 7,
  восьмеро: 8,
};

export function resolveDemoPrompt(prompt: string, previous: DemoPlan | null): DemoPlan | null {
  const request = prompt.toLowerCase().replaceAll('ё', 'е');
  const route = request.match(/(?:^|\s)из\s+([^\s,]+)\s+в\s+([^\s,.!?]+)/u);
  if (route && (route[1] !== 'томска' || route[2] !== 'кемерово')) {
    return null;
  }

  const visit = /кемеров[оеау]/u.test(request);
  const namedDestination = prompt.match(/(?:^|\s)[Вв]\s+([А-ЯЁ][а-яё-]+)/u);
  if (!visit && (namedDestination || /на\s+выходные/u.test(request))) {
    return null;
  }
  const wantsNature = /природ|парк|без\s+музе/u.test(request);
  const wantsMuseums = !wantsNature && /музе|выставк/u.test(request);
  const count = request.match(/(?:^|\s)нас\s+(?:будет\s+)?(\d{1,2})(?=$|[\s,.!?])/u)
    ?? request.match(/(?:^|\s)на\s+(\d{1,2})\s+(?:чел|путешествен)/u);
  const collective = request.match(/(?:^|\s)(вдвоем|втроем|впятером)(?=$|\s|[.,!])/u);
  const spoken = request.match(/(?:^|\s)нас\s+(?:будет\s+)?([а-яё]+)(?=$|\s|[.,!])/u);
  const numberOfPeople = count ? Number(count[1]) : countWords[collective?.[1] ?? spoken?.[1] ?? ''];
  if (numberOfPeople !== undefined && (numberOfPeople < 1 || numberOfPeople > 8)) {
    return null;
  }
  if (!visit && !wantsNature && !wantsMuseums && numberOfPeople === undefined) {
    return null;
  }

  const base = previous ?? defaultPlan;
  const interest = wantsMuseums ? 'museums' : wantsNature ? 'nature' : base.interest;
  return { interest, group: numberOfPeople ?? base.group };
}
