import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { ConfiguredAiPreviewProviders } from '../src/ai/preview-providers.js';
import type { AiRoadTripCity } from '../src/ai/preview-providers.js';

const signal = new AbortController().signal;
const source = 'https://photon.example/api/';
const tomsk: AiRoadTripCity = {
  id: '955aa416-226f-4e84-9c0d-ee680c3a96ab',
  name: 'Томск',
  category: 'city',
  area: 'Томск',
  sourceUrl: 'https://www.openstreetmap.org/node/7',
  position: { lon: 84.95, lat: 56.49 },
  countryCode: 'RU',
  country: 'Россия',
};

function feature(name: string, coordinates: [number, number], id: number, extra: Record<string, unknown> = {}) {
  return {
    geometry: { type: 'Point', coordinates },
    properties: {
      name,
      country: 'Россия',
      countrycode: 'RU',
      osm_type: 'N',
      osm_key: 'place',
      osm_value: 'city',
      osm_id: id,
      ...extra,
    },
  };
}

function provider(results: (url: URL) => unknown[]) {
  const fetcher = vi.fn(async (url: URL) => Response.json({ features: results(url) }));
  const adapter = new ConfiguredAiPreviewProviders({
    photonUrl: source,
    requestIntervalMs: 0,
    groqApiKey: 'unused',
    fetcher: input => fetcher(input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)),
  });
  return { adapter, fetcher };
}

