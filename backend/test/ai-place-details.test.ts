import {
  mkdtemp,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { AiPlaceDetails } from '../src/ai/ai-place-details.js';
import type { AiSuggestedPlace } from '../src/ai/preview-providers.js';
import type { PoiService } from '../src/geo/pois/poi.service.js';

const cafe: AiSuggestedPlace = {
  id: '9254d732-4cd7-4e29-926d-017ff5228be5',
  category: 'cafe',
  name: 'Чашка',
  position: { lon: 84.945, lat: 56.489 },
  sourceUrl: 'https://www.openstreetmap.org/node/201',
};
const secondPlace = {
  ...cafe,
  id: '8f1ba915-ad1c-40e5-a1fc-e80a4c82075f',
  name: 'Гостиница',
  sourceUrl: 'https://www.openstreetmap.org/way/501',
};

it('matches only a unique nearby public POI and limits OSM to exact signed identities', async () => {
  const poi = {
    poi_id: 'a72e52da-dd8a-458f-8fd5-d7eace5049e8',
    category_id: '3ed6a3f4-d41e-482b-be21-fbab4e1f2003',
    name: ' ЧАШКА ',
    position: { lon: 84.94509, lat: 56.489 },
    media: [],
  };
  const list = vi.fn<PoiService['list']>().mockResolvedValueOnce({ items: [poi], next_cursor: null })
    .mockResolvedValueOnce({ items: [], next_cursor: null });
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    elements: [
      { type: 'node', id: 201, tags: { name: 'Чашка', opening_hours: 'Mo-Su 09:00-20:00', description: 'Кофейня во дворе.' } },
      { type: 'way', id: 501, tags: { name: 'Изменившееся заведение', description: 'Чужое место.' } },
      { type: 'node', id: 202, tags: { name: 'Чашка', opening_hours: '24/7' } },
    ],
  }));
  const details = new AiPlaceDetails({ list }, { fetcher });
  const result = await details.read([cafe, secondPlace], new AbortController().signal);
  expect(result).toStrictEqual([
    {
      id: cafe.id,
      poi_id: poi.poi_id,
      opening_hours: 'Mo-Su 09:00-20:00',
      description: 'Кофейня во дворе.',
      source_url: cafe.sourceUrl,
      checked_at: expect.any(String),
    },
    { id: secondPlace.id },
  ]);
  expect(list).toHaveBeenNthCalledWith(1, null, expect.objectContaining({ scope: 'global' }));
  const [request, options] = fetcher.mock.calls[0]!;
  const url = new URL(String(request));
  expect(url.origin + url.pathname).toBe('https://ovp.dresel.systems/api-as/interpreter');
  expect(url.searchParams.get('data')).toBe('[out:json][timeout:8];(node(201);way(501););out tags;');
  expect(options).toMatchObject({ redirect: 'error' });
  expect(options?.body).toBeUndefined();
});

it('omits ambiguous public places and never fetches a source on another origin', async () => {
  const list = vi.fn<PoiService['list']>().mockResolvedValue({
    items: ['a72e52da-dd8a-458f-8fd5-d7eace5049e8', 'ea65fad5-ab08-4124-befe-74c18909292c'].map(poi_id => ({
      poi_id,
      category_id: '3ed6a3f4-d41e-482b-be21-fbab4e1f2003',
      name: cafe.name,
      position: cafe.position,
      media: [],
    })),
    next_cursor: null,
  });
  const fetcher = vi.fn<typeof fetch>();
  const details = new AiPlaceDetails({ list }, { fetcher });
  expect(await details.read([{ ...cafe, sourceUrl: 'https://www.openstreetmap.org.example.net/node/201' }], new AbortController().signal))
    .toStrictEqual([{ id: cafe.id }]);
  expect(fetcher).not.toHaveBeenCalled();
});

it('falls back to the global extract when the Asian endpoint is unavailable', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 504 }))
    .mockResolvedValueOnce(Response.json({
      elements: [{ id: 201, type: 'node', tags: { name: cafe.name, opening_hours: '24/7' } }],
    }));
  const details = new AiPlaceDetails(undefined, { fetcher });
  const [place] = await details.read([cafe], new AbortController().signal);
  expect(place?.opening_hours).toBe('24/7');
  const urls = fetcher.mock.calls.map(([url]) => new URL(String(url)));
  expect(urls.map(url => url.origin + url.pathname)).toEqual([
    'https://ovp.dresel.systems/api-as/interpreter',
    'https://maps.vk.com/osm/tools/overpass/api/interpreter',
  ]);
  expect(urls[0]?.searchParams.get('data')).toBe(urls[1]?.searchParams.get('data'));
});

