import { setTimeout as delay } from 'node:timers/promises';
import type { GeoProviders } from '../geo/providers/index.js';
import type { AiRouteImports } from '../geo/routes/ai-route-imports.js';
import { BffProblem } from '../http/bff-problem.js';
import type { AiDraftImports } from '../travel/ai-draft-imports.js';
import type { TravelEditor } from '../travel/travel.service.js';
import {
  aiCities,
  tripTitle,
} from './ai-destinations.js';
import type { AiPreviewVersions } from './ai-preview-versions.js';
import {
  earliestFerryDeadline,
  usesUnverifiedIceRoad,
} from './ai-preview-versions.js';
import type { VehicleFerryProvider } from './road-trip-vehicle-ferry.js';

type Version = ReturnType<AiPreviewVersions['read']>;

export class AiPreviewConfirmation {
  private readonly active = new Map<string, Promise<string>>();

  constructor(
    private readonly versions: AiPreviewVersions,
    private readonly drafts: Pick<AiDraftImports, 'find' | 'reserve' | 'finish'>,
    private readonly routes: Pick<AiRouteImports, 'write'>,
    private readonly geo: Pick<GeoProviders, 'routingGraph'>,
    private readonly routeIntervalMs = 1100,
    private readonly vehicleFerry?: VehicleFerryProvider,
  ) {}

  async confirm(editor: TravelEditor, token: string) {
    const version = this.versions.read(token, editor.userId);
    if (version.roadTrip?.save_unavailable) {
      throw new BffProblem('AI_ROAD_TRIP_PREVIEW_ONLY');
    }
    const existing = this.active.get(version.versionId);
    if (existing) {
      return { trip_id: await existing, version_id: version.versionId };
    }
    const pending = this.apply(editor, version);
    this.active.set(version.versionId, pending);
    try {
      return { trip_id: await pending, version_id: version.versionId };
    }
    finally {
      this.active.delete(version.versionId);
    }
  }

  private async apply(editor: TravelEditor, version: Version): Promise<string> {
    const { userId } = editor;
    const { days, versionId, graphVersion } = version;
    const existing = await this.drafts.find(userId, versionId);
    if (existing?.ready) {
      return existing.tripId;
    }
    if (!existing && Date.now() >= version.expiresAt) {
      throw new BffProblem('NOT_FOUND');
    }
    const signal = AbortSignal.timeout(30_000);
    const ferryDeadline = earliestFerryDeadline(days);
    if (usesUnverifiedIceRoad(days) || await this.geo.routingGraph(signal) !== graphVersion || !await this.ferriesCurrent(version, ferryDeadline, signal)) {
      return this.readyOrStale(userId, versionId);
    }
    const reserved = existing ?? await this.drafts.reserve(editor, versionId, days.length);
    if (reserved.ready) {
      return reserved.tripId;
    }
    const confirmedDays = [];
    for (const [index, day] of days.entries()) {
      signal.throwIfAborted();
      const { routeId } = reserved.days[index]!;
      const routeRevisionId = await this.routes.write({
        routeId,
        ownerId: userId,
        operationId: versionId,
        graphVersion,
        stops: day.stops,
        segments: day.sections,
      });
      confirmedDays.push({ description: day.description, routeRevisionId, ...(day.localDate ? { localDate: day.localDate } : {}) });
    }
    await delay(this.routeIntervalMs, undefined, { signal });
    if (await this.geo.routingGraph(signal) !== graphVersion || !await this.ferriesCurrent(version, ferryDeadline, signal)) {
      return this.readyOrStale(userId, versionId);
    }
    const city = version.city ?? 'Томск';
    const pilot = aiCities.find(item => item === city);
    const title = version.originCity
      ? `${version.originCity} → ${city}`
      : version.transportMode === 'bicycle'
        ? `Веломаршрут · ${city}`
        : days.length === 3 && pilot
          ? tripTitle(pilot)
          : days.length === 3 ? `Три пеших дня · ${city}` : `Пеший маршрут · ${city}`;
    const draftTitle = title.slice(0, 120);
    return ferryDeadline === undefined
      ? this.drafts.finish(editor, versionId, draftTitle, confirmedDays)
      : this.drafts.finish(editor, versionId, draftTitle, confirmedDays, ferryDeadline);
  }

  private async ferriesCurrent(version: Version, deadline: number | undefined, signal: AbortSignal) {
    for (const day of version.days) {
      for (const { ferry, geometry, transportMode } of day.sections) {
        if (transportMode !== 'ferry' && !ferry) {
          continue;
        }
        if (transportMode !== 'ferry' || !ferry || !this.vehicleFerry || day.localDate !== ferry.serviceDate
          || !(Date.now() < (deadline ?? 0))
          || !await this.vehicleFerry.recheck(version.ownerId, ferry, geometry, signal).catch(() => false)) {
          return false;
        }
      }
    }
    return deadline === undefined || Date.now() < deadline;
  }

  private async readyOrStale(ownerId: string, versionId: string): Promise<string> {
    const current = await this.drafts.find(ownerId, versionId);
    if (current?.ready) {
      return current.tripId;
    }
    throw new BffProblem('AI_PREVIEW_STALE');
  }
}
