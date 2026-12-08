import {
  distanceBetween,
  validCoordinate,
} from '../geo/providers/geometry.js';
import { BffProblem } from '../http/bff-problem.js';
import type {
  AiArea,
  AiDestination,
} from './ai-destinations.js';
import { defaultAiProgramDays } from './ai-destinations.js';
import type { AiCandidate } from './preview-providers.js';

type CityLanguage = 'default' | 'en';

type CityMatch = {
  name: string;
  sourceName: string;
  country: string;
  sourceCountry: string;
  countryCode: string;
  osmKey: string;
  state?: string;
  county?: string;
  center: AiArea['center'];
  bounds: AiArea['bounds'];
  language: CityLanguage;
};

type WalkingGroup = { anchor: AiCandidate; members: AiCandidate[] };
type Neighborhoods = ReadonlyMap<AiCandidate, readonly AiCandidate[]>;

const cityAliases = new Map([
  ['афины', 'Athens'], ['вена', 'Vienna'], ['варшава', 'Warsaw'], ['венеция', 'Venice'], ['львов', 'Lviv'],
  ['мюнхен', 'Munich'], ['нью йорк', 'New York'], ['париж', 'Paris'], ['пекин', 'Beijing'], ['прага', 'Prague'],
  ['кель', 'Kehl'], ['страсбург', 'Strasbourg'], ['рим', 'Rome'], ['стамбул', 'Istanbul'], ['лиссабон', 'Lisbon'], ['флоренция', 'Florence'], ['сеул', 'Seoul'],
]);
const russianLetters = 'абвгдежзийклмнопрстуфхцчшщъыьэюя';
const latinLetters = 'a b v g d e zh z i y k l m n o p r s t u f kh ts ch sh shch - y - e yu ya'.split(' ');
const transliteration = new Map([...russianLetters].map((letter, index) => [letter, latinLetters[index]!]));
const settlementTags = new Set(['city', 'town', 'village', 'municipality', 'hamlet']);
const russianCountry = new Intl.DisplayNames(['ru'], { type: 'region', fallback: 'none' });
const englishCountry = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
const countryAliases = new Map([['сша', 'US'], ['usa', 'US'], ['великобритания', 'GB'], ['чехия', 'CZ'], ['чешская республика', 'CZ']]);
const countryCodes = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
let namesToCountry: ReadonlyMap<string, string> | undefined;
const degreesPerKm = 1 / 111.195;
const groupRadiusKm = 1.2;
const maximumGroupingProbes = 10_000;
const cityRadiusKm = 4;
const duplicateDisplayDistanceM = 500;
const maxQualifierLength = 80;

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function name(value: unknown): string | undefined {
  const normalized = typeof value === 'string' ? value.normalize('NFKC').trim() : '';
  return normalized && normalized.length <= 120 && !/[<>\p{C}]/u.test(normalized) ? normalized : undefined;
}

function comparable(value: string) {
  return value.toLocaleLowerCase('ru').replace(/ё/gu, 'е').normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
}

function citySearchTerms(city: string) {
  const original = comparable(city);
  const alternate = cityAliases.get(original) ?? [...original].map(letter => transliteration.get(letter) ?? letter).join('').replace(/-/gu, '');
  return new Set([original, comparable(alternate)]);
}

export function matchesPhotonCity(properties: Record<string, unknown>, city: AiDestination): boolean {
  const knownNames = citySearchTerms(city.name);
  if (city.sourceName) {
    knownNames.add(comparable(city.sourceName));
  }
  const cityField = name(properties.city);
  if (cityField) {
    return knownNames.has(comparable(cityField));
  }
  return [properties.locality, properties.town, properties.village, properties.county]
    .some(field => typeof field === 'string' && knownNames.has(comparable(field)));
}

function indexCountryNames() {
  const names = new Map(countryAliases);
  for (const first of countryCodes) {
    for (const second of countryCodes) {
      const code = first + second;
      for (const localized of [russianCountry.of(code), englishCountry.of(code)]) {
        if (localized && !names.has(comparable(localized))) {
          names.set(comparable(localized), new Intl.Locale(`und-${code}`).region!);
        }
      }
    }
  }
  return names;
}

