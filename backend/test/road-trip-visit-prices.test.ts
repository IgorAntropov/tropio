import {
  expect,
  it,
  vi,
} from 'vitest';
import type { PlaceIdentity } from '../src/ai/ai-place-details.js';
import { PlaceOpenData } from '../src/ai/place-open-data.js';
import { createRoadTripVisitPriceReader } from '../src/ai/road-trip-visit-prices.js';

const museum: PlaceIdentity = {
  id: '9254d732-4cd7-4e29-926d-017ff5228be5',
  category: 'museum',
  name: 'Музей',
  position: { lon: 37.61, lat: 55.74 },
  sourceUrl: 'https://www.openstreetmap.org/node/201',
};

function provider(elements: unknown[]) {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ elements }));
  return { fetcher, read: createRoadTripVisitPriceReader(new PlaceOpenData(fetcher)) };
}

it('reads free entry and person-based prices from exact OSM identities in one request', async () => {
  const park = { ...museum, name: 'Парк', sourceUrl: 'https://www.openstreetmap.org/way/202' };
  const { fetcher, read } = provider([
    { type: 'way', id: 202, tags: { name: park.name, fee: 'no' } },
    { type: 'node', id: 201, tags: {
      'name': 'Museum',
      'name:ru': museum.name,
      'fee': 'yes',
      'charge': '350.50 RUB/1 person',
    } },
  ]);
  const signal = new AbortController().signal;
  expect(await read([museum, park], signal)).toStrictEqual([
    {
      amount: 350.5,
      currency: 'RUB',
      source_url: museum.sourceUrl,
      checked_at: expect.any(String),
    },
    { amount: 0, source_url: park.sourceUrl, checked_at: expect.any(String) },
  ]);
  expect(await read([museum], signal)).toMatchObject([{ amount: 350.5, currency: 'RUB' }]);
  expect(fetcher).toHaveBeenCalledOnce();
  const [request, options] = fetcher.mock.calls[0]!;
  expect(new URL(String(request)).searchParams.get('data')).toBe('[out:json][timeout:8];(node(201);way(202););out tags;');
  expect(options?.redirect).toBe('error');
});

it('keeps prices unknown for a renamed or different object and skips untrusted references', async () => {
  const { fetcher, read } = provider([
    { type: 'node', id: 201, tags: { name: 'Другое место', fee: 'no' } },
    { type: 'node', id: 202, tags: { name: museum.name, fee: 'no' } },
  ]);
  const foreign = { ...museum, sourceUrl: 'https://www.openstreetmap.org.example.net/node/201' };
  const signal = new AbortController().signal;
  expect(await read([foreign], signal)).toEqual([undefined]);
  expect(fetcher).not.toHaveBeenCalled();
  expect(await read([museum], signal)).toEqual([undefined]);
});

it.each([
  {},
  { fee: 'yes' },
  { fee: 'donation' },
  { fee: 'no', charge: '350 RUB/person' },
  { 'fee': 'no', 'fee:conditional': 'yes @ Sa' },
  { fee: 'no', access: 'private' },
  { 'fee': 'yes', 'charge': '350 RUB/person', 'charge:conditional': '200 RUB/person @ (age < 12)' },
  { 'fee': 'yes', 'charge': '350 RUB/person', 'charge:children': '100 RUB/person' },
  { charge: '350 RUB' },
  { charge: '350 RUB/car' },
  { charge: '350 RUB/group' },
  { charge: '350 RUB/person/hour' },
  { charge: '350 RUB/2 person' },
  { charge: '350 RUB/person;150 RUB/person' },
  { charge: '-350 RUB/person' },
  { charge: '0 RUB/person' },
  { charge: '350 ₽/person' },
  { charge: '350 MNT/person' },
  { charge: '<script>350 RUB/person</script>' },
])('does not turn unsupported, conditional, or contradictory tags into a price %j', async (tags) => {
  const { read } = provider([{ type: 'node', id: 201, tags: { name: museum.name, ...tags } }]);
  expect(await read([museum], new AbortController().signal)).toEqual([undefined]);
});

it('degrades a provider failure to unknown and respects caller cancellation', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockRejectedValueOnce(new Error('Unavailable'))
    .mockImplementationOnce(async (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    }));
  const read = createRoadTripVisitPriceReader(new PlaceOpenData(fetcher));
  const controller = new AbortController();
  expect(await read([museum], controller.signal)).toEqual([undefined]);
  const result = read([museum], controller.signal);
  controller.abort();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
});

it('limits the lookup deadline independently of the caller', async () => {
  const timer = new AbortController();
  const caller = new AbortController();
  using timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(timer.signal);
  const tags = vi.fn<PlaceOpenData['tags']>().mockImplementation(async (_places, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const read = createRoadTripVisitPriceReader({ tags });
  const result = read([museum], caller.signal);
  timer.abort(new DOMException('Lookup deadline', 'TimeoutError'));
  expect(await result).toEqual([undefined]);
  expect(timeout).toHaveBeenCalledWith(4_000);
  expect(caller.signal.aborted).toBe(false);
});
