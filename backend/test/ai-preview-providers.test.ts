import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  resolvePhotonCity,
  walkingGroups,
} from '../src/ai/open-destination.js';
import { ConfiguredAiPreviewProviders } from '../src/ai/preview-providers.js';

const signal = new AbortController().signal;
const photonUrl = 'https://photon.example/api/';

function feature(lon: number, lat: number, values: Record<string, unknown> = {}) {
  return {
    properties: {
      name: 'Музей',
      city: 'Томск',
      osm_id: 123,
      osm_type: 'N',
      osm_key: 'tourism',
      osm_value: 'museum',
      ...values,
    },
    geometry: { type: 'Point', coordinates: [lon, lat] },
  };
}

function destination(name: string, country: string, countrycode: string, region: string, lon: number, lat: number) {
  return feature(lon, lat, {
    name,
    country,
    countrycode,
    state: region,
    city: undefined,
    type: 'city',
    osm_key: 'place',
    osm_value: 'city',
    osm_id: Math.round((lon + 180) * 100_000) * 10_000_000 + Math.round((lat + 90) * 100_000),
  });
}

describe('AI preview provider adapters', () => {
  it('forms up to five program days from distinct verified places and can return fewer before a timed transfer', async () => {
    const lon = 14.42;
    const lat = 50.09;
    const places = Array.from({ length: 5 }, (_, area) => Array.from({ length: 3 }, (_, stop) =>
      feature(lon + area * 0.008 + stop * 0.0007, lat, {
        name: `Landmark ${area}-${stop}`,
        city: 'Prague',
        countrycode: 'CZ',
        osm_id: area * 100 + stop + 10,
      }))).flat();
    const fetcher = vi.fn<typeof fetch>(async input => Response.json({
      features: new URL(String(input)).pathname === '/api/'
        ? [destination('Prague', 'Czechia', 'CZ', 'Prague', lon, lat)]
        : places,
    }));
    const providers = new ConfiguredAiPreviewProviders({
      photonUrl,
      groqApiKey: 'test-secret',
      requestIntervalMs: 0,
      fetcher,
    });

    const full = await providers.resolveDestination('Prague', 'Чехия', [], signal, { days: 5 });
    expect(full.destination.areas).toHaveLength(5);
    expect(new Set(full.candidates.map(item => item.sourceUrl)).size).toBe(15);

    places.splice(6);
    const shorter = await providers.resolveDestination('Prague', 'Чехия', [], signal, { days: 5, minimumDays: 1 });
    expect(shorter.destination.areas).toHaveLength(2);
    expect(new Set(shorter.candidates.map(item => item.sourceUrl)).size).toBe(6);
  });

  it('looks for named hotels and motels in the wider overnight corridor and rejects results beyond it', async () => {
    const center = { lon: 80, lat: 55 };
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ features: [
      feature(80.30, 55.2, {
        name: 'Roadside motel',
        osm_key: 'tourism',
        osm_value: 'motel',
        osm_id: 203,
        countrycode: 'RU',
      }),
      feature(80.54, 55.28, {
        name: 'Outside circle',
        osm_key: 'tourism',
        osm_value: 'hotel',
        osm_id: 204,
        countrycode: 'RU',
      }),
      feature(80.02, 55, {
        name: 'No lodging',
        osm_key: 'tourism',
        osm_value: 'attraction',
        osm_id: 205,
        countrycode: 'RU',
      }),
    ] }));
    const providers = new ConfiguredAiPreviewProviders({
      photonUrl,
      groqApiKey: 'test-secret',
      requestIntervalMs: 0,
      fetcher,
    });
    const lodging = await providers.findOvernightHotels(center, signal, 35);
    const request = new URL(String(fetcher.mock.calls[0]?.[0]));
    expect(request.searchParams.get('radius')).toBe('35');
    expect(request.searchParams.getAll('osm_tag')).toEqual(['tourism:hotel', 'tourism:motel']);
    expect(lodging).toMatchObject([{ name: 'Roadside motel', category: 'hotel', sourceUrl: 'https://www.openstreetmap.org/node/203' }]);
  });

  it('resolves a localized city, clusters only its verified landmarks and searches nearby places', async () => {
    const lon = 14.42;
    const lat = 50.09;
    const identity = destination('Prague', 'Czechia', 'CZ', 'Prague', lon, lat);
    const local = { city: 'Prague', countrycode: 'CZ' };
    const clustered = Array.from({ length: 3 }, (_, district) =>
      Array.from({ length: 4 }, (_, index) => feature(lon + 0.014 * district + 0.0007 * index, lat, {
        ...local,
        name: `Landmark ${district + 1}-${index + 1}`,
        osm_id: district * 100 + index + 10,
      }))).flat();
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/') {
        expect(url.searchParams.getAll('layer')).toEqual(['city', 'locality']);
        expect(url.searchParams.get('countrycode')).toBe('CZ');
        return Response.json({ features: [identity, destination('Prague', 'United States', 'US', 'Oklahoma', -96.7, 35.5)] });
      }
      const tags = url.searchParams.getAll('osm_tag');
      if (tags.includes('amenity:cafe') || tags.includes('tourism:hotel')) {
        const [osm_key, osm_value] = tags[0]!.split(':');
        return Response.json({ features: [feature(Number(url.searchParams.get('lon')), Number(url.searchParams.get('lat')), {
          ...local,
          name: osm_value === 'hotel' ? 'Hotel' : 'Coffee Prague',
          osm_key,
          osm_value,
          osm_id: osm_value === 'hotel' ? 1003 : 1002,
        })] });
      }
      expect(url.searchParams.get('radius')).toBe('4');
      return Response.json({ features: [
        ...clustered,
        feature(lon, lat, {
          ...local,
          name: 'Another City',
          city: 'Other',
          osm_id: 1000,
        }),
        feature(lon + 0.08, lat, { ...local, name: 'Beyond City Bounds', osm_id: 1001 }),
        feature(lon, lat, {
          ...local,
          name: 'Another Country',
          countrycode: 'US',
          osm_id: 1004,
        }),
      ] });
    });
    const providers = new ConfiguredAiPreviewProviders({
      photonUrl,
      groqApiKey: 'test-secret',
      requestIntervalMs: 0,
      fetcher,
    });

    const result = await providers.resolveDestination('прага', 'Чехия', ['culture'], signal);

    expect(result.destination).toMatchObject({
      name: 'Прага',
      country: 'Чехия',
      countryCode: 'CZ',
      center: { lon, lat },
    });
    expect(result.destination.areas).toHaveLength(3);
    expect(new Set(result.destination.areas.map(area => area.name)).size).toBe(3);
    expect(new Set(result.candidates.map(candidate => candidate.id)).size).toBe(result.candidates.length);
    expect(result.candidates.every(candidate => candidate.name.startsWith('Landmark ') && candidate.sourceUrl.startsWith('https://www.openstreetmap.org/node/'))).toBe(true);
    for (const area of result.destination.areas) {
      expect(result.candidates.filter(candidate => candidate.area === area.name).length).toBeGreaterThanOrEqual(3);
      expect(result.candidates.filter(candidate => candidate.area === area.name).length).toBeLessThanOrEqual(5);
    }
    const area = result.destination.areas[0]!;
    const suggestions = await providers.findSuggestions({
      city: result.destination,
      area: area.name,
      geometry: [[area.center.lon - 0.0001, area.center.lat], [area.center.lon, area.center.lat]],
      placeTypes: ['cafe', 'coffee_shop', 'hotel'],
      excludedSources: [],
    }, signal);
    expect(suggestions.map(place => place.category)).toEqual(['coffee_shop', 'hotel']);
  });

  it('sends the current country code when finding a named starting city', async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      expect(url.searchParams.get('countrycode')).toBe('DE');
      return Response.json({ features: [destination('Dresden', 'Germany', 'DE', 'Saxony', 13.74, 51.05)] });
    });
    const providers = new ConfiguredAiPreviewProviders({
      photonUrl,
      groqApiKey: 'test-secret',
      requestIntervalMs: 0,
      fetcher,
    });
    await expect(providers.resolveOrigin('Dresden', 'Germany', signal)).resolves.toMatchObject({ name: 'Dresden' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('distinguishes real same-named cities and rejects addresses and unmatched countries', async () => {
    const paris = destination('Paris', 'France', 'FR', 'Île-de-France', 2.34, 48.85);
    const texas = destination('Paris', 'United States', 'US', 'Texas', -95.55, 33.66);
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/api/');
      return Response.json({ features: [
        paris, texas,
        feature(0, 0, {
          name: 'Paris',
          country: 'Ghana',
          countrycode: 'GH',
          type: 'locality',
          osm_key: 'place',
          osm_value: 'neighbourhood',
        }),
        feature(1, 1, {
          name: 'Not a City',
          country: 'France',
          countrycode: 'FR',
          type: 'house',
        }),
      ] });
    });
    const providers = new ConfiguredAiPreviewProviders({
      photonUrl,
      groqApiKey: 'test-secret',
      requestIntervalMs: 0,
      fetcher,
    });

    await expect(providers.resolveDestination('Paris', undefined, [], signal)).rejects.toMatchObject({
      code: 'AI_DESTINATION_AMBIGUOUS',
      details: { destinationOptions: ['Paris, Франция', 'Paris, Соединенные Штаты'] },
    });
    await expect(providers.resolveDestination('Paris', 'Ghana', [], signal)).rejects.toMatchObject({ code: 'AI_DESTINATION_NOT_FOUND' });
    await expect(providers.resolveDestination('Not a City', undefined, [], signal)).rejects.toMatchObject({ code: 'AI_DESTINATION_NOT_FOUND' });
  });

  it('distinguishes neighboring same-named settlements using the shortest unique set of regions', async () => {
    const springfield = (state: string, county: string, lon: number) => {
      const location = destination('Springfield', 'United States', 'US', state, lon, 39.8);
      return { ...location, properties: { ...location.properties, county } };
    };
    const original = springfield('Illinois', 'First County', -89.65);
    const nearbyDuplicate = springfield('Illinois', 'First County', -89.6499);
    const differentCounty = springfield('Illinois', 'Second County', -89.6498);
    const differentState = springfield('Ohio', 'First County', -89.6497);
    const lookup = async () => [original, nearbyDuplicate, differentCounty, differentState];
    const endpoint = new URL(photonUrl);

    await expect(resolvePhotonCity(endpoint, 'Springfield', undefined, lookup)).rejects.toMatchObject({
      code: 'AI_DESTINATION_AMBIGUOUS',
      details: { destinationOptions: [
        'Springfield, First County, Illinois, Соединенные Штаты',
        'Springfield, Second County, Соединенные Штаты',
        'Springfield, Ohio, Соединенные Штаты',
      ] },
    });
    await expect(resolvePhotonCity(endpoint, 'Springfield', 'First County, Illinois, Соединенные Штаты', lookup))
      .resolves.toMatchObject({ center: { lon: -89.65, lat: 39.8 } });
  });

  it('omits a lone destination suggestion when other genuine matches cannot be distinguished', async () => {
    const first = destination('Springfield', 'United States', 'US', 'Illinois', -89.65, 39.8);
    const second = destination('Springfield', 'United States', 'US', 'Illinois', -89.63, 39.8);
    const australian = destination('Springfield', 'Australia', 'AU', 'Queensland', 152.9, -27.6);
    const lookup = async () => [first, second, australian];

    await expect(resolvePhotonCity(new URL(photonUrl), 'Springfield', undefined, lookup)).rejects.toMatchObject({
      code: 'AI_DESTINATION_AMBIGUOUS',
      details: { destinationOptions: [] },
    });
  });

  it('tries the local response language when an exact name is only available in that language', async () => {
    const fetch = vi.fn(async (url: URL) => [destination(
      url.searchParams.get('lang') === 'en' ? 'Prague' : 'Praha', 'Czechia', 'CZ', 'Prague', 14.42, 50.09,
    )]);

    await expect(resolvePhotonCity(new URL(photonUrl), 'Praha', 'Чехия', fetch)).resolves.toMatchObject({ name: 'Praha', language: 'default' });
    expect(fetch.mock.calls.map(([url]) => url.searchParams.get('countrycode'))).toEqual(['CZ', 'CZ']);
  });

  it('keeps three nearby triples in a sparse city when a preferred landmark leaves a group incomplete', async () => {
    const city = await resolvePhotonCity(new URL(photonUrl), 'Sample', undefined,
      async () => [destination('Sample', 'Kenya', 'KE', 'Example', 36, 0)]);
    const places = [0, 20, 40, 1000, 1950, 1960, 3100, 3120, 3140].map((distance, index) => ({
      id: String(index),
      name: `Stop ${index}`,
      sourceUrl: `https://www.openstreetmap.org/node/${index + 1}`,
      area: 'Sample',
      category: index === 3 ? 'museum' : 'monument',
      position: { lon: 36 + distance / 111_319, lat: 0 },
    }));

    const result = walkingGroups(city, places, neighbors => neighbors.sort((a, b) => Number(b.category === 'museum') - Number(a.category === 'museum')));

    expect(result.areas).toHaveLength(3);
    expect(new Set(result.candidates.map(candidate => candidate.id)).size).toBe(9);
    expect(result.areas.map(area => result.candidates.filter(stop => stop.area === area.name).map(stop => stop.id).sort()))
      .toEqual([['0', '1', '2'], ['3', '4', '5'], ['6', '7', '8']]);
  });

  it('keeps bounded, typed Photon candidates with verified source identifiers', async () => {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      const [west, south, east, north] = (url.searchParams.get('bbox') ?? '').split(',').map(Number);
      const lon = (west! + east!) / 2;
      const lat = (south! + north!) / 2;
      const osmId = Math.round(south! * 1000);
      return Response.json({ features: [
        feature(lon, lat, { osm_id: osmId }),
        feature(lon, lat, { osm_id: osmId + 100 }),
        feature(lon, lat, { osm_id: osmId + 200, name: 'Ещё один музей' }),
        feature(lon, lat, { osm_id: 'unknown', name: 'Музей 2' }),
        feature(lon, lat, { city: 'Северск', name: 'Музей 3' }),
        feature(east! + 1, lat, { name: 'Музей 4' }),
        feature(lon, lat, { osm_key: 'highway', osm_value: 'bus_stop', name: 'Музей 5' }),
        feature(lon, lat, { name: '<img src=x>', osm_id: osmId + 500 }),
      ] });
    });
    const providers = new ConfiguredAiPreviewProviders({
      photonUrl,
      groqApiKey: 'test-secret',
      requestIntervalMs: 0,
      fetcher,
    });

    const candidates = await providers.findCandidates(['culture'], signal);

    expect(candidates).toHaveLength(3);
    expect(new Set(candidates.map(candidate => candidate.area)).size).toBe(3);
    for (const candidate of candidates) {
      expect(candidate).toMatchObject({
        id: expect.stringMatching(/^[\da-f-]{36}$/u),
        name: 'Музей',
        category: 'museum',
        sourceUrl: expect.stringMatching(/^https:\/\/www\.openstreetmap\.org\/node\/\d+$/u),
      });
    }
    expect(fetcher.mock.calls.every(([, options]) => options?.redirect === 'error')).toBe(true);
  });

  it.each([
    {
      city: 'Казань',
      countrycode: 'RU',
      localCity: 'Казань',
      area: 'Казанский кремль',
    },
    {
      city: 'Стамбул',
      countrycode: 'TR',
      localCity: 'Fatih',
      area: 'Султанахмет',
    },
  ] as const)('checks country and neighborhood bounds for $city landmarks', async ({ city, countrycode, localCity, area }) => {
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/reverse/');
      expect(url.searchParams.get('radius')).toBe('1');
      expect(url.searchParams.getAll('osm_tag')).toContain('tourism:museum');
      expect(url.searchParams.has('countrycode')).toBe(false);
      const lon = Number(url.searchParams.get('lon'));
      const lat = Number(url.searchParams.get('lat'));
      const osmId = Math.round(lat * 10_000);
      const location = { city: localCity, countrycode };
      return Response.json({ features: [
        feature(lon, lat, { ...location, osm_id: osmId }),
        feature(lon, lat + 0.0001, {
          ...location,
          osm_id: osmId + 1,
          name: 'Парк',
          osm_key: 'leisure',
          osm_value: 'park',
        }),
        feature(lon, lat + 0.0002, {
          ...location,
          osm_id: osmId + 2,
          name: 'Памятник',
          osm_key: 'historic',
          osm_value: 'monument',
        }),
        feature(lon, lat + 0.0003, {
          ...location,
          osm_id: osmId + 3,
          name: 'Чужая страна',
          countrycode: 'CA',
        }),
        feature(lon + 0.5, lat, { ...location, osm_id: osmId + 4, name: 'Вне района' }),
        feature(lon, lat + 0.0004, {
          ...location,
          osm_id: osmId + 5,
          name: 'Без страны',
          countrycode: undefined,
        }),
      ] });
    });
    const providers = new ConfiguredAiPreviewProviders({
      photonUrl,
      groqApiKey: 'test-secret',
      requestIntervalMs: 0,
      fetcher,
    });

    const candidates = await providers.findCandidates(['city_walks'], signal, city);

    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(candidates).toHaveLength(9);
    expect(candidates[0]).toMatchObject({ area, category: 'park' });
    expect(new Set(candidates.map(candidate => candidate.area)).size).toBe(3);
    expect(new Set(candidates.map(candidate => candidate.name))).toEqual(new Set(['Музей', 'Парк', 'Памятник']));
  });

  it('ranks cafes by route proximity, checks coffee shops and keeps a separate hotel near the day', async () => {
    const cafe = (lon: number, lat: number, osmId: number, values: Record<string, unknown> = {}) => (
      feature(lon, lat, {
        name: 'Kafe',
        city: 'Beyoğlu',
        countrycode: 'TR',
        osm_key: 'amenity',
        osm_value: 'cafe',
        osm_id: osmId,
        ...values,
      })
    );
    const fetcher = vi.fn<typeof fetch>(async (input) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe('/reverse/');
      if (url.searchParams.get('osm_tag') === 'tourism:hotel') {
        expect(url.searchParams.get('lat')).toBe('41.0266');
        return Response.json({ features: [
          feature(28.9732, 41.0266, {
            name: 'Galata Hotel',
            countrycode: 'TR',
            city: 'Beyoğlu',
            osm_id: 21,
            osm_value: 'hotel',
          }),
        ] });
      }
      expect(url.searchParams.get('lon')).toBe('28.974');
      return Response.json({ features: [
        cafe(28.9732, 41.027, 11, { name: 'Дальнее кафе' }),
        cafe(28.9733, 41.026, 12, { name: 'На маршруте' }),
        cafe(28.9734, 41.02601, 13, { name: 'Ближайшее из новых кафе' }),
        cafe(28.9735, 41.02601, 14, { name: 'Неверная страна', countrycode: 'CA' }),
        cafe(28.974, 41.02603, 15, { name: 'Viyana Kahvesi Galata' }),
        cafe(28.974, 41.02602, 16, { name: 'Независимый бренд', extra: { cuisine: 'cake;coffee_shop' } }),
        cafe(28.9738, 41.026, 17, { name: 'Без OSM ID', osm_id: '17' }),
        cafe(28.972, 41.032, 18, { name: 'Unreachable Coffee' }),
      ] });
    });
    const providers = new ConfiguredAiPreviewProviders({
      photonUrl,
      groqApiKey: 'test-secret',
      requestIntervalMs: 0,
      fetcher,
    });

    const suggestions = await providers.findSuggestions({
      city: 'Стамбул',
      area: 'Галата',
      geometry: [[28.972, 41.026], [28.974, 41.026]],
      placeTypes: ['cafe', 'coffee_shop', 'hotel'],
      excludedSources: ['https://www.openstreetmap.org/node/12'],
    }, signal);

    expect(suggestions.map(({ category, sourceUrl }) => ({ category, sourceUrl }))).toEqual([
      { category: 'cafe', sourceUrl: 'https://www.openstreetmap.org/node/13' },
      { category: 'coffee_shop', sourceUrl: 'https://www.openstreetmap.org/node/16' },
      { category: 'hotel', sourceUrl: 'https://www.openstreetmap.org/node/21' },
    ]);
  });

  it('returns the hotel when the optional cafe search fails', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('provider detail', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ features: [
        feature(49.115, 55.79, {
          name: 'Ногай',
          countrycode: 'RU',
          city: 'Казань',
          osm_id: 4268008045,
          osm_value: 'hotel',
        }),
      ] }));
    const providers = new ConfiguredAiPreviewProviders({
      photonUrl,
      groqApiKey: 'test-secret',
      requestIntervalMs: 0,
      fetcher,
    });

    await expect(providers.findSuggestions({
      city: 'Казань',
      area: 'Улица Баумана',
      geometry: [[49.113, 55.789], [49.115, 55.79]],
      placeTypes: ['cafe', 'hotel'],
      excludedSources: [],
    }, signal)).resolves.toEqual([
      expect.objectContaining({ name: 'Ногай', category: 'hotel' }),
    ]);
  });

  it('sends only allowlisted candidate fields and reads the strict output from Groq', async () => {
    const result = { days: [{ day: 1, stop_ids: ['candidate-id'] }] };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }],
    }));
    const providers = new ConfiguredAiPreviewProviders({
      photonUrl,
      groqApiKey: 'test-secret',
      fetcher,
    });
    const candidate = {
      id: 'candidate-id',
      name: 'Название музея',
      category: 'museum',
      area: 'Томск',
      position: { lon: 84.9, lat: 56.4 },
      sourceUrl: 'https://www.openstreetmap.org/node/123',
    };

    await expect(providers.assignDays([candidate], ['city_walks'], signal)).resolves.toEqual(result);

    const [url, options] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(options).toMatchObject({
      redirect: 'error',
      headers: { authorization: 'Bearer test-secret' },
    });
    const body = JSON.parse(String(options?.body));
    expect(body.response_format).toMatchObject({ type: 'json_schema', json_schema: { strict: true } });
    expect(JSON.parse(body.messages[1].content).candidates).toEqual([
      {
        id: candidate.id,
        name: candidate.name,
        category: candidate.category,
        area: candidate.area,
      },
    ]);
    expect(String(options?.body)).not.toContain('test-secret');
    expect(String(options?.body)).not.toContain(candidate.sourceUrl);
  });

  it('uses the free Z.ai model and parses a fenced JSON assignment', async () => {
    const result = { days: [{ day: 1, stop_ids: ['candidate-id'] }] };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '```json\n' + JSON.stringify(result) + '\n```' } }],
    }));
    const providers = new ConfiguredAiPreviewProviders({ photonUrl, zaiApiKey: 'test-zai-secret', fetcher });

    await expect(providers.assignDays([], ['city_walks'], signal)).resolves.toEqual(result);

    const [url, options] = fetcher.mock.calls[0]!;
    expect(String(url)).toBe('https://api.z.ai/api/paas/v4/chat/completions');
    expect(options).toMatchObject({
      redirect: 'error',
      headers: { authorization: 'Bearer test-zai-secret' },
    });
    const body = JSON.parse(String(options?.body));
    expect(body).toMatchObject({ model: 'glm-4.7-flash', thinking: { type: 'disabled' }, max_tokens: 1200 });
    expect(body.response_format).toBeUndefined();
    expect(body.messages[0].content).toContain('"stop_ids"');
  });

  it('passes the requested bicycle program duration in structured model data', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '{"days":[]}' } }],
    }));
    const providers = new ConfiguredAiPreviewProviders({ photonUrl, groqApiKey: 'test-secret', fetcher });

    await providers.assignDays([], ['city_walks'], signal, 'Томск', { days: 5, transportMode: 'bicycle' });

    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(JSON.parse(body.messages[1].content)).toMatchObject({ duration_days: 5, transport: 'bicycle' });
    expect(body.response_format.json_schema.schema.properties.days.items.properties.day.enum).toEqual([1, 2, 3, 4, 5]);
  });

  it.each(['Казань', 'Стамбул', {
    name: 'Тбилиси',
    country: 'Грузия',
    countryCode: 'GE',
    center: { lon: 44.80, lat: 41.69 },
    areas: [],
  }] as const)('passes the destination %s only in structured user data', async (city) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '{"days":[]}' } }],
    }));
    const providers = new ConfiguredAiPreviewProviders({ photonUrl, groqApiKey: 'test-secret', fetcher });

    await providers.assignDays([], ['city_walks'], signal, city);

    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    const cityName = typeof city === 'string' ? city : city.name;
    const data = JSON.parse(body.messages[1].content);
    expect(body.messages[0].content).not.toContain(cityName);
    expect(data.city).toBe(cityName);
    if (typeof city !== 'string') {
      expect(body.messages[0].content).not.toContain(city.country);
      expect(data.country).toBe(city.country);
      expect(data.center).toBeUndefined();
    }
  });

  it('preserves a bounded upstream retry hint without exposing provider messages', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('provider detail', {
      status: 429,
      headers: { 'Retry-After': '12' },
    }));
    const providers = new ConfiguredAiPreviewProviders({
      photonUrl,
      groqApiKey: 'test-secret',
      fetcher,
    });

    await expect(providers.findCandidates(['culture'], signal)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      message: 'RATE_LIMITED',
      details: { retryAfter: 12 },
    });
  });
});
