import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { requireSession } from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import {
  createOrganizationDepartureInput,
  createOrganizationTemplateInput,
  updateOrganizationTemplateInput,
} from './organization-template-input.js';
import { OrganizationTravel } from './organization-travel.js';
import { travelCommandContext } from './travel-command-context.js';
import { travelUuid } from './travel-input.js';

@Controller('organizations/:organizationId/templates')
export class OrganizationTravelController {
  constructor(
    @Inject(OrganizationTravel) private readonly travel: OrganizationTravel,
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
}
