import { BffProblem } from '../../http/bff-problem.js';
import type { TransportMode } from '../providers/index.js';
import {
  isPointScheduleDate,
  isPointScheduleTimezone,
  routeUuid,
} from './route-input.js';

export type RouteTransportMode = TransportMode | 'ferry';

export interface VehicleFerry {
  crossingId: string;
  fromTerminalId: string;
  toTerminalId: string;
  geometryVersion: string;
  serviceDate: string;
  departureAt: string;
  arrivalAt: string;
  boardingCutoffAt: string;
  timezone: string;
  proofId: string;
  checkedAt: string;
  validUntil: string;
  sourceUrl: string;
}

function instant(value: unknown): number {
  if (typeof value !== 'string'
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(value)
    || !isPointScheduleDate(value.slice(0, 10))) {
    return NaN;
  }
  return Date.parse(value);
}

function isSourceUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 512 || /[\p{C}\s]/u.test(value)) {
    return false;
  }
  const parsed = URL.parse(value);
  return !!parsed && parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.search
    && !parsed.hash && !parsed.port;
}

export function readVehicleFerry(ferry: VehicleFerry): VehicleFerry {
  const {
    crossingId, fromTerminalId, toTerminalId, geometryVersion, serviceDate, departureAt, arrivalAt,
    boardingCutoffAt, timezone, proofId, checkedAt, validUntil, sourceUrl,
  } = ferry;
  if (typeof geometryVersion !== 'string' || !geometryVersion.trim() || geometryVersion.length > 256 || /\p{C}/u.test(geometryVersion)
    || !isPointScheduleDate(serviceDate) || !isPointScheduleTimezone(timezone) || !isSourceUrl(sourceUrl)) {
    throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
  }
  const departure = instant(departureAt);
  const arrival = instant(arrivalAt);
  const cutoff = instant(boardingCutoffAt);
  const checked = instant(checkedAt);
  const until = instant(validUntil);
  if (!(checked < until && until <= cutoff && cutoff <= departure && departure < arrival)
    || ![cutoff, departure, arrival].every(time => localDate(time, timezone) === serviceDate)) {
    throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
  }
  const from = routeUuid(fromTerminalId);
  const to = routeUuid(toTerminalId);
  if (from === to) {
    throw new BffProblem('INVALID_ROUTE_TOPOLOGY');
  }
  return {
    crossingId: routeUuid(crossingId),
    fromTerminalId: from,
    toTerminalId: to,
    geometryVersion,
    serviceDate,
    departureAt,
    arrivalAt,
    boardingCutoffAt,
    timezone,
    proofId: routeUuid(proofId),
    checkedAt,
    validUntil,
    sourceUrl,
  };
}

function localDate(time: number, timezone: string) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(time);
}

export function vehicleFerryPayload(ferry: VehicleFerry) {
  return {
    service_date: ferry.serviceDate,
    departure_at: ferry.departureAt,
    arrival_at: ferry.arrivalAt,
    boarding_cutoff_at: ferry.boardingCutoffAt,
    timezone: ferry.timezone,
    checked_at: ferry.checkedAt,
    valid_until: ferry.validUntil,
    source_url: ferry.sourceUrl,
  };
}
