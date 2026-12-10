import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { PhotonPlaceSearch } from '../src/geo/place-search/photon-place-search.js';

const endpoint = 'http://127.0.0.1:2322/api/';
const nalchik = { lon: 43.61, lat: 43.48 };
const signal = () => new AbortController().signal;

function place(osm_id: number | string, name: string | null, properties: Record<string, unknown> = {}, coordinates: unknown[] = [42.4378432, 43.3524103]) {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates },
    properties: {
      osm_type: 'N',
      osm_id,
      name,
      ...properties,
    },
  };
}

function result(...features: unknown[]) {
  return Response.json({ type: 'FeatureCollection', features });
}

describe('Photon map place search', () => {
  it('keeps distant and nearby results while deduplicating OSM objects', async () => {
    const village = place(7915330, 'Эльбрус', { osm_type: 'R', osm_key: 'place', osm_value: 'village' });
    const west = place(281936304, 'Эльбрус Западный', { osm_key: 'natural', osm_value: 'volcano' });
    const east = place(281936405, 'Эльбрус Восточный', { osm_key: 'natural', osm_value: 'volcano' });
    const restaurant = place(9635612, 'Эльбрус', {
      city: 'Нальчик',
      osm_type: 'R',
      osm_key: 'amenity',
      osm_value: 'restaurant',
    });
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(result(village, west, east))
      .mockResolvedValueOnce(result(village, restaurant, west));

    const reply = await new PhotonPlaceSearch(endpoint, fetcher).search('Эльбрус', nalchik, signal());

    expect(reply.external_status).toBe('ready');
    expect(reply.items.map(item => item.osm_ref.object_id)).toEqual(['7915330', '9635612', '281936304', '281936405']);
    expect(reply.items[1]).toMatchObject({
      name: 'Эльбрус',
      region: 'Нальчик',
      place_type: 'business',
      category_label: 'Ресторан',
    });
    const queries = fetcher.mock.calls.map(([url]) => new URL(String(url)).searchParams);
    expect(queries.map(query => query.get('q'))).toEqual(['Эльбрус', 'Эльбрус']);
    expect(queries[0]!.get('lat')).toBeNull();
    expect(queries[1]!.get('lat')).toBe('43.48');
    expect(queries[1]!.get('lon')).toBe('43.61');
    expect(queries.every(query => !query.has('bbox') && !query.has('lang') && query.get('limit') === '10')).toBe(true);
    expect(fetcher.mock.calls.every(([, options]) => options?.redirect === 'error')).toBe(true);
  });

  it('applies explicit mountain and restaurant types without losing the city in the query', async () => {
    const mountain = place(281936304, 'Эльбрус Западный', { osm_key: 'natural', osm_value: 'volcano' });
    const restaurant = place(9635612, 'Эльбрус', { osm_key: 'amenity', osm_value: 'restaurant', type: 'house' });
    const busStop = place(10961033212, 'Кафе Эльбрус', { osm_key: 'highway', osm_value: 'bus_stop', type: 'house' });
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(result(mountain))
      .mockResolvedValueOnce(result(busStop, restaurant))
      .mockResolvedValueOnce(result(busStop, restaurant));
    const provider = new PhotonPlaceSearch(endpoint, fetcher);

    await expect(provider.search('Гора Эльбрус', undefined, signal())).resolves.toMatchObject({
      items: [{ place_type: 'natural', category_label: 'Вулкан' }],
    });
    await expect(provider.search('Кафе Эльбрус Нальчик', undefined, signal())).resolves.toMatchObject({
      items: [{ place_type: 'business', category_label: 'Ресторан' }],
    });
    await expect(provider.search('Эльбрус', undefined, signal())).resolves.toMatchObject({
      items: [{ place_type: 'transport', category_label: 'Остановка' }, { place_type: 'business' }],
    });
    const queries = fetcher.mock.calls.map(([url]) => new URL(String(url)).searchParams);
    expect(queries[0]!.get('q')).toBe('Эльбрус');
    expect(queries[0]!.get('include')).toBe('osm.natural.peak,osm.natural.volcano');
    expect(queries[1]!.get('q')).toBe('Эльбрус Нальчик');
    expect(queries[1]!.get('include')).toBe('osm.amenity.cafe,osm.amenity.restaurant');
    expect(queries[2]!.has('include')).toBe(false);
  });

  it('keeps street intent separate from addresses that already contain a house number', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockImplementation(async () => result());
    const provider = new PhotonPlaceSearch(endpoint, fetcher);
    await provider.search('улица Кремлёвская Казань', undefined, signal());
    await provider.search('улица Кремлёвская 18', undefined, signal());
    const queries = fetcher.mock.calls.map(([url]) => new URL(String(url)).searchParams);
    expect(queries[0]!.get('q')).toBe('Кремлёвская Казань');
    expect(queries[0]!.get('layer')).toBe('street');
    expect(queries[1]!.get('q')).toBe('улица Кремлёвская 18');
    expect(queries[1]!.has('layer')).toBe(false);
  });

  it('promotes a full address from the last position and keeps distinct house numbers on the same OSM object', async () => {
    const address = {
      city: 'Томск',
      street: 'проспект Ленина',
      osm_key: 'building',
      osm_value: 'university',
      type: 'house',
    };
    const exact = place(13042825957, null, { ...address, housenumber: '36' }, [84.9467715, 56.4695875]);
    const similar = place(13042825957, null, { ...address, housenumber: '36/1' }, [84.94, 56.46]);
    const others = Array.from({ length: 8 }, (_, index) => place(index + 1, 'Другой дом', { ...address, housenumber: String(index + 42) }));
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(result(similar, ...others, exact))
      .mockResolvedValueOnce(result(...others, similar));

    const reply = await new PhotonPlaceSearch(endpoint, fetcher).search('Томск, пр. Ленина 36', nalchik, signal());

    expect(reply.items).toHaveLength(10);
    expect(reply.items[0]).toMatchObject({
      osm_ref: { object_type: 'node', object_id: '13042825957' },
      house_number: '36',
      name: 'проспект Ленина 36',
      position: { lon: 84.9467715, lat: 56.4695875 },
    });
    expect(reply.items[1]).toMatchObject({ house_number: '36/1', position: { lon: 84.94, lat: 56.46 } });
    expect(reply.items[1]?.result_key).not.toBe(reply.items[0]?.result_key);
  });

  it('recognizes full equivalent корпус numbers and does not promote a house in another city', async () => {
    const address = { street: 'Кремлёвская улица', osm_key: 'building', type: 'house' };
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(result(
      place(1, null, { ...address, city: 'Казань', housenumber: '18' }),
      place(2, null, { ...address, city: 'Москва', housenumber: '18 К5' }),
      place(3, null, { ...address, city: 'Казань', housenumber: '18 К 5' }),
      place(3, null, { ...address, city: 'Казань', housenumber: '18 корпус 5' }),
    ));

    const reply = await new PhotonPlaceSearch(endpoint, fetcher).search('Казань, Кремлевская 18 корпус 5', undefined, signal());

    expect(reply.items.map(item => item.osm_ref.object_id)).toEqual(['3', '1', '2']);
    expect(reply.items[0]?.house_number).toBe('18 К 5');
  });

  it.each([
    ['Казань, Кремлёвская дамба 18', 'Казань', 'Кремлёвская улица', 'Казань', 'Кремлёвская дамба'],
    ['Ростов-на-Дону, Московская улица 18', 'Ростов', 'Московская улица', 'Ростов-на-Дону', 'Московская улица'],
  ])('does not treat a partial city or street as the exact address for %s', async (query, otherCity, otherStreet, city, street) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(result(
      place(1, null, { city: otherCity, street: otherStreet, housenumber: '18' }),
      place(2, null, { city, street, housenumber: '18' }),
    ));

    const reply = await new PhotonPlaceSearch(endpoint, fetcher).search(query, undefined, signal());

    expect(reply.items.map(item => item.osm_ref.object_id)).toEqual(['2', '1']);
  });

  it('hides an addressless duplicate when the same OSM object has one or two full addresses', async () => {
    const address = { city: 'Казань', street: 'Кремлёвская улица', osm_key: 'building' };
    const addressless = place(30, 'Корпус без номера', address);
    const first = place(30, null, { ...address, housenumber: '18 к5' });
    const second = place(30, null, { ...address, housenumber: '18 к6' });
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(result(addressless))
      .mockResolvedValueOnce(result(first))
      .mockResolvedValueOnce(result(addressless, first))
      .mockResolvedValueOnce(result(second));
    const provider = new PhotonPlaceSearch(endpoint, fetcher);

    await expect(provider.search('Казань, Кремлёвская 18', nalchik, signal())).resolves.toMatchObject({
      items: [{ house_number: '18 к5' }],
    });
    await expect(provider.search('Казань, Кремлёвская 18', nalchik, signal())).resolves.toMatchObject({
      items: [{ house_number: '18 к5' }, { house_number: '18 к6' }],
    });
  });

  it('accepts safe large OSM IDs and ignores malformed identifiers and coordinates', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(result(
      place('13042825957', 'Место'),
      place(9007199254740992, 'Небезопасный ID'),
      place('00', 'Нулевой ID'),
      place('-1', 'Отрицательный ID'),
      place(12, 'Неизвестный OSM тип', { osm_type: 'P' }),
      place(13, 'Неверная широта', {}, [42, 91]),
      place(14, 'Не число', {}, ['42', 43]),
    ));

    const reply = await new PhotonPlaceSearch(endpoint, fetcher).search('Место', undefined, signal());

    expect(reply.external_status).toBe('ready');
    expect(reply.items.map(item => item.osm_ref.object_id)).toEqual(['13042825957']);
  });

  it('distinguishes a partial response, complete failure and a successful empty search', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(result(place(42, 'Найденное место')))
      .mockResolvedValueOnce(Response.json({}, { status: 429 }))
      .mockResolvedValueOnce(Response.json({ unexpected: true }))
      .mockResolvedValueOnce(result());
    const provider = new PhotonPlaceSearch(endpoint, fetcher);

    await expect(provider.search('Место', nalchik, signal())).resolves.toMatchObject({
      items: [{ name: 'Найденное место' }],
      external_status: 'partial',
    });
    await expect(provider.search('Место', undefined, signal())).resolves.toEqual({ items: [], external_status: 'unavailable' });
    await expect(provider.search('Место', undefined, signal())).resolves.toEqual({ items: [], external_status: 'ready' });
  });

  it('does not contact Photon when the server endpoint is missing or unsafe', async () => {
    const fetcher = vi.fn<typeof fetch>();
    for (const url of [undefined, 'file:///tmp/photon', 'https://user:secret@example.com/api/', 'https://example.com/api/#fragment']) {
      await expect(new PhotonPlaceSearch(url, fetcher).search('Место', undefined, signal()))
        .resolves.toEqual({ items: [], external_status: 'unavailable' });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('bounds the streamed JSON response', async () => {
    const canceled = vi.fn();
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
      cancel: canceled,
    });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(body));

    await expect(new PhotonPlaceSearch(endpoint, fetcher).search('Место', undefined, signal()))
      .resolves.toEqual({ items: [], external_status: 'unavailable' });
    expect(canceled).toHaveBeenCalledOnce();
  });

  it('propagates caller cancellation to both concurrent requests', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_input, options) => {
      const requestSignal = options!.signal!;
      return await new Promise<Response>((_resolve, reject) => {
        requestSignal.addEventListener('abort', () => reject(requestSignal.reason), { once: true });
      });
    });
    const controller = new AbortController();
    const search = new PhotonPlaceSearch(endpoint, fetcher).search('Место', nalchik, controller.signal);
    const reason = new Error('Cancel place search');
    controller.abort(reason);

    await expect(search).rejects.toBe(reason);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.every(([, options]) => options?.signal?.aborted)).toBe(true);
  });

  it('keeps the successful response when another branch expires on the shared Photon deadline', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(result(place(42, 'Найденное место')))
      .mockImplementationOnce(async (_input, options) => {
        const requestSignal = options!.signal!;
        return await new Promise<Response>((_resolve, reject) => {
          requestSignal.addEventListener('abort', () => reject(requestSignal.reason), { once: true });
        });
      });

    await expect(new PhotonPlaceSearch(endpoint, fetcher).search('Место', nalchik, signal()))
      .resolves.toMatchObject({ items: [{ name: 'Найденное место' }], external_status: 'partial' });
    expect(fetcher.mock.calls[0]?.[1]?.signal).toBe(fetcher.mock.calls[1]?.[1]?.signal);
  });
});
