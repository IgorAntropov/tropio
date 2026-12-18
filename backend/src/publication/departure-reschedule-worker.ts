import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { GeoPublicationService } from '../geo/publication/geo-publication.service.js';
import { BffProblem } from '../http/bff-problem.js';
import { IdentityService } from '../identity/identity.service.js';
import { DepartureReschedules } from '../travel/departure-reschedules.js';
import type { Job } from '../travel/publication.service.js';

const terminalFailures = new Set([
  'INVALID_PUBLICATION_MANIFEST', 'NOT_FOUND', 'POI_PUBLICATION_RESTRICTED', 'PUBLICATION_CANCELLED',
  'PUBLICATION_PRECONDITION_FAILED', 'ROUTE_NOT_READY', 'ROUTE_REVISION_CONFLICT', 'SESSION_REQUIRED',
  'TRIP_DEPARTURE_DATES_CONFLICT', 'TRIP_REVISION_CONFLICT',
]);

@Injectable()
export class DepartureRescheduleWorker {
  private readonly logger = new Logger(DepartureRescheduleWorker.name);

  constructor(
    @Inject(DepartureReschedules) private readonly travel: DepartureReschedules,
    @Inject(GeoPublicationService) private readonly geo: GeoPublicationService,
    @Inject(IdentityService) private readonly identity: IdentityService,
  ) {}

  private async prepare(job: Job) {
    try {
      const plan = await this.travel.preparation(job);
      if (!plan) {
        return;
      }
      const { source, calendarDays, timeZone } = plan;
      const target = await this.geo.prepareDepartureReschedule(source, job.id, calendarDays, timeZone);
      const committed = await this.geo.commitDepartureReschedule(source, target, (verified, assertGeoHeld) =>
        this.travel.commit(job, target, verified, (userId, sessionId) => this.identity.isSessionActive(userId, sessionId), assertGeoHeld));
      if (committed) {
        await this.travel.acknowledgeAdoption(job);
      }
    }
    catch (error) {
      if (error instanceof BffProblem && terminalFailures.has(error.code)) {
        await this.travel.fail(job, error.code);
      }
      else {
        this.logger.warn(`Departure reschedule ${job.id} awaits retry`);
      }
    }
  }

  private async adopt(job: Job) {
    try {
      const plan = await this.travel.adoption(job);
      if (plan) {
        await this.geo.adoptDepartureReschedule(plan.source, plan.target);
        await this.travel.acknowledgeAdoption(job);
      }
    }
    catch {
      this.logger.warn(`Departure reschedule ${job.id} awaits Geo acknowledgement`);
    }
  }

  async runOnce() {
    const adoption = await this.travel.claim('adopt');
    if (adoption) {
      await this.adopt(adoption);
    }
    const preparation = await this.travel.claim('prepare');
    if (preparation) {
      await this.prepare(preparation);
    }
    return Boolean(adoption || preparation);
  }
}
