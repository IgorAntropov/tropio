import {
  expect,
  it,
} from 'vitest';
import type { DrivingRoute } from '../src/ai/driving-itinerary.js';
import {
  buildDrivingItinerary,
  drivingRouteDistanceLimit,
  maximumDailyDrivingSeconds,
} from '../src/ai/driving-itinerary.js';
import type { LonLat } from '../src/geo/providers/geometry.js';

const signal = new AbortController().signal;
const graphVersion = 'live:test';
const hotelLookup = async () => [];

function stop(name: string, lon: number, lat = 0) {
  return { name, position: { lon, lat } };
}

function road(from: LonLat, to: LonLat, distanceM: number, durationS: number): DrivingRoute {
  return {
    geometry: [[from.lon, from.lat], [to.lon, to.lat]],
    distance_m: distanceM,
    duration_s: durationS,
    graph_version: graphVersion,
  };
}

it.each([
  [200_000, 9000],
  [700_000, 36_000],
])('keeps a direct road of %d meters and %d driving seconds in one day', async (distanceM, durationS) => {
  const from = stop('Start', 0);
  const to = stop('Destination', 3);
  const direct = { ...road(from.position, to.position, distanceM, durationS), borders: [{ from: 'CZ', to: 'DE' }] };
  const days = await buildDrivingItinerary(from, to, async () => direct, hotelLookup, signal);
  expect(days).toEqual([{
    from,
    to,
    route: direct,
    overnight: false,
  }]);
  expect(days[0]!.route).toBe(direct);
});

it('splits a 3000 km road into verified hotel nights and carries each hotel into the next day', async () => {
  const from = stop('Start', 0);
  const to = stop('Destination', 30);
  const hotelTargets: LonLat[] = [];
  const days = await buildDrivingItinerary(from, to, async (start, end) => {
    const distance = (end.lon - start.lon) * 100_000;
    return road(start, end, distance, distance * 0.045);
  }, async (position) => {
    hotelTargets.push(position);
    return [stop(`Hotel ${hotelTargets.length}`, position.lon, position.lat)];
  }, signal);
  expect(days).toHaveLength(4);
  expect(hotelTargets).toHaveLength(3);
  expect(days.map(day => day.overnight)).toEqual([true, true, true, false]);
  expect(Math.round(days.reduce((total, day) => total + day.route.distance_m, 0))).toBe(3_000_000);
  expect(days[0]!.from).toBe(from);
  expect(days.at(-1)!.to).toBe(to);
  for (const [index, day] of days.entries()) {
    expect(day.route.duration_s).toBeLessThanOrEqual(maximumDailyDrivingSeconds);
    if (index > 0) {
      expect(day.from).toBe(days[index - 1]!.to);
    }
  }
});

it('plans overnight stops through verified waypoints when the graph rejects a long route', async () => {
  const start = stop('Start', 0);
  const finish = stop('Destination', 30);
  const waypoint = stop('Road junction', 15).position;
  const waypointSearches: LonLat[] = [];
  const days = await buildDrivingItinerary(start, finish, async (from, to) => {
    const distance = Math.round((to.lon - from.lon) * 100_000);
    if (distance > 1_500_000) {
      return drivingRouteDistanceLimit;
    }
    if (distance > 0) {
      return road(from, to, distance, distance * 0.045);
    }
  }, async position => [stop('Hotel', position.lon)], signal, async (from, to) => {
    expect(from).toEqual(start.position);
    expect(to).toEqual(finish.position);
    waypointSearches.push(waypoint);
    return [waypoint];
  });

  expect(waypointSearches).toEqual([waypoint]);
  expect(days.map(day => day.to.name)).toEqual(['Hotel', 'Hotel', 'Hotel', 'Destination']);
  expect(days.every(day => day.route.duration_s <= maximumDailyDrivingSeconds)).toBe(true);
  expect(days.slice(1).map(day => day.route.geometry[0])).toEqual(days.slice(0, -1).map(day => day.route.geometry.at(-1)));
  expect(Math.round(days.reduce((total, day) => total + day.route.distance_m, 0))).toBe(3_000_000);
});

