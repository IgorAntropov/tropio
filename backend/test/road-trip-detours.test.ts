import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { AiImportDay } from '../src/ai/ai-preview-versions.js';
import type { DrivingRoute } from '../src/ai/driving-itinerary.js';
import type { AiCandidate } from '../src/ai/preview-providers.js';
import { addRoadTripDetour } from '../src/ai/road-trip-detours.js';
import type { GeoLine } from '../src/geo/providers/geometry.js';

const graphVersion = 'version/1';
const departure = { lon: 80, lat: 55 };
const junction = { lon: 80.4, lat: 55 };
const arrival = { lon: 80.8, lat: 55 };
const attraction = { lon: 80.4, lat: 55.06 };
const base: GeoLine = [[80, 55], [80.4, 55], [80.8, 55]];
const outward: GeoLine = [[80.4, 55], [80.53, 55.04], [80.4, 55.06]];
const inward: GeoLine = [[80.4, 55.06], [80.42, 55.035], [80.4, 55]];
const place: AiCandidate = {
  id: '955aa416-226f-4e84-9c0d-ee680c3a96ab',
  name: 'Музей',
  category: 'museum',
  area: 'По пути',
  sourceUrl: 'https://www.openstreetmap.org/node/7',
  position: attraction,
};

function route(geometry: GeoLine, distance_m: number, duration_s = 1_800): DrivingRoute {
  return {
    geometry,
    distance_m,
    duration_s,
    graph_version: graphVersion,
    borders: [],
  };
}

function itinerary(duration_s = 21_600): AiImportDay {
  return {
    description: 'Переезд',
    endsAtHotel: true,
    stops: [{ name: 'Старт', position: departure }, { name: 'Гостиница', position: arrival }],
    sections: [{ ...route(base, 51_200, duration_s), transportMode: 'car', borders: [{ from: 'RU', to: 'KZ' }] }],
  };
}

function multiSectionItinerary(duration_s = 21_600): AiImportDay {
  const day = itinerary(duration_s);
  const start = { name: 'Начало дня', position: { lon: 79.8, lat: 55 } };
  return {
    ...day,
    stops: [start, ...day.stops],
    sections: [{ ...route([[79.8, 55], [80, 55]], 12_800, 4_000), transportMode: 'car' }, ...day.sections],
  };
}