describe('Photon road trip providers', () => {
  it('resolves a named natural site by its name and region even far from the base road', async () => {
    const { adapter, fetcher } = provider(() => [
      feature('Водопадный', [87.72, 50.07], 35, { osm_key: 'natural', osm_value: 'glacier', state: 'Республика Алтай' }),
      feature('Водопадный', [132.1, 43.1], 36, { osm_key: 'natural', osm_value: 'glacier', state: 'Приморский край' }),
      feature('Водопадный', [87.73, 50.08], 37, { osm_key: 'highway', osm_value: 'residential', state: 'Республика Алтай' }),
    ]);
    await expect(adapter.resolveRoadTripStop('ледник Водопадный, Алтай', tomsk.position, signal)).resolves.toMatchObject({
      category: 'glacier',
      sourceUrl: 'https://www.openstreetmap.org/node/35',
    });
    expect(fetcher.mock.calls[0]?.[0].searchParams.get('q')).toBe('Водопадный');
  });

  it('keeps equally named stops distinct until the user adds a qualifier', async () => {
    const { adapter } = provider(() => [
      feature('Марс', [87.72, 50.07], 38, { osm_key: 'tourism', osm_value: 'attraction', state: 'Республика Алтай' }),
      feature('Марс', [85.73, 54.08], 39, { osm_key: 'tourism', osm_value: 'attraction', state: 'Кемеровская область' }),
    ]);
    await expect(adapter.resolveRoadTripStop('Марс', tomsk.position, signal)).rejects.toMatchObject({
      code: 'AI_DESTINATION_AMBIGUOUS',
      details: { destinationOptions: ['Марс, Республика Алтай', 'Марс, Кемеровская область'] },
    });
  });

  it('offers numbered sightseeing places near the road before unrelated exact names', async () => {
    const distant = feature('Марс', [87, 54.8], 39, { osm_key: 'place', osm_value: 'locality' });
    const first = feature('Марс-1', [88.3, 50.06], 41, { osm_key: 'tourism', osm_value: 'viewpoint' });
    const second = feature('Марс-2', [88.27, 49.45], 42, { osm_key: 'tourism', osm_value: 'attraction' });
    const { adapter, fetcher } = provider(url => url.searchParams.has('bbox') ? [distant, first, second] : [distant]);
    const along = [[88.3, 50.15], [88.4, 50.1], [88.5, 50]] satisfies [number, number][];
    await expect(adapter.resolveRoadTripStop('Марс', tomsk.position, signal, along)).rejects.toMatchObject({
      code: 'AI_DESTINATION_AMBIGUOUS',
      details: { destinationOptions: ['Марс-1', 'Марс-2'] },
    });
    await expect(adapter.resolveRoadTripStop('Марс-1', tomsk.position, signal, along)).resolves.toMatchObject({ name: 'Марс-1' });
    expect(fetcher.mock.calls.every(([url]) => url.searchParams.has('bbox'))).toBe(true);
  });

  it('does not merge separate places with the same numbered name in one region', async () => {
    const region = { city: 'Чаган-Узун', osm_key: 'tourism' };
    const { adapter } = provider(() => [
      feature('Марс-1', [88.30, 50.06], 41, { ...region, osm_value: 'viewpoint' }),
      feature('Марс-1', [88.32, 50.06], 42, { ...region, osm_value: 'attraction' }),
    ]);
    await expect(adapter.resolveRoadTripStop('Марс-1', tomsk.position, signal, [[88.3, 50.15], [88.5, 50]]))
      .rejects.toMatchObject({ code: 'AI_DESTINATION_AMBIGUOUS' });
  });

  it('offers named sites when an imperfect area name matches several attractions', async () => {
    const { adapter } = provider(url => url.searchParams.get('q')?.toLocaleLowerCase('ru') === 'кызыл-чин'
      ? [
          feature('Марсианские пейзажи Кызыл-Чина', [88.3892543, 50.0748544], 41, { osm_key: 'tourism', osm_value: 'viewpoint' }),
          feature('Курганы урочища Кызыл-Чин', [88.3145869, 50.0611263], 42, { osm_key: 'tourism', osm_value: 'attraction' }),
        ]
      : []);
    await expect(adapter.resolveRoadTripStop('урочище Кызыл-Шин', tomsk.position, signal)).rejects.toMatchObject({
      code: 'AI_DESTINATION_AMBIGUOUS',
      details: { destinationOptions: ['Марсианские пейзажи Кызыл-Чина', 'Курганы урочища Кызыл-Чин'] },
    });
  });

  it('resolves an inflected city only through an exact verified normalized match', async () => {
    const response = feature('Владивосток', [131.8855, 43.1155], 21);
    const { adapter, fetcher } = provider(url => url.searchParams.get('q') === 'Владивосток' ? [response] : []);

    await expect(adapter.resolveRoadTripCity('Владивостока, Россия', signal)).resolves.toMatchObject({
      name: 'Владивосток',
      countryCode: 'RU',
      sourceUrl: 'https://www.openstreetmap.org/node/21',
    });
    expect(fetcher.mock.calls.every(([url]) => url.searchParams.get('countrycode') === 'RU')).toBe(true);
    expect(fetcher.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it('does not choose between different normalized names when both are verified', async () => {
    const { adapter } = provider((url) => {
      const query = url.searchParams.get('q');
      if (query === 'Иванов') {
        return [feature('Иванов', [40.921, 57.009], 22)];
      }
      if (query === 'Иваново') {
        return [feature('Иваново', [40.973, 57.002], 23)];
      }
      return [];
    });

    await expect(adapter.resolveRoadTripCity('Иванова', signal)).rejects.toMatchObject({
      code: 'AI_DESTINATION_AMBIGUOUS',
      details: { destinationOptions: ['Иванов', 'Иваново'] },
    });
  });

  it('limits destination discovery to three spatial queries and discards duplicates and distant results', async () => {
    const { adapter, fetcher } = provider(url => [
      feature('Томск', [84.95, 56.49], 7),
      feature('Кемерово', [86.086, 55.355], 100),
      feature('Новосибирск', [82.925, 55.028], 101),
      feature('За пределами', [92.85, 56.01], 102),
      feature('Чужой вид', [83.90, 55.01], 103, { osm_key: 'amenity', osm_value: 'cafe' }),
      feature('Не геометрия', [83.22, 185], 104),
      feature(url.searchParams.get('lon') ?? '', [84.355, 55.02], 8, { osm_id: 0 }),
    ]);

    const candidates = await adapter.findRoadTripDestinations(tomsk, 300, signal);

    expect(candidates.map(candidate => candidate.name)).toEqual(['Кемерово', 'Новосибирск']);
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(new Set(fetcher.mock.calls.map(([url]) => url.searchParams.get('lon'))).size).toBe(3);
    expect(fetcher.mock.calls.every(([url]) => url.pathname === '/reverse/' && url.searchParams.get('layer') === 'city')).toBe(true);
  });

  it('returns only in-range validated landmarks with an OSM source and a city when available', async () => {
    const { adapter, fetcher } = provider(() => [
      feature('Музей', [84.955, 56.495], 31, { osm_key: 'tourism', osm_value: 'museum', city: 'Томск' }),
      feature('Ещё музей', [84.947, 56.489], 32, { osm_key: 'tourism', osm_value: 'museum', city: '<city>' }),
      feature('Далеко', [84.99, 56.52], 33, { osm_key: 'tourism', osm_value: 'museum' }),
      feature('Заведение', [84.95, 56.49], 34, { osm_key: 'amenity', osm_value: 'cafe' }),
      feature('Неверный ID', [84.95, 56.49], 0, { osm_key: 'tourism', osm_value: 'museum' }),
      feature('Дубликат', [84.95, 56.49], 31, { osm_key: 'tourism', osm_value: 'museum' }),
    ]);

    const candidates = await adapter.findRoadTripLandmarks(tomsk.position, 2, signal);

    expect(candidates).toMatchObject([
      { name: 'Музей', area: 'Томск', sourceUrl: 'https://www.openstreetmap.org/node/31' },
      { name: 'Ещё музей', area: '', sourceUrl: 'https://www.openstreetmap.org/node/32' },
    ]);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[0].searchParams.get('radius')).toBe('2');
  });
});