it('rejects a distance-limited route if the intermediate point cannot connect to the destination', async () => {
  const start = stop('Start', 0);
  const finish = stop('Destination', 30);
  const waypoint = stop('Road junction', 15).position;
  await expect(buildDrivingItinerary(start, finish, async (from, to) => {
    if (from === start.position && to === finish.position) {
      return drivingRouteDistanceLimit;
    }
    if (to === waypoint) {
      return road(from, to, 1_500_000, 55_000);
    }
  }, hotelLookup, signal, async () => [waypoint])).rejects.toMatchObject({ code: 'ROUTE_BUILD_UNAVAILABLE' });
});

it('looks for a fresh waypoint when a saved one is unreachable from an overnight stop', async () => {
  const start = stop('Start', 0);
  const finish = stop('Destination', 30);
  const searchedFrom: number[] = [];
  const days = await buildDrivingItinerary(start, finish, async (from, to) => {
    const distance = Math.round((to.lon - from.lon) * 100_000);
    if (distance > 1_500_000) {
      return drivingRouteDistanceLimit;
    }
    if (distance > 0 && !(from.lon > 0 && from.lon < 10 && to.lon === 15)) {
      return road(from, to, distance, distance * 0.045);
    }
  }, async position => [stop('Hotel', position.lon)], signal, async (from) => {
    searchedFrom.push(from.lon);
    return [{ lon: from.lon === 0 ? 15 : 17, lat: 0 }];
  });

  expect(searchedFrom).toEqual([0, expect.closeTo(7.5, 2)]);
  expect(days.at(-1)?.to).toBe(finish);
});

it('preserves a known crossing when the adjacent piece of road has incomplete border data', async () => {
  const start = stop('Start', 0);
  const waypoint = stop('Road junction', 8).position;
  const finish = stop('Destination', 16);
  const borders = [{ from: 'DE', to: 'AT' }];
  const days = await buildDrivingItinerary(start, finish, async (from, to) => {
    if (from === start.position && to === finish.position) {
      return drivingRouteDistanceLimit;
    }
    return { ...road(from, to, 800_000, 18_000), ...(to === waypoint ? { borders } : {}) };
  }, hotelLookup, signal, async () => [waypoint]);

  expect(days[0]!.route).toMatchObject({ borders, borderDataIncomplete: true });
});

it('skips hotels when the timed driving leg is too long, unavailable or causes no forward progress', async () => {
  const start = stop('Start', 0);
  const finish = stop('Destination', 10);
  const hotels = [stop('Too far', 9), stop('Unreachable', 8), stop('Backtrack', 7), stop('Reachable', 6)];
  const days = await buildDrivingItinerary(start, finish, async (from, to) => {
    if (to.lon === 8) {
      return;
    }
    const distance = (to.lon - from.lon) * 100_000;
    const duration = from.lon === 7 ? 55_000 : distance * 0.05;
    return road(from, to, distance, duration);
  }, async () => hotels, signal);
  expect(days.map(day => day.to.name)).toEqual(['Reachable', 'Destination']);
});

it('finds lodging beyond the balanced split when earlier parts of the road have none', async () => {
  const start = stop('Start', 0);
  const finish = stop('Destination', 10);
  const hotel = stop('Hotel after midpoint', 5.6);
  const searches: { lon: number; radiusKm?: number }[] = [];
  const days = await buildDrivingItinerary(start, finish, async (from, to) => {
    const distance = (to.lon - from.lon) * 100_000;
    return road(from, to, distance, distance * 0.0576);
  }, async (position, _signal, radiusKm) => {
    searches.push({ lon: position.lon, radiusKm });
    return position.lon > 5.5 && radiusKm === 35 ? [hotel] : [];
  }, signal);
  expect(searches[0]).toEqual({ lon: expect.closeTo(5), radiusKm: undefined });
  expect(days.map(day => day.to.name)).toEqual(['Hotel after midpoint', 'Destination']);
  expect(days.every(day => day.route.duration_s <= maximumDailyDrivingSeconds)).toBe(true);
});

it('rejects a large road detour for a hotel near the search point', async () => {
  const start = stop('Start', 0);
  const finish = stop('Destination', 10);
  const detour = stop('Far by road', 5);
  const hotel = stop('On the route', 6);
  const days = await buildDrivingItinerary(start, finish, async (from, to) => {
    const distance = (to.lon - from.lon) * 100_000 + (to === detour.position ? 90_000 : 0);
    return road(from, to, distance, distance * 0.056);
  }, async () => [detour, hotel], signal);
  expect(days.map(day => day.to.name)).toEqual(['On the route', 'Destination']);
});

