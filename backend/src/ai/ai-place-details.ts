import type { PoiService } from '../geo/pois/poi.service.js';
import { distanceBetween } from '../geo/providers/geometry.js';
import { PlaceOpenData } from './place-open-data.js';
import { PlaceOverture } from './place-overture.js';
import { placeName } from './place-provider-response.js';
import type { AiCandidate } from './preview-providers.js';

export type PlaceIdentity = Pick<AiCandidate, 'id' | 'name' | 'position' | 'sourceUrl'> & { category?: string };

interface PlaceDetailsOptions {
  overturePath?: string;
  fetcher?: typeof fetch;
}

const publicPoiRadiusM = 60;
const approximateMetersPerDegree = 111_000;

async function findPublicPoi(geo: Pick<PoiService, 'list'>, { position, name }: PlaceIdentity) {
  const { lat, lon } = position;
  const latitudeMargin = publicPoiRadiusM / approximateMetersPerDegree;
  const longitudeMargin = latitudeMargin / Math.max(0.001, Math.cos(lat * Math.PI / 180));
  const result = await geo.list(null, {
    scope: 'global',
    limit: 25,
    bbox: [
      Math.max(-180, lon - longitudeMargin),
      Math.max(-90, lat - latitudeMargin),
      Math.min(180, lon + longitudeMargin),
      Math.min(90, lat + latitudeMargin),
    ],
  });
  if (result.next_cursor) {
    return undefined;
  }
  const normalized = placeName(name);
  const matches = result.items.filter(poi => placeName(poi.name) === normalized && distanceBetween(poi.position, position) <= publicPoiRadiusM);
  return matches.length === 1 ? matches[0]?.poi_id : undefined;
}

export class AiPlaceDetails {
  private readonly osm: PlaceOpenData;
  private readonly overture: PlaceOverture;

  constructor(private readonly geo?: Pick<PoiService, 'list'>, options: PlaceDetailsOptions = {}) {
    this.osm = new PlaceOpenData(options.fetcher ?? fetch);
    this.overture = new PlaceOverture(options.overturePath);
  }

  async read(places: readonly PlaceIdentity[], clientSignal: AbortSignal) {
    const signal = AbortSignal.any([clientSignal, AbortSignal.timeout(15_000)]);
    signal.throwIfAborted();
    const publicPlaces = Promise.all(places.map(place => this.geo && findPublicPoi(this.geo, place).catch(() => undefined)));
    const overture = this.overture.matches(places);
    const tags = await this.osm.tags(places, signal);
    const wikiIds = tags.map(tag => tag?.wikidata);
    if (places.length === 1 && !wikiIds[0]) {
      wikiIds[0] = await this.osm.nearbyWikidata(places[0]!, signal);
    }
    const wiki = await this.osm.wikidata(wikiIds.flatMap(id => id ?? []), signal);
    const files = tags.map((tag, index) => {
      const wikidataId = wikiIds[index];
      const wikiFiles = wikidataId ? wiki.get(wikidataId)?.files : undefined;
      return [...new Set([...(tag?.file ? [tag.file] : []), ...(wikiFiles ?? [])])].slice(0, 3);
    });
    const photos = await this.osm.photos(files.flat(), signal);
    const [poiIds, matches] = await Promise.all([publicPlaces, overture]);
    return places.map(({ id }, index) => {
      const tag = tags[index];
      const poiId = poiIds[index];
      const verified = matches[index];
      const wikidataId = wikiIds[index];
      const wikiDescription = wikidataId ? wiki.get(wikidataId)?.description : undefined;
      const description = wikiDescription ?? tag?.description;
      const pictures = files[index]!.flatMap(file => photos.get(file) ?? []);
      return {
        id,
        ...(poiId ? { poi_id: poiId } : {}),
        ...(verified ? { overture_match: verified } : {}),
        ...(description ? { description } : {}),
        ...(wikiDescription ? { description_source_url: `https://www.wikidata.org/wiki/${wikidataId}` } : {}),
        ...(tag?.openingHours ? { opening_hours: tag.openingHours } : {}),
        ...(pictures.length ? { photos: pictures } : {}),
        ...(tag && (tag.openingHours || tag.description || (tag.file && photos.has(tag.file)))
          ? { source_url: tag.sourceUrl, checked_at: new Date(tag.checkedAt).toISOString() }
          : {}),
      };
    });
  }
}