function countryCodeFor(input: string): string | undefined {
  if (/^[A-Za-z]{2}$/u.test(input) && englishCountry.of(input.toUpperCase())) {
    return new Intl.Locale(`und-${input.toUpperCase()}`).region;
  }
  namesToCountry ??= indexCountryNames();
  return namesToCountry.get(comparable(input));
}

export function photonCountryName(input: string): string | undefined {
  const forms: [RegExp, string][] = [
    [/и[ию]$/iu, 'ия'], [/ую$/iu, 'ая'], [/ой$/iu, 'ая'],
    [/у$/iu, 'а'], [/ю$/iu, 'я'], [/я$/iu, 'й'], [/[ауы]$/iu, ''],
  ];
  for (const candidate of [input, ...forms.filter(([ending]) => ending.test(input)).map(([ending, suffix]) => input.replace(ending, suffix))]) {
    const code = countryCodeFor(candidate);
    if (code) {
      return russianCountry.of(code);
    }
  }
}

export function isPhotonCityQualifier(value: string) {
  return /(?:^|\s)(?:область|край|округ|республика|район)(?:\s|$)/iu.test(value) || Boolean(countryCodeFor(value));
}

function qualifierMatches(match: CityMatch, qualifiers: readonly string[]): boolean {
  const { country, sourceCountry, countryCode, state, county } = match;
  const aliases = new Set([sourceCountry, country, englishCountry.of(countryCode), countryCode, state, county]
    .flatMap(value => value ? [comparable(value)] : []));
  return qualifiers.every(qualifier => aliases.has(comparable(qualifier)) || countryCodeFor(qualifier) === countryCode);
}

function sameDestination(a: CityMatch, b: CityMatch): boolean {
  if (a.countryCode !== b.countryCode) {
    return false;
  }
  if (a.osmKey === b.osmKey) {
    return true;
  }
  const stateMatches = a.state && b.state ? comparable(a.state) === comparable(b.state) : undefined;
  const countyMatches = a.county && b.county ? comparable(a.county) === comparable(b.county) : undefined;
  return stateMatches !== false && countyMatches !== false && (stateMatches === true || countyMatches === true)
    && comparable(a.sourceName) === comparable(b.sourceName)
    && distanceBetween(a.center, b.center) <= duplicateDisplayDistanceM;
}

function destinationOptions(matches: readonly CityMatch[]): string[] {
  const options = new Set<string>();
  for (const match of matches) {
    const { name: city, country, countryCode, state, county } = match;
    const adminPaths = [[], ...(state ? [[state]] : []), ...(county ? [[county]] : []), ...(county && state ? [[county, state]] : [])];
    const qualifiers = adminPaths.flatMap(path => [country, countryCode].map(nation => [...path, nation].join(', ')));
    const qualifier = qualifiers.find((label) => {
      if (label.length > maxQualifierLength) {
        return false;
      }
      const parts = label.split(',').map(part => part.trim());
      return qualifierMatches(match, parts) && matches.every(other => other === match || !qualifierMatches(other, parts));
    });
    if (qualifier) {
      options.add(`${city}, ${qualifier}`);
    }
  }
  return options.size > 1 ? [...options].slice(0, 5) : [];
}

function boundsAround({ lon, lat }: AiArea['center'], radiusKm: number): AiArea['bounds'] {
  const latDelta = radiusKm * degreesPerKm;
  const lonDelta = latDelta / Math.max(0.01, Math.cos(lat * Math.PI / 180));
  return [Math.max(-180, lon - lonDelta), Math.max(-90, lat - latDelta), Math.min(180, lon + lonDelta), Math.min(90, lat + latDelta)];
}