it('fails a route when no verified hotel can be reached within the driving cap', async () => {
  const start = stop('Start', 0);
  const finish = stop('Destination', 10);
  const route = async (from: LonLat, to: LonLat) => road(from, to, 800_000, 40_000);
  await expect(buildDrivingItinerary(start, finish, route, async () => [stop('Too far', 9)], signal))
    .rejects.toMatchObject({ code: 'ROUTE_BUILD_UNAVAILABLE' });
});

it('takes the overnight search point from the road shape', async () => {
  const start = stop('Start', 0);
  const finish = stop('Destination', 10);
  const curve = stop('Mountain road', 5, 5);
  const lookup = async (position: LonLat) => {
    expect(position.lon).toBeCloseTo(curve.position.lon, 4);
    expect(position.lat).toBeCloseTo(curve.position.lat, 4);
    return [curve];
  };
  const days = await buildDrivingItinerary(start, finish, async (from, to) => {
    if (from === start.position && to === finish.position) {
      return { ...road(from, to, 700_000, 55_000), geometry: [[0, 0], [5, 5], [10, 0]] };
    }
    return road(from, to, 350_000, 27_500);
  }, lookup, signal);
  expect(days.map(day => day.to.name)).toEqual(['Mountain road', 'Destination']);
});

it('rejects a night stop if its road was calculated with a different graph', async () => {
  const from = stop('Start', 0);
  const to = stop('Destination', 10);
  const hotel = stop('Hotel', 6);
  await expect(buildDrivingItinerary(from, to, async (start, end) => end === to.position
    ? road(start, end, 900_000, 60_000)
    : { ...road(start, end, 450_000, 30_000), graph_version: 'changed-graph' }, async () => [hotel], signal))
    .rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
});

it('rejects overnight stops on disconnected carriageways and joins the next day to the accepted road snap', async () => {
  const start = stop('Start', 0);
  const finish = stop('Destination', 10);
  const disconnected = stop('Separate carriageways', 5);
  const hotel = stop('Hotel', 6);
  const onwardStarts: LonLat[] = [];
  const days = await buildDrivingItinerary(start, finish, async (from, to) => {
    if (to === finish.position && from === start.position) {
      return road(from, to, 800_000, 55_000);
    }
    if (to !== finish.position) {
      return road(from, { lon: to.lon + 0.00001, lat: to.lat }, 400_000, 27_500);
    }
    onwardStarts.push(from);
    const offset = from.lon < 6 ? 0.0001 : 0.00001;
    return { ...road({ lon: from.lon + offset, lat: from.lat }, to, 400_000, 27_500), borders: [{ from: 'DE', to: 'AT' }] };
  }, async () => [disconnected, hotel], signal);

  expect(onwardStarts).toEqual([{ lon: 5.00001, lat: 0 }, { lon: 6.00001, lat: 0 }]);
  expect(days[0]!.to).toBe(hotel);
  expect(days[1]!.from.position).toEqual({ lon: 6, lat: 0 });
  expect(days[0]!.route.geometry.at(-1)).toEqual([6.00001, 0]);
  expect(days[1]!.route.geometry[0]).toEqual(days[0]!.route.geometry.at(-1));
  expect(days[1]!.route).toMatchObject({ borders: [{ from: 'DE', to: 'AT' }] });
});

it('uses the pinned road point when splitting a later driving day again', async () => {
  const start = stop('Start', 0);
  const finish = stop('Destination', 15);
  const firstHotel = stop('First hotel', 5);
  const secondHotel = stop('Second hotel', 10);
  const onwardStarts: number[] = [];
  const days = await buildDrivingItinerary(start, finish, async (from, to) => {
    if (from.lon > 0) {
      onwardStarts.push(from.lon);
    }
    const distance = (to.lon - from.lon) * 100_000;
    const fromSnap = from.lon > 0 ? { lon: from.lon + 0.00001, lat: from.lat } : from;
    const toSnap = to !== finish.position ? { lon: to.lon + 0.00001, lat: to.lat } : to;
    return road(fromSnap, toSnap, distance, distance * 0.055);
  }, async position => [position.lon < 6 ? firstHotel : secondHotel], signal);

  expect(onwardStarts).toEqual([5.00001, 5.00001, 10.00001]);
  expect(days).toHaveLength(3);
  expect(days[1]!.route.geometry[0]).toEqual(days[0]!.route.geometry.at(-1));
  expect(days[2]!.route.geometry[0]).toEqual(days[1]!.route.geometry.at(-1));
});