describe('road trip roadside stops', () => {
  it('uses the verified road distance and adds the complete return to the same road', async () => {
    const original = itinerary();
    const drive = vi.fn()
      .mockResolvedValueOnce(route(outward, 19_500))
      .mockResolvedValueOnce(route(inward, 8_000));

    const result = await addRoadTripDetour(original, [place], drive, 20_000, graphVersion);

    expect(drive.mock.calls).toEqual([[junction, attraction], [attraction, junction]]);
    expect(result.detour).toEqual({ place_id: place.id, distance_from_route_m: 19_500, added_distance_m: 27_500 });
    expect(result.day.stops).toEqual([original.stops[0], place, original.stops[1]]);
    expect(result.day.sections.map(section => section.geometry)).toEqual([
      [[80, 55], [80.4, 55], [80.53, 55.04], [80.4, 55.06]],
      [[80.4, 55.06], [80.42, 55.035], [80.4, 55], [80.8, 55]],
    ]);
    expect(result.day.sections.reduce((sum, section) => sum + section.distance_m, 0)).toBe(78_700);
    expect(result.day.sections.reduce((sum, section) => sum + section.duration_s, 0)).toBe(25_200);
    expect(result.day.sections.flatMap(section => section.borders ?? [])).toEqual([{ from: 'RU', to: 'KZ' }]);
    expect(result.day.endsAtHotel).toBe(true);
  });

  it.each([
    [true, false, false, [true, undefined]],
    [false, false, true, [true, undefined]],
    [undefined, true, true, [true, undefined]],
    [false, undefined, false, [undefined, undefined]],
    [false, false, false, [false, false]],
  ])('retains the combined toll marker when splitting a detour (%s, %s, %s)', async (baseToll, outboundToll, inboundToll, expected) => {
    const original = itinerary();
    const day = { ...original, sections: original.sections.map(section => ({ ...section, toll: baseToll })) };
    const drive = vi.fn()
      .mockResolvedValueOnce({ ...route(outward, 19_500), toll: outboundToll })
      .mockResolvedValueOnce({ ...route(inward, 8_000), toll: inboundToll });

    const result = await addRoadTripDetour(day, [place], drive, 20_000, graphVersion);

    expect(result.day.sections.map(section => section.toll)).toEqual(expected);
  });

  it('rejects a place close on the map when the road access exceeds the limit', async () => {
    const original = itinerary();
    const drive = vi.fn().mockResolvedValueOnce(route(outward, 20_001));

    expect(await addRoadTripDetour(original, [place], drive, 20_000, graphVersion)).toEqual({ day: original });
    expect(drive).toHaveBeenCalledOnce();
  });

  it('rejects a longer road back and a return that does not reach the base route', async () => {
    const original = itinerary();
    const longerReturn = vi.fn().mockResolvedValueOnce(route(outward, 19_500)).mockResolvedValueOnce(route(inward, 20_001));
    const disconnectedReturn = vi.fn().mockResolvedValueOnce(route(outward, 19_500))
      .mockResolvedValueOnce(route([[80.4, 55.06], [80.4001, 55]], 8_000));

    expect(await addRoadTripDetour(original, [place], longerReturn, 20_000, graphVersion)).toEqual({ day: original });
    expect(await addRoadTripDetour(original, [place], disconnectedReturn, 20_000, graphVersion)).toEqual({ day: original });
  });

  it('takes the complete extra driving time into account before adding the stop', async () => {
    const original = itinerary(35_000);
    const drive = vi.fn().mockResolvedValueOnce(route(outward, 19_500, 300)).mockResolvedValueOnce(route(inward, 8_000, 701));

    expect(await addRoadTripDetour(original, [place], drive, 20_000, graphVersion)).toEqual({ day: original });
  });

  it('inserts the stop into the nearest of multiple car sections and preserves the other sections', async () => {
    const original = multiSectionItinerary();
    const drive = vi.fn().mockResolvedValueOnce(route(outward, 19_500)).mockResolvedValueOnce(route(inward, 8_000));

    const result = await addRoadTripDetour(original, [place], drive, 20_000, graphVersion);

    expect(drive.mock.calls).toEqual([[junction, attraction], [attraction, junction]]);
    expect(result.day.stops).toEqual([...original.stops.slice(0, 2), place, original.stops[2]]);
    expect(result.day.sections[0]).toBe(original.sections[0]);
    expect(result.day.sections[1]?.geometry[0]).toEqual(result.day.sections[0]?.geometry.at(-1));
    expect(result.day.sections[2]?.geometry[0]).toEqual(result.day.sections[1]?.geometry.at(-1));
    expect(result.day.sections[2]?.geometry.at(-1)).toEqual(original.sections[1]?.geometry.at(-1));
    expect(result.day.sections.reduce((sum, section) => sum + section.distance_m, 0)).toBe(91_500);
    expect(result.day.sections.reduce((sum, section) => sum + section.duration_s, 0)).toBe(29_200);
  });

  it('counts driving in untouched car sections against the daily limit', async () => {
    const original = multiSectionItinerary(30_000);
    const drive = vi.fn().mockResolvedValueOnce(route(outward, 19_500, 300)).mockResolvedValueOnce(route(inward, 8_000, 1_701));

    expect(await addRoadTripDetour(original, [place], drive, 20_000, graphVersion)).toEqual({ day: original });
    expect(drive).toHaveBeenCalledTimes(2);
  });

  it('declines an attraction when the snapped road endpoint is more than 50 m away', async () => {
    const original = itinerary();
    const drive = vi.fn()
      .mockResolvedValueOnce(route([[80.4, 55], [80.4, 55.061]], 19_500))
      .mockResolvedValueOnce(route([[80.4, 55.061], [80.4, 55]], 8_000));

    expect(await addRoadTripDetour(original, [place], drive, 20_000, graphVersion)).toEqual({ day: original });
    expect(drive).toHaveBeenCalledOnce();
  });

  it('stops the calculation if a detour was routed on a different graph', async () => {
    const drive = vi.fn().mockResolvedValueOnce({ ...route(outward, 19_500), graph_version: 'version/2' });

    await expect(addRoadTripDetour(itinerary(), [place], drive, 20_000, graphVersion)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
  });
});
