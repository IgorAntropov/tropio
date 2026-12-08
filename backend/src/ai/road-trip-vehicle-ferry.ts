import type {
  GeoLine,
  LonLat,
} from '../geo/providers/geometry.js';
import {
  distanceBetween,
  lineDistance,
  validCoordinate,
} from '../geo/providers/geometry.js';
import { readVehicleFerry } from '../geo/routes/vehicle-ferry.js';
import type { VehicleFerry } from '../geo/routes/vehicle-ferry.js';
import type {
  AiImportDay,
  AiPreviewSection,
} from './ai-preview-versions.js';
import {
  drivingRouteDistanceLimit,
  maximumDailyDrivingSeconds,
} from './driving-itinerary.js';
import type { DrivingRoute } from './driving-itinerary.js';
import type {
  RoadTripContext,
  RoadTripExpense,
} from './road-trip-context.js';
import { crossingDateIn } from './road-trip-crossing-dialog.js';

type Vehicle = 'passenger_without_trailer';
type CrossingDirection = { crossingId: string; fromTerminalId: string; toTerminalId: string; reversed?: boolean };
export type FerrySelection = CrossingDirection & { serviceDate?: string; returnDate?: string; vehicle?: Vehicle };
type DateAndVehicle = { crossingId: string; serviceDate: string; vehicle: Vehicle; reversed: boolean };
type Terminal = { id: string; name: string; position: LonLat };
export type ConfirmedFerry = { facts: VehicleFerry; from: Terminal; to: Terminal; geometry: GeoLine; price?: RoadTripExpense; borders?: AiPreviewSection['borders'] };
type Offer = CrossingDirection & { name: string };
export type FerryStatus = 'confirmed' | 'unconfirmed' | 'does_not_fit';
export type FerryQuestion = 'service_date' | 'vehicle' | 'return_date';
type Drive = (from: LonLat, to: LonLat) => Promise<DrivingRoute | typeof drivingRouteDistanceLimit | undefined>;

export interface VehicleFerryProvider {
  offer(origin: string, destination: string): Offer | undefined;
  check(ownerId: string, lookup: DateAndVehicle, signal: AbortSignal): Promise<ConfirmedFerry | undefined>;
  recheck(ownerId: string, facts: VehicleFerry, geometry: GeoLine, signal: AbortSignal): Promise<boolean>;
}

const ferryCommand = /(?<!\p{L})(?:добавь|добавить|включи|включить|через|хочу на|едем на)(?!\p{L})/iu;
const ferryWord = /(?<!\p{L})паром\p{L}*(?!\p{L})/iu;
const genericFerryRequest = /^(?:(?:пожалуйста|да)[,!]?\s+)?(?:добавь|добавить|включи|включить|хочу на|едем на)\s+(?:(?:автомобильный|тестовый)\s+)?паром(?:\s+(?:на\s+\d|легков)|\s*[,.;!?]|$)/iu;
const ferryClause = /(?:^|(?<=[,;.!?]))\s*(?:(?:пожалуйста|да)[,!]?\s+)?(?:добавь|добавить|включи|включить|хочу на|едем на)\s+(?:(?:автомобильный|тестовый)\s+)?паром(?!\p{L})(?:[^,;.!?]|\.(?=\d))*/giu;
const omitFerry = /(?<!\p{L})(?:без парома|исключи паром|убери паром|пропусти паром)(?!\p{L})/iu;
const carWithoutTrailer = /(?<!\p{L})легков\p{L}*\s+(?:машин\p{L}*|автомобил\p{L}*|авто)(?!\p{L}).{0,30}(?:без прицепа)(?!\p{L})/iu;
const maximumTerminalSnapM = 2;
const earliestDriveSeconds = 8 * 3_600;
const daySeconds = 86_400;

export function ferryOffer(provider: VehicleFerryProvider | undefined, context: RoadTripContext) {
  if (context.origin && context.destination) {
    return provider?.offer(context.origin, context.destination);
  }
}

export function ferryQuestion(context: RoadTripContext): FerryQuestion | undefined {
  if (context.ferry) {
    return !context.ferry.serviceDate
      ? 'service_date'
      : !context.ferry.vehicle
          ? 'vehicle'
          : context.round_trip && !context.ferry.returnDate ? 'return_date' : undefined;
  }
}

export function withoutFerryClause(text: string) {
  return text.replace(ferryClause, ' ');
}

