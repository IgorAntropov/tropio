import {
  distanceBetween,
  validCoordinate,
} from '../geo/providers/geometry.js';
import type { PlaceIdentity } from './ai-place-details.js';
import {
  placeName,
  placeText,
  readPlaceJson,
} from './place-provider-response.js';
import { record } from './preview-providers.js';

export interface PlacePhoto {
  url: string;
  source_url: string;
  credit: string;
}

interface OsmSource {
  type: string;
  id: number;
  url: string;
}

interface CachedTags {
  tags?: Record<string, unknown>;
  checkedAt: number;
}

interface CachedPhoto {
  photo?: PlacePhoto;
  checkedAt: number;
}

interface WikiDetails {
  description?: string;
  files: string[];
}

const overpassUrl = 'https://maps.vk.com/osm/tools/overpass/api/interpreter';
const asiaOverpassUrl = 'https://ovp.dresel.systems/api-as/interpreter';
const commonsUrl = 'https://commons.wikimedia.org/w/api.php';
const wikidataUrl = 'https://www.wikidata.org/w/api.php';
const wikipediaUrl = 'https://ru.wikipedia.org/w/api.php';
const wikidataId = /^Q[1-9]\d{0,14}$/u;
const landmarkCategories = new Set(['artwork', 'attraction', 'garden', 'gallery', 'memorial', 'monument', 'museum', 'park', 'place_of_worship', 'square', 'theatre', 'viewpoint']);
const wikiMatchRadiusM = 60;
const openStreetMapRef = /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/([1-9]\d{0,15})$/u;
const osmCacheTtlMs = 60 * 60 * 1000;
const commonsCacheTtlMs = 15 * 60 * 1000;
const publicCacheSize = 192;
const maxOsmRequests = 4;
const maxCommonsRequests = 4;
const overpassTimeoutMs = 12_500;
const regionalOverpassTimeoutMs = 3200;
const overpassQueryTimeoutSeconds = 8;
const licensedCommons = /^https?:\/\/creativecommons\.org\/(?:licenses\/(?:by|by-sa)\/(?:2\.0|2\.5|3\.0|4\.0)|publicdomain\/(?:zero|mark)\/1\.0)\/?$/u;
const commonsAsset = /^\/wikipedia\/commons\/(?:[a-f0-9]\/[a-f0-9]{2}\/[^/]+|thumb\/[a-f0-9]\/[a-f0-9]{2}\/[^/]+\/[^/]+)$/u;

function osmSource(url: string): OsmSource | undefined {
  const match = openStreetMapRef.exec(url);
  if (!match) {
    return undefined;
  }
  const id = Number(match[2]);
  return Number.isSafeInteger(id) ? { type: match[1]!, id, url } : undefined;
}

