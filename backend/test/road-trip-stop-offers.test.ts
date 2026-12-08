import {
  expect,
  it,
  vi,
} from 'vitest';
import type { AiImportDay } from '../src/ai/ai-preview-versions.js';
import type { AiCandidate } from '../src/ai/preview-providers.js';
import { findRoadTripStopOffers } from '../src/ai/road-trip-stop-offers.js';
import type { LonLat } from '../src/geo/providers/index.js';
import { BffProblem } from '../src/http/bff-problem.js';

const origin = { lon: 12, lat: 48 };
const finish = { lon: 12.02, lat: 48 };
const day: AiImportDay = {
  description: 'Переезд',
  stops: [{ name: 'Старт', position: origin }, { name: 'Финиш', position: finish }],
  sections: [{
    geometry: [[12, 48], [12.01, 48], [12.02, 48]],
    distance_m: 1500,
    duration_s: 1300,
    transportMode: 'car',
    borders: [],
  }],
};

function candidate(name: string, lat: number, priority: number): AiCandidate {
  return {
    id: name,
    name,
    category: 'museum',
    area: '',
    position: { lon: 12.01, lat },
    sourceUrl: `https://www.openstreetmap.org/node/${priority + 1}`,
    touristPriority: priority,
  };
}

it('offers verified places without adding them to the route and puts notable places first', async () => {
  const ordinary = candidate('Museum', 48.001, 1);
  const known = candidate('Castle', 48.002, 3);
  const find = vi.fn().mockResolvedValue([ordinary, known, known, candidate('Моя Россия', 48.003, 5)]);
  const drive = vi.fn(async (from: LonLat, to: LonLat) => ({
    geometry: [[from.lon, from.lat], [to.lon, to.lat]] as [number, number][],
    distance_m: 300,
    duration_s: 100,
    graph_version: 'test',
    borders: [],
  }));

  const offers = await findRoadTripStopOffers([day], find, drive, 2000, 'test', new AbortController().signal);

  expect(offers.map(({ name, added_distance_m }) => [name, added_distance_m])).toEqual([['Castle', 600], ['Museum', 600]]);
  expect(day.stops.map(stop => stop.name)).toEqual(['Старт', 'Финиш']);
  expect(drive).toHaveBeenCalledTimes(4);
});

it('leaves out a place when only the outward driving leg is available', async () => {
  const place = candidate('Castle', 48.002, 3);
  const drive = vi.fn(async (from: LonLat, to: LonLat) => to.lat === place.position.lat
    ? {
        geometry: [[from.lon, from.lat], [to.lon, to.lat]] as [number, number][],
        distance_m: 300,
        duration_s: 100,
        graph_version: 'test',
        borders: [],
      }
    : undefined);

  const offers = await findRoadTripStopOffers([day], async () => [place], drive, 2000, 'test', new AbortController().signal);

  expect(offers).toEqual([]);
  expect(drive).toHaveBeenCalledTimes(2);
});

it('keeps the base route available when verification of an optional leg fails', async () => {
  const place = candidate('Castle', 48.002, 3);
  const drive = vi.fn().mockRejectedValue(new BffProblem('DEPENDENCY_UNAVAILABLE'));
  await expect(findRoadTripStopOffers([day], async () => [place], drive, 2000, 'test', new AbortController().signal))
    .resolves.toEqual([]);
});
