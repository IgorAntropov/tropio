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
