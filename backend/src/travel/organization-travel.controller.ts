import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import { requireSession } from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { DepartureChanges } from './departure-changes.js';
import { DepartureSeries } from './departure-series.js';
import {
  organizationSeriesConfirmation,
  organizationSeriesSelection,
} from './organization-series-input.js';
import {
  createOrganizationDepartureInput,
  createOrganizationTemplateInput,
  updateOrganizationDeparturePriceInput,
  updateOrganizationTemplateInput,
} from './organization-template-input.js';
import { OrganizationTravel } from './organization-travel.js';
import {
  travelActor,
  travelCommandContext,
  travelReader,
} from './travel-command-context.js';
import {
  fields,
  requiredText,
  travelUuid,
} from './travel-input.js';

@Controller('organizations/:organizationId/templates')
export class OrganizationTravelController {
  constructor(
    @Inject(OrganizationTravel) private readonly travel: OrganizationTravel,
    @Inject(DepartureChanges) private readonly changes: DepartureChanges,
    @Inject(DepartureSeries) private readonly series: DepartureSeries,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly identitySettings: IdentitySettings,
  ) {}

  private commandContext(request: NodeRequest) {
    return travelCommandContext(request, this.identity, this.identitySettings.browserOrigin);
  }

  @Get()
  async listTemplates(@Req() request: NodeRequest, @Param('organizationId') organizationId: string) {
    const actorId = await this.identity.authenticate(requireSession(request));
    return this.travel.listTemplates(actorId, travelUuid(organizationId));
  }

  @Post()
  @HttpCode(201)
  async createTemplate(@Req() request: NodeRequest, @Param('organizationId') organizationId: string, @Body() input: unknown) {
    const { editor, key } = await this.commandContext(request);
    return this.travel.createTemplate(editor, travelUuid(organizationId), key, createOrganizationTemplateInput(input));
  }

  @Get(':templateId')
  async readTemplate(@Req() request: NodeRequest, @Param('organizationId') organizationId: string, @Param('templateId') templateId: string) {
    const actorId = await this.identity.authenticate(requireSession(request));
    return this.travel.readTemplate(actorId, travelUuid(organizationId), travelUuid(templateId));
  }

  @Patch(':templateId')
  async updateTemplate(
    @Req() request: NodeRequest,
    @Param('organizationId') organizationId: string,
    @Param('templateId') templateId: string,
    @Body() input: unknown,
  ) {
    const { editor, key } = await this.commandContext(request);
    return this.travel.updateTemplate(editor, travelUuid(organizationId), travelUuid(templateId), key, updateOrganizationTemplateInput(input));
  }

  @Get(':templateId/departures')
  async listDepartures(
    @Req() request: NodeRequest,
    @Param('organizationId') organizationId: string,
    @Param('templateId') templateId: string,
  ) {
    const actorId = await this.identity.authenticate(requireSession(request));
    return this.travel.listDepartures(actorId, travelUuid(organizationId), travelUuid(templateId));
  }

  @Post(':templateId/departures')
  @HttpCode(201)
  async createDeparture(
    @Req() request: NodeRequest,
    @Param('organizationId') organizationId: string,
    @Param('templateId') templateId: string,
    @Body() input: unknown,
  ) {
    const { editor, key } = await this.commandContext(request);
    return this.travel.createDeparture(editor, travelUuid(organizationId), travelUuid(templateId), key, createOrganizationDepartureInput(input));
  }

  @Patch(':templateId/departures/:departureId')
  async updateDeparturePrice(
    @Req() request: NodeRequest,
    @Param('organizationId') organizationId: string,
    @Param('templateId') templateId: string,
    @Param('departureId') departureId: string,
    @Body() input: unknown,
  ) {
    const { editor, key } = await this.commandContext(request);
    return this.travel.updatePrice(editor, travelUuid(organizationId), travelUuid(templateId), travelUuid(departureId),
      key, updateOrganizationDeparturePriceInput(input));
  }

  @Post(':templateId/departures/:departureId/changes/preview')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async previewDepartureChange(
    @Req() request: NodeRequest,
    @Param('organizationId') organizationId: string,
    @Param('templateId') templateId: string,
    @Param('departureId') departureId: string,
    @Body() input: unknown,
  ) {
    const editor = await travelActor(request, this.identity, this.identitySettings.browserOrigin);
    requireJson(request);
    const { action, explanation } = fields(input, ['action', 'explanation']);
    if (action !== 'cancel') {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.changes.preview(editor, {
      organizationId: travelUuid(organizationId),
      templateId: travelUuid(templateId),
      departureId: travelUuid(departureId),
    }, explanation === undefined ? null : requiredText(explanation, 500), requireSession(request));
  }

  @Post(':templateId/departures/:departureId/changes')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async confirmDepartureChange(
    @Req() request: NodeRequest,
    @Param('organizationId') organizationId: string,
    @Param('templateId') templateId: string,
    @Param('departureId') departureId: string,
    @Body() input: unknown,
  ) {
    const { editor, key } = await this.commandContext(request);
    const { preview_token } = fields(input, ['preview_token']);
    return this.changes.cancel(editor, {
      organizationId: travelUuid(organizationId),
      templateId: travelUuid(templateId),
      departureId: travelUuid(departureId),
    }, key, travelUuid(preview_token), requireSession(request));
  }

  @Post(':templateId/departures/:departureId/series/preview')
  @HttpCode(200)
  async previewSeries(
    @Req() request: NodeRequest,
    @Param('organizationId') organizationId: string,
    @Param('templateId') templateId: string,
    @Param('departureId') departureId: string,
    @Body() input: unknown,
  ) {
    const editor = await travelActor(request, this.identity, this.identitySettings.browserOrigin);
    requireJson(request);
    return this.series.preview(editor, this.seriesScope(editor.userId, organizationId, templateId, departureId),
      organizationSeriesSelection(input), requireSession(request));
  }

  @Post(':templateId/departures/:departureId/series')
  @HttpCode(201)
  async createSeries(
    @Req() request: NodeRequest,
    @Param('organizationId') organizationId: string,
    @Param('templateId') templateId: string,
    @Param('departureId') departureId: string,
    @Body() input: unknown,
  ) {
    const { editor, key } = await this.commandContext(request);
    const { selection, preview_token } = organizationSeriesConfirmation(input);
    return this.series.confirm(editor, this.seriesScope(editor.userId, organizationId, templateId, departureId),
      key, selection, preview_token, requireSession(request));
  }

  @Get(':templateId/departures/:departureId/series/:key')
  async readSeries(
    @Req() request: NodeRequest,
    @Param('organizationId') organizationId: string,
    @Param('templateId') templateId: string,
    @Param('departureId') departureId: string,
    @Param('key') key: string,
  ) {
    const editor = await travelReader(request, this.identity);
    return this.series.read(editor, this.seriesScope(editor.userId, organizationId, templateId, departureId), travelUuid(key));
  }

  private seriesScope(actorId: string, organizationId: string, templateId: string, departureId: string) {
    return {
      actorId,
      organizationId: travelUuid(organizationId),
      templateId: travelUuid(templateId),
      sourceId: travelUuid(departureId),
    };
  }
}
