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
import { GeoPublicationService } from '../geo/publication/geo-publication.service.js';
import type { GeoManifest } from '../geo/publication/geo-publication.service.js';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import { requireSession } from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { DepartureChanges } from '../travel/departure-changes.js';
import { DepartureReschedules } from '../travel/departure-reschedules.js';
import {
  travelActor,
  travelCommandContext,
  travelReader,
} from '../travel/travel-command-context.js';
import {
  date,
  fields,
  requiredText,
  travelUuid,
} from '../travel/travel-input.js';

const changesPath = 'organizations/:organizationId/templates/:templateId/departures/:departureId/changes';

function departureScope(params: Record<string, string>) {
  return {
    organizationId: travelUuid(params.organizationId),
    templateId: travelUuid(params.templateId),
    departureId: travelUuid(params.departureId),
  };
}

@Controller(changesPath)
export class DepartureChangesController {
  constructor(
    @Inject(DepartureChanges) private readonly cancellations: DepartureChanges,
    @Inject(DepartureReschedules) private readonly reschedules: DepartureReschedules,
    @Inject(GeoPublicationService) private readonly geo: GeoPublicationService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  private readonly assertGeoSource = (source: GeoManifest) => this.geo.assertDepartureRescheduleSource(source);

  @Post('preview')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async preview(@Req() request: NodeRequest, @Param() params: Record<string, string>, @Body() input: unknown) {
    const editor = await travelActor(request, this.identity, this.settings.browserOrigin);
    requireJson(request);
    const scope = departureScope(params);
    const session = requireSession(request);
    const { action, explanation, new_start_date } = fields(input, ['action', 'explanation', 'new_start_date']);
    const reason = explanation === undefined ? null : requiredText(explanation, 500);
    if (action === 'cancel' && new_start_date === undefined) {
      return this.cancellations.preview(editor, scope, reason, session);
    }
    if (action === 'reschedule') {
      const newStartDate = date(new_start_date);
      if (newStartDate) {
        const { sessionId } = await this.identity.authenticateSession(session);
        return this.reschedules.preview(editor, scope, newStartDate, reason, sessionId, this.assertGeoSource);
      }
    }
    throw new BffProblem('INVALID_REQUEST');
  }

  @Post()
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async confirm(@Req() request: NodeRequest, @Param() params: Record<string, string>, @Body() input: unknown, @Res() response: NodeResponse) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    const { preview_token } = fields(input, ['preview_token']);
    const token = travelUuid(preview_token);
    const scope = departureScope(params);
    const session = requireSession(request);
    const { sessionId } = await this.identity.authenticateSession(session);
    const operation = await this.reschedules.confirm(editor, scope, key, token, sessionId, this.assertGeoSource);
    if (operation) {
      const { organizationId, templateId, departureId } = scope;
      response.setHeader('location', `/api/v1/organizations/${organizationId}/templates/${templateId}/departures/${departureId}/changes/${operation.operation_id}`);
      return response.status(202).json(operation);
    }
    const result = await this.cancellations.cancel(editor, scope, key, token, session);
    return response.status(200).json(result);
  }

  @Get(':operationId')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async status(@Req() request: NodeRequest, @Param() params: Record<string, string>) {
    const actor = await travelReader(request, this.identity);
    return this.reschedules.status(actor, departureScope(params), travelUuid(params.operationId));
  }
}
