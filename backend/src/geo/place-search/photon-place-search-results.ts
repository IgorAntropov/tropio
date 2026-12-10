import { validCoordinate } from '../providers/geometry.js';
import type { LonLat } from '../providers/geometry.js';

export type PlaceSearchType = 'address' | 'street' | 'settlement' | 'natural' | 'business' | 'transport' | 'other';

export interface ExternalPlaceSearchResult {
  kind: 'external';
  source: 'osm';
  osm_ref: { object_type: 'node' | 'way' | 'relation'; object_id: string };
  result_key: string;
  house_number?: string;
  name: string;
  place_type: PlaceSearchType;
  category_label: string;
  position: LonLat;
  address?: string;
  region?: string;
}

type PlaceIntent = 'mountain' | 'restaurant' | 'street';
interface SearchQuery {
  text: string;
  intent?: PlaceIntent;
  address?: { context: string; house: string };
}
interface Candidate {
  item: ExternalPlaceSearchResult;
  exactAddress: boolean;
  specificity: number;
}

type Category = readonly [PlaceSearchType, string];

const objectTypes = new Map<string, ExternalPlaceSearchResult['osm_ref']['object_type']>([
  ['N', 'node'], ['W', 'way'], ['R', 'relation'],
]);
const categoryByTag = new Map<string, Category>([
  ['natural:peak', ['natural', 'Вершина']],
  ['natural:volcano', ['natural', 'Вулкан']],
  ['place:village', ['settlement', 'Село']],
  ['place:city', ['settlement', 'Город']],
  ['amenity:restaurant', ['business', 'Ресторан']],
  ['amenity:cafe', ['business', 'Кафе']],
  ['highway:bus_stop', ['transport', 'Остановка']],
  ['railway:station', ['transport', 'Станция']],
  ['railway:halt', ['transport', 'Остановка']],
]);
const streetTypes = new Map([
  ['ул', 'улица'], ['улица', 'улица'],
  ['пр', 'проспект'], ['проспект', 'проспект'],
  ['пер', 'переулок'], ['переулок', 'переулок'],
  ['пл', 'площадь'], ['площадь', 'площадь'],
  ['наб', 'набережная'], ['набережная', 'набережная'],
  ['ш', 'шоссе'], ['шоссе', 'шоссе'],
]);
const tagsByIntent: Record<Exclude<PlaceIntent, 'street'>, readonly string[]> = {
  mountain: ['natural:peak', 'natural:volcano'],
  restaurant: ['amenity:cafe', 'amenity:restaurant'],
};

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function text(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 240) {
    return undefined;
  }
  return value.replace(/[\p{Cc}\s]+/gu, ' ').trim() || undefined;
}