function commonsFile(value: unknown): string | undefined {
  const file = placeText(value, 245)?.replace(/_/gu, ' ');
  const name = file && /^file:([^/#|?]+\.(?:png|jpe?g|webp))$/iu.exec(file)?.[1]?.trim();
  return name ? `File:${name[0]!.toUpperCase()}${name.slice(1)}` : undefined;
}

function photoCredit(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2000) {
    return undefined;
  }
  return placeText(value.replace(/<[^>]*>/gu, '').replace(/&(?:amp|nbsp);/gu, entity => entity === '&amp;' ? '&' : ' '), 190);
}

function commonsPhoto(page: Record<string, unknown>, title: string): PlacePhoto | undefined {
  const info = Array.isArray(page.imageinfo) ? record(page.imageinfo[0]) : undefined;
  const metadata = record(info?.extmetadata);
  const license = placeText(record(metadata?.LicenseShortName)?.value, 40);
  const licenseUrl = record(metadata?.LicenseUrl)?.value;
  const author = photoCredit(record(metadata?.Artist)?.value);
  const thumb = typeof info?.thumburl === 'string' && URL.canParse(info.thumburl) ? new URL(info.thumburl) : undefined;
  if (!license || typeof licenseUrl !== 'string' || !licensedCommons.test(licenseUrl) || !author
    || !thumb || thumb.origin !== 'https://upload.wikimedia.org' || thumb.username || thumb.password
    || !commonsAsset.test(thumb.pathname) || !['image/png', 'image/jpeg', 'image/webp'].includes(String(info?.mime))) {
    return undefined;
  }
  return {
    url: thumb.origin + thumb.pathname,
    source_url: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(title.slice(5).replace(/ /gu, '_'))}`,
    credit: `${author} · ${license}`,
  };
}

function wikiDetails(entity: Record<string, unknown>): WikiDetails {
  const description = placeText(record(record(entity.descriptions)?.ru)?.value, 1200);
  const claims = record(entity.claims)?.P18;
  const photos = Array.isArray(claims)
    ? claims.flatMap((claim) => {
        const statement = record(claim);
        const value = record(record(statement?.mainsnak)?.datavalue)?.value;
        const file = statement?.rank !== 'deprecated' && typeof value === 'string' && commonsFile(`File:${value}`);
        return file ? [file] : [];
      })
    : [];
  return { description, files: [...new Set(photos)].slice(0, 3) };
}

export class PlaceOpenData {
  private readonly osmCache = new Map<string, CachedTags>();
  private readonly commonsCache = new Map<string, CachedPhoto>();
  private readonly wikiCache = new Map<string, { checkedAt: number; details?: WikiDetails }>();
  private readonly wikiMatchCache = new Map<string, { checkedAt: number; id?: string }>();
  private osmRequests = 0;
  private commonsRequests = 0;
  private wikiRequests = 0;
  private wikiMatchRequests = 0;

  constructor(private readonly fetcher: typeof fetch) {}

  async tags(places: readonly PlaceIdentity[], signal: AbortSignal) {
    const sources = [...new Set(places.map(place => place.sourceUrl))].flatMap(url => osmSource(url) ?? []);
    const now = Date.now();
    const needed = sources.filter(({ url }) => now - (this.osmCache.get(url)?.checkedAt ?? -Infinity) >= osmCacheTtlMs);
    if (needed.length && this.osmRequests < maxOsmRequests) {
      const useAsiaExtract = places.every(({ position }) => position.lon >= 60 && position.lat >= -12);
      await this.fetchTags(needed, signal, useAsiaExtract);
    }

    return places.map((place) => {
      const cached = this.osmCache.get(place.sourceUrl);
      const tags = cached?.tags;
      const name = placeName(place.name);
      if (!tags || now - cached.checkedAt >= osmCacheTtlMs || !Object.entries(tags).some(([key, value]) =>
        (key === 'name' || /^name:[a-z-]+$/u.test(key)) && typeof value === 'string' && placeName(value) === name)) {
        return undefined;
      }
      const { access, fee, charge } = tags;
      const publicAccess = access === undefined || access === 'yes' || access === 'permissive' || access === 'designated';
      const hasAdmissionVariants = Object.keys(tags).some(key => /^(?:fee:|charge:|access:conditional$)/u.test(key));
      return {
        checkedAt: cached.checkedAt,
        admission: publicAccess && !hasAdmissionVariants ? { fee, charge } : undefined,
        description: placeText(tags['description:ru'], 1200) ?? placeText(tags.description, 1200),
        openingHours: placeText(tags.opening_hours, 500),
        file: commonsFile(tags.wikimedia_commons) ?? commonsFile(tags.image),
        wikidata: typeof tags.wikidata === 'string' && wikidataId.test(tags.wikidata) ? tags.wikidata : undefined,
        sourceUrl: place.sourceUrl,
      };
    });
  }

  async wikidata(ids: readonly string[], signal: AbortSignal) {
    const now = Date.now();
    const requested = [...new Set(ids)];
    const needed = requested.filter(id => now - (this.wikiCache.get(id)?.checkedAt ?? -Infinity) >= osmCacheTtlMs);
    if (needed.length && this.wikiRequests < maxCommonsRequests && !signal.aborted) {
      this.wikiRequests++;
      try {
        const url = new URL(wikidataUrl);
        url.search = new URLSearchParams({
          action: 'wbgetentities',
          ids: needed.join('|'),
          props: 'descriptions|claims',
          languages: 'ru',
          format: 'json',
        }).toString();
        const data = await readPlaceJson(this.fetcher, url, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(2400)]),
        }).catch(() => undefined);
        const entities = record(data?.entities);
        if (entities) {
          for (const id of needed) {
            const entity = record(entities[id]);
            this.wikiCache.delete(id);
            this.wikiCache.set(id, { checkedAt: now, details: entity?.id === id && !Object.hasOwn(entity, 'missing') ? wikiDetails(entity) : undefined });
          }
          while (this.wikiCache.size > publicCacheSize) {
            this.wikiCache.delete(this.wikiCache.keys().next().value!);
          }
        }
      }
      finally {
        this.wikiRequests--;
      }
    }
    return new Map(requested.flatMap((id) => {
      const cached = this.wikiCache.get(id);
      return cached?.details && now - cached.checkedAt < osmCacheTtlMs ? [[id, cached.details] as const] : [];
    }));
  }

  async nearbyWikidata(place: PlaceIdentity, signal: AbortSignal) {
    if (!place.category || !landmarkCategories.has(place.category) || !osmSource(place.sourceUrl)) {
      return undefined;
    }
    const name = placeName(place.name);
    const { lat, lon } = place.position;
    const key = `${place.sourceUrl}:${name}:${lat}:${lon}`;
    const now = Date.now();
    const cached = this.wikiMatchCache.get(key);
    if (cached && now - cached.checkedAt < osmCacheTtlMs) {
      return cached.id;
    }
    if (this.wikiMatchRequests >= maxCommonsRequests || signal.aborted) {
      return undefined;
    }
    const url = new URL(wikipediaUrl);
    url.search = new URLSearchParams({
      action: 'query',
      generator: 'geosearch',
      ggscoord: `${lat}|${lon}`,
      ggslimit: '20',
      ggsradius: '100',
      prop: 'coordinates|pageprops',
      ppprop: 'wikibase_item|disambiguation',
      format: 'json',
      formatversion: '2',
    }).toString();
    this.wikiMatchRequests++;
    try {
      const data = await readPlaceJson(this.fetcher, url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(2400)]),
      }).catch(() => undefined);
      if (!data || data.continue || data.error) {
        return undefined;
      }
      const pages = record(data.query)?.pages ?? [];
      if (!Array.isArray(pages)) {
        return undefined;
      }
      const matches = pages.flatMap((entry) => {
        const page = record(entry);
        const properties = record(page?.pageprops);
        const id = properties?.wikibase_item;
        const title = placeText(page?.title, 240);
        const coordinates = Array.isArray(page?.coordinates) ? record(page.coordinates[0]) : undefined;
        if (typeof id !== 'string' || !wikidataId.test(id) || !title || page?.ns !== 0 || !properties
          || Object.hasOwn(properties, 'disambiguation') || coordinates?.primary !== true || coordinates.globe !== 'earth'
          || typeof coordinates.lat !== 'number' || typeof coordinates.lon !== 'number') {
          return [];
        }
        const point = { lat: coordinates.lat, lon: coordinates.lon };
        const titleBase = title.replace(/ \([^()]+\)$/u, '');
        const matchesName = placeName(title) === name || placeName(titleBase) === name;
        return matchesName && validCoordinate(point) && distanceBetween(point, place.position) <= wikiMatchRadiusM ? [id] : [];
      });
      const id = matches.length === 1 ? matches[0] : undefined;
      this.wikiMatchCache.delete(key);
      this.wikiMatchCache.set(key, { checkedAt: now, id });
      while (this.wikiMatchCache.size > publicCacheSize) {
        this.wikiMatchCache.delete(this.wikiMatchCache.keys().next().value!);
      }
      return id;
    }
    finally {
      this.wikiMatchRequests--;
    }
  }

  private async overpass(endpoint: string, sources: readonly OsmSource[], signal: AbortSignal, timeoutMs: number) {
    const query = sources.map(({ type, id }) => `${type}(${id});`).join('');
    const url = new URL(endpoint);
    url.searchParams.set('data', `[out:json][timeout:${overpassQueryTimeoutSeconds}];(${query});out tags;`);
    const result = await readPlaceJson(this.fetcher, url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    }).catch(() => undefined);
    return Array.isArray(result?.elements) && !result.remark ? result.elements.map(record) : undefined;
  }

  private async fetchTags(sources: readonly OsmSource[], signal: AbortSignal, useAsiaExtract: boolean) {
    this.osmRequests++;
    try {
      const regional = useAsiaExtract ? await this.overpass(asiaOverpassUrl, sources, signal, regionalOverpassTimeoutMs) : undefined;
      const unresolved = regional
        ? sources.filter(({ type, id }) => !regional.some(candidate => candidate?.type === type && candidate.id === id))
        : sources;
      const global = unresolved.length && !signal.aborted
        ? await this.overpass(overpassUrl, unresolved, signal, overpassTimeoutMs)
        : undefined;
      const elements = [...(regional ?? []), ...(global ?? [])];
      const checkedAt = Date.now();
      for (const { type, id, url } of sources) {
        const element = elements.find(candidate => candidate?.type === type && candidate.id === id);
        if (element || global) {
          this.osmCache.delete(url);
          this.osmCache.set(url, { checkedAt, tags: record(element?.tags) });
        }
      }
      while (this.osmCache.size > publicCacheSize) {
        this.osmCache.delete(this.osmCache.keys().next().value!);
      }
    }
    finally {
      this.osmRequests--;
    }
  }

  async photos(files: readonly string[], signal: AbortSignal) {
    const now = Date.now();
    const requested = [...new Set(files)];
    const needed = requested.filter(file => now - (this.commonsCache.get(file)?.checkedAt ?? -Infinity) >= commonsCacheTtlMs);
    if (needed.length && this.commonsRequests < maxCommonsRequests && !signal.aborted) {
      await this.fetchPhotos(needed, signal).catch(() => undefined);
    }
    return new Map(requested.flatMap((file) => {
      const cached = this.commonsCache.get(file);
      return cached?.photo && now - cached.checkedAt < commonsCacheTtlMs ? [[file, cached.photo] as const] : [];
    }));
  }

  private async fetchPhotos(files: readonly string[], signal: AbortSignal) {
    const url = new URL(commonsUrl);
    url.search = new URLSearchParams({
      action: 'query',
      format: 'json',
      formatversion: '2',
      titles: files.join('|'),
      prop: 'imageinfo',
      iiprop: 'url|mime|extmetadata',
      iiurlwidth: '640',
      iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl',
    }).toString();
    this.commonsRequests++;
    try {
      const result = await readPlaceJson(this.fetcher, url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
      });
      const pages = record(result?.query)?.pages;
      if (!Array.isArray(pages)) {
        return;
      }
      const checkedAt = Date.now();
      const entries = pages.map(record);
      for (const file of files) {
        const page = entries.find(entry => commonsFile(entry?.title) === file);
        this.commonsCache.delete(file);
        this.commonsCache.set(file, { checkedAt, photo: page ? commonsPhoto(page, file) : undefined });
      }
      while (this.commonsCache.size > publicCacheSize) {
        this.commonsCache.delete(this.commonsCache.keys().next().value!);
      }
    }
    finally {
      this.commonsRequests--;
    }
  }
}
