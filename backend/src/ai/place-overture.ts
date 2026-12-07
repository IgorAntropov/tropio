import { open } from 'node:fs/promises';
import {
  distanceBetween,
  validCoordinate,
} from '../geo/providers/geometry.js';
import type { PlaceIdentity } from './ai-place-details.js';
import {
  placeName,
  placeText,
} from './place-provider-response.js';
import { record } from './preview-providers.js';

const releasePattern = /^\d{4}-\d{2}-\d{2}\.\d+$/u;
const maxExtractBytes = 10 * 1024 * 1024;
const matchRadiusM = 60;
const categories = new Map<string, RegExp>([
  ['arts_centre', /^(?:arts_center|cultural_center|art_center)$/u],
  ['artwork', /^(?:public_art|artwork|sculpture)$/u],
  ['attraction', /^(?:landmark|tourist_attraction)$/u],
  ['cafe', /(?:^|_)(?:cafe|coffee|tea|bakery)(?:_|$)/u],
  ['coffee_shop', /(?:^|_)(?:cafe|coffee|tea|bakery)(?:_|$)/u],
  ['gallery', /^(?:art_gallery|gallery)$/u],
  ['garden', /^(?:garden|botanical_garden|community_garden)$/u],
  ['hotel', /(?:^|_)(?:hotel|lodging|motel|inn|hostel|accommodation)(?:_|$)/u],
  ['memorial', /^(?:memorial|monument|historic_monument)$/u],
  ['monument', /^(?:monument|historic_monument|statue)$/u],
  ['museum', /(?:^|_)museum(?:_|$)/u],
  ['park', /^(?:park|city_park|local_park|public_park|national_park|state_park|regional_park)$/u],
  ['place_of_worship', /(?:^|_)(?:worship|church|cathedral|mosque|synagogue|temple)(?:_|$)/u],
  ['square', /^(?:public_square|square|plaza|town_square)$/u],
  ['theatre', /^(?:theater|theatre|performing_arts_theater)$/u],
  ['viewpoint', /^(?:viewpoint|scenic_overlook|observation_deck)$/u],
]);

function overturePlace(input: unknown) {
  const place = record(input);
  const name = placeText(place?.name, 240);
  const lon = place?.lon;
  const lat = place?.lat;
  if (!name || typeof lon !== 'number' || typeof lat !== 'number' || !validCoordinate({ lon, lat })) {
    return undefined;
  }
  const category = placeText(place?.category, 120);
  const status = place?.status === 'permanently_closed' || place?.status === 'temporarily_closed' ? place.status : undefined;
  return {
    name: placeName(name),
    position: { lon, lat },
    category,
    status,
  };
}

async function loadExtract(path: string) {
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxExtractBytes) {
      return undefined;
    }
    const extract = record(JSON.parse(await file.readFile('utf8')));
    if (typeof extract?.release !== 'string' || !releasePattern.test(extract.release) || !Array.isArray(extract.places)) {
      return undefined;
    }
    const byName = new Map<string, NonNullable<ReturnType<typeof overturePlace>>[]>();
    for (const row of extract.places) {
      const place = overturePlace(row);
      if (place) {
        const baseName = place.name.replace(/ г\. [\p{L}\p{M}-]+$/u, '');
        for (const name of new Set([place.name, baseName])) {
          const group = byName.get(name) ?? [];
          group.push(place);
          byName.set(name, group);
        }
      }
    }
    return { release: extract.release, byName };
  }
  finally {
    await file.close();
  }
}

export class PlaceOverture {
  private readonly extract;

  constructor(path?: string) {
    this.extract = path ? loadExtract(path).catch(() => undefined) : undefined;
  }

  async matches(places: readonly PlaceIdentity[]) {
    const extract = await this.extract;
    return places.map((place) => {
      const candidates = extract?.byName.get(placeName(place.name));
      const category = place.category ? categories.get(place.category) : undefined;
      if (!extract || !candidates || !category) {
        return undefined;
      }
      const matches = candidates.filter(candidate => distanceBetween(candidate.position, place.position) <= matchRadiusM);
      const match = matches.length === 1 ? matches[0] : undefined;
      if (!match?.category || !category.test(match.category)) {
        return undefined;
      }
      return { release: extract.release, ...(match.status ? { status: match.status } : {}) };
    });
  }
}
