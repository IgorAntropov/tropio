import { createHash } from 'node:crypto';
import type { GeoLine } from '../geo/providers/geometry.js';
import type { VehicleFerryProvider } from './road-trip-vehicle-ferry.js';

const crossingId = '971405c5-8993-4795-9d4c-9e83fe374dae';
const sourceUrl = 'https://example.org/tropio-test-ferry';
const timezone = 'Asia/Tomsk';
const terminals = {
  right: { id: 'b345875f-1a73-431f-83e4-d54f811adad2', name: 'Причал у Лагерного сада', position: { lon: 84.9345, lat: 56.4524 } },
  left: { id: '50400410-67c4-4c93-b4dc-5a6062d8feb6', name: 'Причал на левом берегу', position: { lon: 84.9095, lat: 56.4569 } },
};
const rightToLeft: GeoLine = [[84.9345, 56.4524], [84.928, 56.4532], [84.917, 56.4555], [84.9095, 56.4569]];

function fixtureProofId(owner: string, from: string, date: string) {
  const hex = createHash('sha256').update(JSON.stringify([owner, crossingId, from, date])).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

type SailingDates = { outbound: string; return: string };

function observation(ownerId: string, date: string, reversed: boolean, now: number, dates: SailingDates) {
  if (date !== (reversed ? dates.return : dates.outbound)) {
    return;
  }
  const [from, to] = reversed ? [terminals.left, terminals.right] : [terminals.right, terminals.left];
  const geometry = reversed ? rightToLeft.toReversed() : rightToLeft;
  const boardingCutoffAt = `${date}T11:30:00+07:00`;
  return {
    from,
    to,
    geometry,
    borders: [],
    price: { amount: 1_200, currency: 'RUB' as const },
    facts: {
      crossingId,
      fromTerminalId: from.id,
      toTerminalId: to.id,
      geometryVersion: `fixture/${createHash('sha256').update(JSON.stringify(geometry)).digest('hex')}`,
      serviceDate: date,
      departureAt: `${date}T12:00:00+07:00`,
      arrivalAt: `${date}T12:20:00+07:00`,
      boardingCutoffAt,
      timezone,
      proofId: fixtureProofId(ownerId, from.id, date),
      checkedAt: new Date(now).toISOString(),
      validUntil: new Date(Math.min(Date.parse(boardingCutoffAt), now + 15 * 60_000)).toISOString(),
      sourceUrl,
    },
  };
}

export function createTestVehicleFerry(now = Date.now, dates: SailingDates = { outbound: '2027-07-15', return: '2027-07-16' }): VehicleFerryProvider {
  return {
    offer(origin, destination) {
      const direction = [origin, destination].map(city => city.toLowerCase().split(',')[0]!.trim().replace(/^томск[аеу]$/u, 'томск')).join(' → ');
      if (direction === 'томск → мельниково' || direction === 'мельниково → томск') {
        const reversed = direction.startsWith('мельниково');
        return {
          crossingId,
          name: 'Тестовый паром через Томь',
          reversed,
          fromTerminalId: reversed ? terminals.left.id : terminals.right.id,
          toTerminalId: reversed ? terminals.right.id : terminals.left.id,
        };
      }
    },
    async check(ownerId, lookup, signal) {
      signal.throwIfAborted();
      if (lookup.crossingId === crossingId && lookup.vehicle === 'passenger_without_trailer') {
        return observation(ownerId, lookup.serviceDate, lookup.reversed, now(), dates);
      }
    },
    async recheck(ownerId, facts, geometry, signal) {
      signal.throwIfAborted();
      const checkedAt = now();
      const current = observation(ownerId, facts.serviceDate, facts.fromTerminalId === terminals.left.id, checkedAt, dates);
      if (!current || !(checkedAt < Date.parse(facts.validUntil) && checkedAt < Date.parse(current.facts.validUntil))) {
        return false;
      }
      return Object.entries(current.facts).every(([key, value]) => key === 'checkedAt' || key === 'validUntil' || value === facts[key as keyof typeof facts])
        && JSON.stringify(geometry) === JSON.stringify(current.geometry);
    },
  };
}