export function requestsFerryRefresh(text: string) {
  return /^(?:(?:пере)?проверь|обнови)\s+(?:(?:наш|тестовый|выбранный)\s+)?(?:паром|рейс)(?!\p{L})/iu.test(text.trim());
}

export function updateFerryContext(previous: RoadTripContext, next: RoadTripContext, text: string, offer: Offer | undefined) {
  const sameDirection = next.origin === previous.origin && next.destination === previous.destination;
  if (!sameDirection) {
    delete next.ferry;
    delete next.ferryDismissed;
    delete next.ferryOffered;
  }
  if (!offer) {
    delete next.ferry;
    return;
  }
  if (omitFerry.test(text)) {
    delete next.ferry;
    next.ferryDismissed = true;
    return;
  }
  const command = [...text.matchAll(ferryClause)].some(([clause]) => genericFerryRequest.test(clause.trim())) || (ferryWord.test(text) && ferryCommand.test(text)
    && text.toLowerCase().includes(offer.name.toLowerCase()));
  const existing = next.ferry;
  if (!command && !existing) {
    return;
  }
  const { crossingId, fromTerminalId, toTerminalId, reversed } = offer;
  const selection = {
    ...existing,
    crossingId,
    fromTerminalId,
    toTerminalId,
    reversed,
  };
  const dateQuestion = ferryQuestion(previous);
  const date = command || dateQuestion === 'service_date' || dateQuestion === 'return_date'
    || /(?<!\p{L})(?:дата парома|рейс|обратн\p{L}*\s+паром)(?!\p{L})/iu.test(text)
    ? crossingDateIn(text)
    : undefined;
  if (date && (dateQuestion === 'return_date' || (/(?<!\p{L})обратн\p{L}*(?!\p{L})/iu.test(text) && existing?.serviceDate))) {
    selection.returnDate = date;
  }
  else if (date) {
    selection.serviceDate = date;
  }
  if (/(?<!\p{L})(?:грузовик\p{L}*|автобус\p{L}*|с прицепом)(?!\p{L})/iu.test(text)) {
    delete selection.vehicle;
  }
  else if (carWithoutTrailer.test(text)) {
    selection.vehicle = 'passenger_without_trailer';
  }
  next.ferry = selection;
  delete next.ferryDismissed;
}

export function localFerryTime(time: string, timezone: string) {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(time));
  const part = (kind: Intl.DateTimeFormatPartTypes) => parts.find(({ type }) => type === kind)!.value;
  return {
    day: `${part('year')}-${part('month')}-${part('day')}`,
    second: Number(part('hour')) * 3600 + Number(part('minute')) * 60 + Number(part('second')),
  };
}

function near(coordinate: GeoLine[number], position: LonLat) {
  return distanceBetween({ lon: coordinate[0], lat: coordinate[1] }, position) <= maximumTerminalSnapM;
}

function exact(coordinate: GeoLine[number], position: LonLat) {
  return coordinate[0] === position.lon && coordinate[1] === position.lat;
}

function usableConfirmation(ferry: ConfirmedFerry, crossingId: string, date: string, fromTerminalId: string, toTerminalId: string) {
  const { facts, from, to, geometry } = ferry;
  try {
    readVehicleFerry(facts);
    const now = Date.now();
    return facts.crossingId === crossingId && facts.serviceDate === date && facts.fromTerminalId === fromTerminalId && facts.toTerminalId === toTerminalId
      && from.id === fromTerminalId && to.id === toTerminalId
      && Date.parse(facts.checkedAt) <= now && now < Date.parse(facts.validUntil) && geometry.length >= 2
      && geometry.every(([lon, lat]) => validCoordinate({ lon, lat })) && exact(geometry[0]!, from.position) && exact(geometry.at(-1)!, to.position);
  }
  catch {
    return false;
  }
}

export function moveFerryDate(date: string, days: number) {
  return new Date(Date.parse(date) + days * daySeconds * 1000).toISOString().slice(0, 10);
}