function normalizeText(value: string) {
  return value.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function normalizeHouse(value = '') {
  return value.normalize('NFKC').toLowerCase().replace(/[.\s]+/gu, '').replace(/корп(?:ус)?(?=[\p{L}\p{N}])/gu, 'к');
}

export function photonSearchQuery(query: string): SearchQuery {
  const qualifier = /^(гора|кафе|ресторан|улица|проспект)[\s,]+(.+)$/iu.exec(query);
  const search = query.replace(/[,.!?;]+$/gu, '').trimEnd();
  const address = /(?:^|[\s,])(\d[\p{N}\p{L}]*(?:\s*[/-]\s*[\p{N}\p{L}]+)?(?:\s*(?:корпус|корп\.?|к\.?)\s*[\p{N}\p{L}]+)?)$/iu.exec(search);
  if (qualifier) {
    const type = qualifier[1]!.toLowerCase();
    const name = qualifier[2]!.trim();
    if (name.length >= 2 && type === 'гора') {
      return { text: name, intent: 'mountain' };
    }
    if (name.length >= 2 && (type === 'кафе' || type === 'ресторан')) {
      return { text: name, intent: 'restaurant' };
    }
    if (name.length >= 2 && !/\p{N}/u.test(name)) {
      return { text: name, intent: 'street' };
    }
  }
  return {
    text: query,
    ...(address && { address: { context: normalizeText(search.slice(0, address.index)), house: normalizeHouse(address[1]) } }),
  };
}

export function photonSearchFilters(query: SearchQuery, params: URLSearchParams) {
  if (query.intent === 'street') {
    params.set('layer', 'street');
  }
  else if (query.intent) {
    params.set('include', tagsByIntent[query.intent].map(tag => `osm.${tag.replace(':', '.')}`).join(','));
  }
}

function osmIdentifier(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
  return typeof value === 'string' && /^[1-9]\d{0,18}$/u.test(value) ? value : undefined;
}

function positionOf(value: unknown): LonLat | undefined {
  const geometry = record(value);
  if (geometry?.type !== 'Point' || !Array.isArray(geometry.coordinates)) {
    return undefined;
  }
  const [lon, lat] = geometry.coordinates as unknown[];
  return typeof lon === 'number' && typeof lat === 'number' && validCoordinate({ lon, lat }) ? { lon, lat } : undefined;
}

function classification(key: string, value: string, layer: unknown, house?: string): Category {
  const category = categoryByTag.get(`${key}:${value}`);
  if (category) {
    return category;
  }
  if (key === 'natural') {
    return ['natural', 'Природный объект'];
  }
  if (layer === 'street') {
    return ['street', 'Улица'];
  }
  if (key === 'railway' || key === 'aeroway' || key === 'public_transport') {
    return ['transport', 'Транспорт'];
  }
  if (key === 'shop' || key === 'office' || key === 'craft' || key === 'tourism' || key === 'amenity') {
    return ['business', 'Организация'];
  }
  if (key === 'place' || layer === 'city' || layer === 'locality' || layer === 'district') {
    return ['settlement', 'Местность'];
  }
  if (layer === 'house' && house) {
    return ['address', 'Адрес'];
  }
  return ['other', 'Место'];
}

function fitsIntent(intent: PlaceIntent | undefined, tag: string, layer: unknown): boolean {
  if (!intent) {
    return true;
  }
  return intent === 'street' ? layer === 'street' : tagsByIntent[intent].includes(tag);
}

function matchesAddress(address: SearchQuery['address'], city?: string, street?: string, house?: string): boolean {
  if (!address || !city || !street || !house || address.house !== normalizeHouse(house)) {
    return false;
  }
  const tokens = address.context.split(' ');
  const cityTokens = normalizeText(city);
  const candidateStreet = normalizeText(street).split(' ');
  const streetName = candidateStreet.filter(token => !streetTypes.has(token)).join(' ');
  const wantedType = tokens.map(token => streetTypes.get(token)).find(Boolean);
  const candidateType = candidateStreet.map(token => streetTypes.get(token)).find(Boolean);
  const context = tokens.filter(token => !streetTypes.has(token)).join(' ');
  return Boolean(cityTokens && streetName && (!wantedType || !candidateType || wantedType === candidateType)
    && (context === `${cityTokens} ${streetName}` || context === `${streetName} ${cityTokens}`));
}

function resultKey({ object_type, object_id }: ExternalPlaceSearchResult['osm_ref'], house?: string) {
  return JSON.stringify([object_type, object_id, normalizeHouse(house)]);
}

function candidate(feature: unknown, query: SearchQuery): Candidate | undefined {
  const row = record(feature);
  const properties = record(row?.properties);
  const position = positionOf(row?.geometry);
  if (row?.type !== 'Feature' || !properties || !position) {
    return undefined;
  }
  const object_type = typeof properties.osm_type === 'string' ? objectTypes.get(properties.osm_type) : undefined;
  const object_id = osmIdentifier(properties.osm_id);
  if (!object_type || !object_id) {
    return undefined;
  }
  const key = text(properties.osm_key) ?? '';
  const value = text(properties.osm_value) ?? '';
  const tag = `${key}:${value}`;
  if (!fitsIntent(query.intent, tag, properties.type)) {
    return undefined;
  }
  const street = text(properties.street);
  const rawHouse = text(properties.housenumber);
  const house = normalizeHouse(rawHouse) ? rawHouse : undefined;
  const city = text(properties.city);
  const streetAddress = [street, house].filter(Boolean).join(' ');
  const name = text(properties.name) || streetAddress;
  if (!name) {
    return undefined;
  }
  const address = streetAddress ? [city, streetAddress].filter(Boolean).join(', ') : undefined;
  const region = text(properties.state) ?? city ?? text(properties.county) ?? text(properties.country);
  const [place_type, category_label] = classification(key, value, properties.type, house);
  const osm_ref = { object_type, object_id };
  return {
    item: {
      kind: 'external',
      source: 'osm',
      osm_ref,
      result_key: resultKey(osm_ref, house),
      ...(house && { house_number: house }),
      name,
      place_type,
      category_label,
      position,
      ...(address && { address }),
      ...(region && { region }),
    },
    exactAddress: matchesAddress(query.address, city, street, house),
    specificity: categoryByTag.has(tag) ? 2 : key ? 1 : 0,
  };
}

export function photonCandidates(value: unknown, query: SearchQuery, limit: number): Candidate[] {
  const envelope = record(value);
  if (envelope?.type !== 'FeatureCollection' || !Array.isArray(envelope.features)) {
    throw new Error('Invalid Photon feature collection');
  }
  return (envelope.features as unknown[]).slice(0, limit).flatMap(feature => candidate(feature, query) ?? []);
}

function takeCandidate(queue: Iterator<Candidate>, available: Map<string, Candidate>) {
  for (let next = queue.next(); !next.done; next = queue.next()) {
    const key = next.value.item.result_key;
    const candidate = available.get(key);
    if (candidate) {
      available.delete(key);
      return candidate.item;
    }
  }
  return undefined;
}

export function rankPhotonCandidates(general: Candidate[], local: Candidate[], limit: number): ExternalPlaceSearchResult[] {
  const available = new Map<string, Candidate>();
  for (const candidate of general.concat(local)) {
    const key = candidate.item.result_key;
    const earlier = available.get(key);
    if (!earlier || (candidate.exactAddress && !earlier.exactAddress)
      || (candidate.exactAddress === earlier.exactAddress && candidate.specificity > earlier.specificity)) {
      available.set(key, candidate);
    }
  }
  const ranked: ExternalPlaceSearchResult[] = [];
  for (const { item } of available.values()) {
    if (item.house_number) {
      available.delete(resultKey(item.osm_ref));
    }
  }
  for (const [key, candidate] of available) {
    if (candidate.exactAddress) {
      ranked.push(candidate.item);
      available.delete(key);
    }
  }
  const queues = [general.values(), local.values()];
  while (available.size > 0 && ranked.length < limit) {
    for (const queue of queues) {
      const item = takeCandidate(queue, available);
      if (item) {
        ranked.push(item);
      }
    }
  }
  return ranked.slice(0, limit);
}
