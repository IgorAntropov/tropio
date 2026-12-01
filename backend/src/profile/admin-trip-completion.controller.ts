import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type {
  NodeRequest,
  NodeResponse,
} from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import {
  mutationSession,
  requireSession,
} from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { ProfileTrips } from '../travel/profile-trips.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';
import type { TravelEditor } from '../travel/travel.service.js';
import {
  completionRevocationReasons,
  TripCompletionRevocations,
} from '../travel/trip-completion-revocations.js';

function revocationInput(body: unknown) {
  const { expected_fact_version, reason_code } = fields(body, ['expected_fact_version', 'reason_code']);
  const reason = completionRevocationReasons.find(code => code === reason_code);
  if (typeof expected_fact_version !== 'number' || !Number.isSafeInteger(expected_fact_version)
    || expected_fact_version < 1 || !reason) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { expected_fact_version, reason_code: reason };
}

@Controller('admin')
export class AdminTripCompletionController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
    @Inject(ProfileTrips) private readonly trips: ProfileTrips,
    @Inject(TripCompletionRevocations) private readonly revocations: TripCompletionRevocations,
  ) {}

  private async ownerActor(token: string): Promise<TravelEditor> {
    const userId = await this.identity.requireOwner(token);
    return {
      userId,
      confirmSession: async () => {
        if (await this.identity.requireOwner(token) !== userId) {
          throw new BffProblem('SESSION_REQUIRED');
        }
      },
    };
  }

  @Get('trips/:tripId/participants/:participantId/completion')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async completion(@Req() request: NodeRequest, @Param('tripId') tripId: string, @Param('participantId') participantId: string) {
    const actor = await this.ownerActor(requireSession(request));
    const fact = await this.trips.completionFactState(travelUuid(participantId), travelUuid(tripId));
    await actor.confirmSession();
    if (!fact) {
      throw new BffProblem('NOT_FOUND');
    }
    return fact;
  }

  @Post('trip-completions/:completionId/revoke')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async revoke(
    @Req() request: NodeRequest,
    @Param('completionId') completionId: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    const actor = await this.ownerActor(mutationSession(request, this.settings.browserOrigin));
    requireJson(request);
    const key = travelUuid(request.headers['idempotency-key']);
    const requestId = response.getHeader('x-request-id');
    return this.revocations.revoke(actor, travelUuid(completionId), key, revocationInput(body),
      typeof requestId === 'string' ? requestId : undefined);
  }
}