export async function confirmedFerry(provider: VehicleFerryProvider, ownerId: string, selection: FerrySelection, reversed: boolean, signal: AbortSignal) {
  const { crossingId, vehicle } = selection;
  const serviceDate = reversed ? selection.returnDate : selection.serviceDate;
  if (!serviceDate || !vehicle) {
    return;
  }
  const ferry = await provider.check(ownerId, {
    crossingId,
    serviceDate,
    vehicle,
    reversed: Boolean(selection.reversed) !== reversed,
  }, signal).catch(() => undefined);
  signal.throwIfAborted();
  const from = reversed ? selection.toTerminalId : selection.fromTerminalId;
  const to = reversed ? selection.fromTerminalId : selection.toTerminalId;
  return ferry && usableConfirmation(ferry, crossingId, serviceDate, from, to) ? ferry : undefined;
}

function secondsBefore(day: AiImportDay, index: number) {
  return day.sections.slice(0, index).reduce((total, section) => total + section.duration_s, 0)
    + day.stops.slice(0, index + 1).reduce((total, stop) => total + (stop.visitMinutes ?? 0) * 60, 0);
}

function secondsAfter(day: AiImportDay, index: number) {
  return day.sections.slice(index + 1).reduce((total, section) => total + section.duration_s, 0)
    + day.stops.slice(index + 1).reduce((total, stop) => total + (stop.visitMinutes ?? 0) * 60, 0);
}

export async function replaceRoadSection(day: AiImportDay, index: number, ferry: ConfirmedFerry, drive: Drive) {
  if (day.stops.length > 7 || day.sections.some(section => section.transportMode === 'ferry')) {
    return;
  }
  const section = day.sections[index];
  const startStop = day.stops[index]!.position;
  const finishStop = day.stops[index + 1]!.position;
  const start = section?.geometry[0] ?? [startStop.lon, startStop.lat];
  const finish = section?.geometry.at(-1) ?? [finishStop.lon, finishStop.lat];
  const { facts, from, to } = ferry;
  const approach = await drive({ lon: start[0], lat: start[1] }, from.position);
  const exit = approach && approach !== drivingRouteDistanceLimit
    ? await drive(to.position, { lon: finish[0], lat: finish[1] })
    : undefined;
  if (!approach || !exit || approach === drivingRouteDistanceLimit || exit === drivingRouteDistanceLimit
    || !near(approach.geometry[0]!, { lon: start[0], lat: start[1] }) || !near(approach.geometry.at(-1)!, from.position)
    || !near(exit.geometry[0]!, to.position) || !near(exit.geometry.at(-1)!, { lon: finish[0], lat: finish[1] })
    || approach.duration_s + exit.duration_s + day.sections.reduce((total, leg, legIndex) => total + (legIndex === index ? 0 : leg.duration_s), 0) > maximumDailyDrivingSeconds) {
    return;
  }
  const arriveAtTerminal = earliestDriveSeconds + secondsBefore(day, index) + approach.duration_s;
  const departure = localFerryTime(facts.departureAt, facts.timezone).second;
  if (arriveAtTerminal > localFerryTime(facts.boardingCutoffAt, facts.timezone).second
    || localFerryTime(facts.arrivalAt, facts.timezone).second + exit.duration_s + secondsAfter(day, index) >= daySeconds) {
    return;
  }
  const distance = lineDistance(ferry.geometry);
  if (!(distance > 0)) {
    return;
  }
  const water: AiPreviewSection = {
    transportMode: 'ferry',
    ferry: facts,
    geometry: ferry.geometry,
    distance_m: distance,
    duration_s: (Date.parse(facts.arrivalAt) - Date.parse(facts.departureAt)) / 1000,
    borders: ferry.borders,
    toll: false,
  };
  const terminalStop = ({ id, name, position }: Terminal) => ({
    id,
    name,
    position,
    terminalId: id,
    category: 'ferry_terminal',
    sourceUrl: facts.sourceUrl,
  });
  const result: AiImportDay = {
    ...day,
    localDate: facts.serviceDate,
    ferryWaitSeconds: Math.round(departure - arriveAtTerminal),
    stops: [...day.stops.slice(0, index + 1), terminalStop(from), terminalStop(to), ...day.stops.slice(index + 1)],
    sections: [
      ...day.sections.slice(0, index),
      { ...approach, transportMode: 'car', geometry: [start, ...approach.geometry.slice(1, -1), ferry.geometry[0]!] },
      water,
      { ...exit, transportMode: 'car', geometry: [ferry.geometry.at(-1)!, ...exit.geometry.slice(1, -1), finish] },
      ...day.sections.slice(index + 1),
    ],
  };
  return result;
}
