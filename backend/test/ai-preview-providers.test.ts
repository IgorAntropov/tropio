import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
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

describe('AI preview provider adapters', () => {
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

  it.each([
    { city: 'Казань', promptCity: 'Казани' },
    { city: 'Стамбул', promptCity: 'Стамбулу' },
  ] as const)('passes the destination $city to the Groq prompt', async ({ city, promptCity }) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '{"days":[]}' } }],
    }));
    const providers = new ConfiguredAiPreviewProviders({ photonUrl, groqApiKey: 'test-secret', fetcher });

    await providers.assignDays([], ['city_walks'], signal, city);

    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(body.messages[0].content).toContain(`по ${promptCity}`);
    expect(JSON.parse(body.messages[1].content).city).toBe(city);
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