it('accepts only assigned Commons images with license and links to the original author and file', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
    elements: [{ id: 201, type: 'node', tags: { name: cafe.name, wikimedia_commons: 'File:Chashka.png', image: 'https://example.net/fake.jpg' } }],
  })).mockResolvedValueOnce(Response.json({
    query: {
      pages: [{
        title: 'File:Chashka.png',
        imageinfo: [{
          mime: 'image/png',
          thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/0/00/Chashka.png/640px-Chashka.png',
          extmetadata: {
            Artist: { value: '<a href="https://commons.wikimedia.org/wiki/User:Author">Автор</a>' },
            LicenseShortName: { value: 'CC BY-SA 4.0' },
            LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' },
          },
        }],
      }],
    },
  }));
  const details = new AiPlaceDetails(undefined, { fetcher });
  const signal = new AbortController().signal;
  const [result] = await details.read([cafe], signal);
  expect(result?.photos).toStrictEqual([{
    url: 'https://upload.wikimedia.org/wikipedia/commons/thumb/0/00/Chashka.png/640px-Chashka.png',
    source_url: 'https://commons.wikimedia.org/wiki/File:Chashka.png',
    credit: 'Автор · CC BY-SA 4.0',
  }]);
  expect(String(fetcher.mock.calls[1]?.[0])).toMatch(/^https:\/\/commons\.wikimedia\.org\/w\/api\.php\?/u);
  const [repeated] = await details.read([cafe], signal);
  expect(repeated?.photos).toStrictEqual(result?.photos);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('uses only one close Overture match and preserves the release and reported closure', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tropio-overture-'));
  try {
    const path = join(directory, 'places.json');
    const { lon, lat } = cafe.position;
    const match = {
      name: 'ЧАШКА г. Томска',
      lon,
      lat,
      category: 'coffee_shop',
      status: 'temporarily_closed',
    };
    const hotel = { ...match, name: secondPlace.name, category: 'hotel' };
    await writeFile(path, JSON.stringify({
      release: '2026-11-18.0',
      places: [match, { ...match, lat: lat + 0.02 }, hotel, { ...hotel, lat: lat + 0.0001 }],
    }));
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ elements: [] }));
    const details = new AiPlaceDetails(undefined, { fetcher, overturePath: path });
    const signal = new AbortController().signal;
    expect(await details.read([cafe, { ...secondPlace, category: 'hotel' }], signal)).toStrictEqual([
      { id: cafe.id, overture_match: { release: '2026-11-18.0', status: 'temporarily_closed' } },
      { id: secondPlace.id },
    ]);
    expect(await details.read([{ ...cafe, category: 'hotel' }], signal)).toStrictEqual([{ id: cafe.id }]);
    expect(fetcher.mock.calls.every(([url]) => !String(url).includes('overturemaps'))).toBe(true);
  }
  finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('matches a Wikidata item by a nearby named article and reads only linked licensed Commons photos', async () => {
  const church = { ...cafe, name: 'Воскресенская церковь', category: 'place_of_worship' };
  const page = {
    ns: 0,
    title: church.name + ' (Томск)',
    pageprops: { wikibase_item: 'Q4126189' },
    coordinates: [{ ...church.position, globe: 'earth', primary: true }],
  };
  const statement = (value: string) => ({ rank: 'normal', mainsnak: { datavalue: { value } } });
  const image = (title: string, license: string) => ({
    title,
    imageinfo: [{
      mime: 'image/jpeg',
      thumburl: 'https://upload.wikimedia.org/wikipedia/commons/0/00/Church.jpg?utm_campaign=imageinfo',
      extmetadata: {
        Artist: { value: 'Автор фото' },
        LicenseShortName: { value: 'CC BY-SA 4.0' },
        LicenseUrl: { value: license },
      },
    }],
  });
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ elements: [{ id: 201, type: 'node', tags: { name: church.name } }] }))
    .mockResolvedValueOnce(Response.json({
      query: { pages: [page, { ...page, title: 'Воскресенская гора', pageprops: { wikibase_item: 'Q1234' } }] },
    }))
    .mockResolvedValueOnce(Response.json({
      entities: {
        Q4126189: {
          id: 'Q4126189',
          descriptions: { ru: { value: 'Православный храм в Томске' } },
          claims: { P18: [statement('Church.jpg'), statement('Bad license.jpg')] },
        },
      },
    }))
    .mockResolvedValueOnce(Response.json({
      query: { pages: [image('File:Church.jpg', 'https://creativecommons.org/licenses/by-sa/4.0'), image('File:Bad license.jpg', 'https://example.net')] },
    }));
  const details = new AiPlaceDetails(undefined, { fetcher });
  const signal = new AbortController().signal;
  const [place] = await details.read([church], signal);
  expect(place?.description).toBe('Православный храм в Томске');
  expect(place?.description_source_url).toBe('https://www.wikidata.org/wiki/Q4126189');
  expect(place?.photos).toStrictEqual([{
    url: 'https://upload.wikimedia.org/wikipedia/commons/0/00/Church.jpg',
    source_url: 'https://commons.wikimedia.org/wiki/File:Church.jpg',
    credit: 'Автор фото · CC BY-SA 4.0',
  }]);
  expect((await details.read([church], signal))[0]).toStrictEqual(place);
  expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).hostname)).toEqual([
    'ovp.dresel.systems', 'ru.wikipedia.org', 'www.wikidata.org', 'commons.wikimedia.org',
  ]);
});