function clipBounds(a: AiArea['bounds'], b: AiArea['bounds']): AiArea['bounds'] {
  return [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
}

function cityBounds(center: AiArea['center'], extent: unknown): AiArea['bounds'] {
  const nearby = boundsAround(center, cityRadiusKm);
  if (!Array.isArray(extent) || extent.length !== 4 || !extent.every(value => typeof value === 'number' && Number.isFinite(value))) {
    return nearby;
  }
  const west = Math.min(extent[0], extent[2]);
  const east = Math.max(extent[0], extent[2]);
  const south = Math.min(extent[1], extent[3]);
  const north = Math.max(extent[1], extent[3]);
  return center.lon >= west && center.lon <= east && center.lat >= south && center.lat <= north
    ? clipBounds(nearby, [west, south, east, north])
    : nearby;
}

function destinationMatch(feature: unknown, city: string, terms: ReadonlySet<string>, qualifiers: readonly string[], language: CityLanguage): CityMatch | undefined {
  const item = record(feature);
  const properties = record(item?.properties);
  const geometry = record(item?.geometry);
  if (!properties || geometry?.type !== 'Point' || !Array.isArray(geometry.coordinates)) {
    return;
  }
  const { osm_key: key, osm_value: value, osm_id: id, osm_type: type } = properties;
  const settlement = key === 'place' && typeof value === 'string' && settlementTags.has(value);
  const municipality = properties.type === 'city' && key === 'boundary' && value === 'administrative';
  if ((!settlement && !municipality) || (type !== 'N' && type !== 'W' && type !== 'R') || typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
    return;
  }
  const sourceName = name(properties.name);
  const providerCountry = name(properties.country);
  const countryCode = typeof properties.countrycode === 'string' ? properties.countrycode.toUpperCase() : '';
  const [lon, lat] = geometry.coordinates as unknown[];
  if (!sourceName || !terms.has(comparable(sourceName)) || !providerCountry || !/^[A-Z]{2}$/u.test(countryCode)
    || typeof lon !== 'number' || typeof lat !== 'number' || !validCoordinate({ lon, lat })) {
    return;
  }
  const center = { lon, lat };
  const state = name(properties.state);
  const county = name(properties.county);
  const country = russianCountry.of(countryCode) ?? providerCountry;
  const displayName = comparable(city) === comparable(sourceName) ? sourceName : city[0]!.toLocaleUpperCase('ru') + city.slice(1);
  const match: CityMatch = {
    name: displayName,
    sourceName,
    country,
    sourceCountry: providerCountry,
    countryCode,
    osmKey: `${type}/${id}`,
    state,
    county,
    center,
    bounds: cityBounds(center, properties.extent),
    language,
  };
  return displayName.length <= 80 && country.length <= 80 && qualifierMatches(match, qualifiers) ? match : undefined;
}

function lookup(endpoint: URL, city: string, qualifiers: readonly string[], language: CityLanguage) {
  const url = new URL(endpoint);
  const country = qualifiers.at(-1);
  const code = country && countryCodeFor(country);
  const region = code ? qualifiers.slice(0, -1) : qualifiers;
  url.searchParams.set('q', [city, ...region].join(', '));
  url.searchParams.set('limit', '15');
  url.searchParams.set('lang', language);
  url.searchParams.append('layer', 'city');
  url.searchParams.append('layer', 'locality');
  if (code) {
    url.searchParams.set('countrycode', code);
  }
  return url;
}

export async function resolvePhotonCity(
  endpoint: URL,
  city: string,
  country: string | undefined,
  features: (url: URL) => Promise<unknown[]>,
): Promise<CityMatch> {
  const terms = citySearchTerms(city);
  const qualifiers = country?.split(',').map(part => part.trim()).filter(Boolean) ?? [];
  const matches: CityMatch[] = [];
  const collect = async (input: string, language: CityLanguage) => {
    for (const feature of await features(lookup(endpoint, input, qualifiers, language))) {
      const match = destinationMatch(feature, city, terms, qualifiers, language);
      if (match && !matches.some(prior => sameDestination(prior, match))) {
        matches.push(match);
      }
    }
  };
  if (terms.size > 1) {
    await collect([...terms][1]!, 'en');
  }
  const language = matches.length || /^[\p{Script=Latin}\p{N}\s.,'’-]+$/u.test(city) ? 'en' : 'default';
  await collect(city, language);
  if (!matches.length && language === 'en') {
    await collect(city, 'default');
  }
  if (!matches.length) {
    throw new BffProblem('AI_DESTINATION_NOT_FOUND');
  }
  if (matches.length > 1) {
    throw new BffProblem('AI_DESTINATION_AMBIGUOUS', { destinationOptions: destinationOptions(matches) });
  }
  return matches[0]!;
}

export function photonCityAt(features: readonly unknown[]): CityMatch {
  for (const feature of features) {
    const sourceName = name(record(record(feature)?.properties)?.name);
    if (!sourceName) {
      continue;
    }
    const match = destinationMatch(feature, sourceName, citySearchTerms(sourceName), [], 'default');
    if (match) {
      return match;
    }
  }
  throw new BffProblem('AI_DESTINATION_NOT_FOUND');
}

function preferredGroups(city: CityMatch, places: readonly AiCandidate[], nearby: Neighborhoods, selectLandmarks: (neighbors: AiCandidate[]) => AiCandidate[], days: number) {
  const available = new Set(places);
  const groups: WalkingGroup[] = [];
  for (let day = 0; day < days; day += 1) {
    const remaining = (days - day - 1) * 3;
    const anchorDistance = (anchor: AiCandidate) => day
      ? -Math.min(...groups.map(group => distanceBetween(group.anchor.position, anchor.position)))
      : distanceBetween(city.center, anchor.position);
    const options = [...available].map(anchor => ({ anchor, group: nearby.get(anchor)!.filter(place => available.has(place)) }))
      .filter(option => option.group.length >= 3).sort((a, b) => anchorDistance(a.anchor) - anchorDistance(b.anchor));
    const selection = options[0];
    if (!selection || available.size < remaining + 3) {
      return;
    }
    const members = [selection.anchor, ...selectLandmarks(selection.group.filter(place => place !== selection.anchor).slice(0, 12))]
      .slice(0, Math.min(5, available.size - remaining));
    groups.push({ anchor: selection.anchor, members });
    for (const place of members) {
      available.delete(place);
    }
  }
  return groups;
}

function fitNearbyTriples(places: readonly AiCandidate[], nearby: Neighborhoods, days: number): WalkingGroup[] | undefined {
  const triples = places.flatMap((anchor) => {
    const neighbors = nearby.get(anchor)!.filter(place => place !== anchor).slice(0, 3);
    return neighbors.flatMap((first, index) => neighbors.slice(index + 1).map(second => ({ anchor, members: [anchor, first, second] })));
  });
  let probes = 0;
  function choose(start: number, selected: readonly WalkingGroup[], used: ReadonlySet<AiCandidate>): WalkingGroup[] | undefined {
    if (selected.length === days) {
      return [...selected];
    }
    for (let index = start; index < triples.length && ++probes <= maximumGroupingProbes; index += 1) {
      const group = triples[index]!;
      if (group.members.some(place => used.has(place))) {
        continue;
      }
      const fitted = choose(index + 1, [...selected, group], new Set([...used, ...group.members]));
      if (fitted) {
        return fitted;
      }
    }
  }
  const groups = choose(0, [], new Set());
  if (!groups) {
    return;
  }
  const available = new Set(places.filter(place => groups.every(group => !group.members.includes(place))));
  return groups.map(({ anchor, members }) => {
    const reserves = nearby.get(anchor)!.filter(place => available.has(place)).slice(0, 2);
    for (const place of reserves) {
      available.delete(place);
    }
    return { anchor, members: [...members, ...reserves] };
  });
}

export function walkingGroups(
  city: CityMatch,
  places: readonly AiCandidate[],
  selectLandmarks: (neighbors: AiCandidate[]) => AiCandidate[],
  days = defaultAiProgramDays,
  minimumDays = days,
) {
  const nearby = new Map(places.map((anchor) => {
    const neighbors = places.map(place => ({ place, distance: distanceBetween(anchor.position, place.position) }))
      .filter(({ distance }) => distance <= groupRadiusKm * 1000).sort((a, b) => a.distance - b.distance).map(({ place }) => place);
    return [anchor, neighbors] as const;
  }));
  let groups: WalkingGroup[] | undefined;
  for (let count = Math.min(days, Math.floor(places.length / 3)); !groups && count >= minimumDays; count -= 1) {
    groups = preferredGroups(city, places, nearby, selectLandmarks, count) ?? fitNearbyTriples(places, nearby, count);
  }
  if (!groups) {
    throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
  }
  const areas: AiArea[] = [];
  const candidates: AiCandidate[] = [];
  for (const { anchor, members } of groups) {
    const center = anchor.position;
    const area = { name: `В районе ${anchor.name.slice(0, 110).trimEnd()}`, center, bounds: clipBounds(city.bounds, boundsAround(center, groupRadiusKm + 0.45)) };
    areas.push(area);
    candidates.push(...members.map(place => ({ ...place, area: area.name })));
  }
  return { areas, candidates };
}
