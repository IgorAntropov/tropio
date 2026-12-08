import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { GeoDatabase } from '../src/geo/geo-database.js';
import { AiRouteImports } from '../src/geo/routes/ai-route-imports.js';
import type { AiRouteImport } from '../src/geo/routes/ai-route-imports.js';
import { routeEdit } from '../src/geo/routes/route-input.js';
import {
  readVehicleFerry,
  vehicleFerryPayload,
} from '../src/geo/routes/vehicle-ferry.js';
import type { VehicleFerry } from '../src/geo/routes/vehicle-ferry.js';

const crossingId = 'c3ad25b5-5254-46db-915c-3500159189de';
const fromTerminalId = '75acb5cd-e779-4732-8570-815656d1a42b';
const toTerminalId = '145c84f5-32d1-4eb9-a7ef-ce93670cfbc1';
const proofId = 'c0f7b063-fec6-41f0-81d1-ca3e74a0d81f';
const ferry: VehicleFerry = {
  crossingId,
  fromTerminalId,
  toTerminalId,
  geometryVersion: 'fixture-line',
  serviceDate: '2027-07-15',
  departureAt: '2027-07-15T12:00:00+07:00',
  arrivalAt: '2027-07-15T12:20:00+07:00',
  boardingCutoffAt: '2027-07-15T11:30:00+07:00',
  timezone: 'Asia/Tomsk',
  proofId,
  checkedAt: '2027-07-15T02:00:00Z',
  validUntil: '2027-07-15T02:15:00Z',
  sourceUrl: 'https://example.org/crossing',
};

const approach = { name: 'Старт', position: { lon: 84.92, lat: 56.42 }, sourceUrl: 'https://www.openstreetmap.org/node/1' };
const from = { name: 'Восточный причал', position: { lon: 84.97, lat: 56.45 }, terminalId: fromTerminalId };
const to = { name: 'Западный причал', position: { lon: 84.87, lat: 56.49 }, terminalId: toTerminalId };
const exit = { name: 'Финиш', position: { lon: 84.86, lat: 56.52 }, sourceUrl: 'https://www.openstreetmap.org/node/2' };
const input: AiRouteImport = {
  ownerId: crossingId,
  routeId: fromTerminalId,
  operationId: toTerminalId,
  graphVersion: 'test',
  stops: [approach, from, to, exit],
  segments: [
    {
      geometry: [[84.92, 56.42], [84.97, 56.45]],
      distance_m: 2000,
      duration_s: 300,
      transportMode: 'car',
    },
    {
      geometry: [[84.97, 56.45], [84.87, 56.49]],
      distance_m: 4000,
      duration_s: 1200,
      transportMode: 'ferry',
      ferry,
    },
    {
      geometry: [[84.87, 56.49], [84.86, 56.52]],
      distance_m: 4000,
      duration_s: 500,
      transportMode: 'car',
    },
  ],
};

describe('protected vehicle ferry geometry', () => {
  it('only exposes the itinerary fields in the track payload', () => {
    expect(vehicleFerryPayload(readVehicleFerry(ferry))).toEqual({
      service_date: ferry.serviceDate,
      departure_at: ferry.departureAt,
      arrival_at: ferry.arrivalAt,
      boarding_cutoff_at: ferry.boardingCutoffAt,
      timezone: ferry.timezone,
      checked_at: ferry.checkedAt,
      valid_until: ferry.validUntil,
      source_url: ferry.sourceUrl,
    });
  });

  it('rejects invalid proof times, overnight crossings and sensitive URLs', () => {
    for (const invalid of [
      { validUntil: ferry.checkedAt },
      { validUntil: ferry.departureAt },
      { arrivalAt: '2027-07-16T00:30:00+07:00' },
      { sourceUrl: 'https://example.org/crossing?proof=code' },
      { sourceUrl: 'https://user:password@example.org/crossing' },
    ]) {
      expect(() => readVehicleFerry({ ...ferry, ...invalid })).toThrow('INVALID_ROUTE_TOPOLOGY');
    }
  });

  it('rejects forged ferry edit input and mismatched terminal positions or identities before writing', async () => {
    const points = [from, to].map(({ position }) => ({ position }));
    expect(() => routeEdit({ route_revision_id: null, points, tracks: [{ build_mode: 'verified', transport_mode: 'ferry' }] }))
      .toThrow('INVALID_REQUEST');
    const transaction = vi.fn();
    const imports = new AiRouteImports({ transaction } as unknown as GeoDatabase);
    await expect(imports.write({ ...input, stops: [approach, { ...from, terminalId: toTerminalId }, to, exit] }))
      .rejects.toThrow('INVALID_ROUTE_TOPOLOGY');
    await expect(imports.write({ ...input, stops: [approach, { ...from, position: { lon: 84.970001, lat: 56.45 } }, to, exit] }))
      .rejects.toThrow('INVALID_ROUTE_TOPOLOGY');
    expect(transaction).not.toHaveBeenCalled();
  });
});
