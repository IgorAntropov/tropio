import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type {
  NodeRequest,
  NodeResponse,
} from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import {
  readToken,
  requireSession,
  sessionCookie,
} from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { PublicationService } from '../travel/publication.service.js';
import {
  travelActor,
  travelCommandContext,
} from '../travel/travel-command-context.js';
import {
  accountTripsInput,
  admissionMode,
  fields,
  routeInput,
  travelUuid,
} from '../travel/travel-input.js';
import { CatalogService } from './catalog.service.js';
import {
  applicationTripIds,
  catalogInput,
  publishInput,
  routeGeometryInput,
  routeReadInput,
  unpublishInput,
} from './publication-input.js';

@Controller()
export class PublicationController {
  constructor(
    @Inject(PublicationService) private readonly publication: PublicationService,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  @Post('trips/:tripId/publish')
  async publish(
    @Param('tripId') id: string, @Body() body: unknown, @Req() request: NodeRequest, @Res() response: NodeResponse,
  ) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    const tripId = travelUuid(id);
    const operation = await this.publication.publish(editor, tripId, key, publishInput(body));
    if (operation.status === 'pending') {
      response.setHeader('location', `/api/v1/trips/${tripId}/publication-operations/${operation.operation_id}`);
    }
    response.status(operation.status === 'pending' ? 202 : 200).json(operation);
  }

  @Get('trips/:tripId/publication-operations/:operationId')
  async status(@Param('tripId') id: string, @Param('operationId') operation: string, @Req() request: NodeRequest) {
    const userId = await this.identity.authenticate(requireSession(request));
    return this.publication.status(userId, travelUuid(id), travelUuid(operation));
  }

  @Post('trips/:tripId/unpublish')
  @HttpCode(200)
  async unpublish(@Param('tripId') id: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    return this.publication.unpublish(editor, travelUuid(id), key, unpublishInput(body));
  }

  @Post('trips/:tripId/archive')
  @HttpCode(200)
  async archive(@Param('tripId') id: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    return this.publication.archive(editor, travelUuid(id), key, routeInput(body));
  }

  @Get('trips/:tripId/roster')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async roster(@Param('tripId') tripId: string, @Req() request: NodeRequest) {
    const viewerId = await this.identity.authenticate(requireSession(request));
    return this.catalog.roster(travelUuid(tripId), viewerId);
  }

  @Get('trips/:tripId/invitation')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async invitationForOwner(@Param('tripId') tripId: string, @Req() request: NodeRequest) {
    const viewerId = await this.identity.authenticate(requireSession(request));
    return this.catalog.invitationForOwner(travelUuid(tripId), viewerId);
  }

  @Post('trips/:tripId/invitation')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async createInvitation(@Param('tripId') tripId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const { editor, key } = await travelCommandContext(request, this.identity, this.settings.browserOrigin);
    fields(body, []);
    return this.catalog.createInvitation(travelUuid(tripId), editor, key);
  }

  @Delete('trips/:tripId/invitation/:invitationId')
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  async revokeInvitation(@Param('tripId') tripId: string, @Param('invitationId') invitationId: string, @Req() request: NodeRequest) {
    const editor = await travelActor(request, this.identity, this.settings.browserOrigin);
    await this.catalog.revokeInvitation(travelUuid(tripId), travelUuid(invitationId), editor);
  }

  @Get('trip-invitations/:invitationId')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async invitation(@Param('invitationId') invitationId: string, @Req() request: NodeRequest) {
    const viewerId = await this.identity.optionalViewer(readToken(request, sessionCookie));
    return this.catalog.invitation(travelUuid(invitationId), viewerId);
  }

  @Post('trip-invitations/:invitationId/participation')
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  async acceptInvitation(@Param('invitationId') invitationId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const applicant = await travelActor(request, this.identity, this.settings.browserOrigin);
    requireJson(request);
    const { admission_mode } = fields(body, ['admission_mode']);
    return this.catalog.acceptInvitation(travelUuid(invitationId), applicant, admissionMode(admission_mode));
  }

  @Put('trips/:tripId/roster/:entryId')
  @HttpCode(204)
  @Header('Cache-Control', 'private, no-store')
  async decideRoster(@Param('tripId') tripId: string, @Param('entryId') entryId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const editor = await travelActor(request, this.identity, this.settings.browserOrigin);
    requireJson(request);
    const { action } = fields(body, ['action']);
    if (action !== 'accept' && action !== 'decline' && action !== 'remove') {
      throw new BffProblem('INVALID_REQUEST');
    }
    await this.catalog.decideRoster(travelUuid(tripId), editor, travelUuid(entryId), action);
  }

  @Get('me/trips')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async accountTrips(@Query() query: unknown, @Req() request: NodeRequest) {
    const viewerId = await this.identity.authenticate(requireSession(request));
    return this.catalog.accountTrips(viewerId, accountTripsInput(query));
  }

  @Get('me/favorites/:tripId')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async favorite(@Param('tripId') tripId: string, @Req() request: NodeRequest) {
    const viewerId = await this.identity.authenticate(requireSession(request));
    return { viewer_id: viewerId, saved: await this.catalog.favorite(viewerId, travelUuid(tripId)) };
  }

  @Put('me/favorites/:tripId')
  @Header('Cache-Control', 'private, no-store')
  async setFavorite(@Param('tripId') tripId: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const editor = await travelActor(request, this.identity, this.settings.browserOrigin);
    requireJson(request);
    const { saved } = fields(body, ['saved']);
    if (typeof saved !== 'boolean') {
      throw new BffProblem('INVALID_REQUEST');
    }
    return { viewer_id: editor.userId, saved: await this.catalog.setFavorite(travelUuid(tripId), editor, saved) };
  }

  @Get('catalog/trips')
  list(@Query() query: unknown) {
    return this.catalog.list(catalogInput(query));
  }

  @Get('catalog/filter-options')
  filterOptions(@Query() query: unknown) {
    fields(query, []);
    return this.catalog.filterOptions();
  }

  @Post('trips/:tripId/applications')
  @HttpCode(200)
  async apply(@Param('tripId') id: string, @Body() body: unknown, @Req() request: NodeRequest) {
    const applicant = await travelActor(request, this.identity, this.settings.browserOrigin);
    if (request.headers['content-type'] || Number(request.headers['content-length']) > 0 || request.headers['transfer-encoding']) {
      requireJson(request);
    }
    const input = fields(body === undefined ? {} : body, ['admission_mode']);
    return this.catalog.apply(travelUuid(id), applicant, input.admission_mode === undefined ? 'request' : admissionMode(input.admission_mode));
  }

  @Get('catalog/participation')
  @Header('Cache-Control', 'private, no-store')
  async participation(@Query() query: unknown, @Req() request: NodeRequest, @Res({ passthrough: true }) response: NodeResponse) {
    response.setHeader('vary', 'Cookie');
    const ids = applicationTripIds(query);
    const viewer_id = await this.identity.optionalViewer(readToken(request, sessionCookie));
    const participation = viewer_id
      ? await this.catalog.participation(viewer_id, ids)
      : {
          trip_ids: [],
          joined_trip_ids: [],
          saved_trip_ids: [],
          owned_trip_ids: [],
        };
    return { viewer_id, ...participation };
  }

  @Get('catalog/trips/:tripId/covers/:coverId')
  @Header('X-Content-Type-Options', 'nosniff')
  async cover(@Param('tripId') tripId: string, @Param('coverId') coverId: string) {
    const image = await this.catalog.cover(travelUuid(tripId), travelUuid(coverId));
    return new StreamableFile(image.bytes, { type: image.content_type });
  }

  @Get('catalog/trips/:tripId/route-view')
  routeView(@Param('tripId') tripId: string, @Query() query: unknown) {
    fields(query, []);
    return this.catalog.routeView(travelUuid(tripId));
  }

  @Get('catalog/trips/:tripId/routes/:routeId/scheme')
  routeScheme(@Param('tripId') tripId: string, @Param('routeId') routeId: string, @Query() query: unknown) {
    return this.catalog.routeScheme(travelUuid(tripId), { ...routeReadInput(query), route_id: travelUuid(routeId) });
  }

  @Get('catalog/trips/:tripId/routes/:routeId/geometry')
  routeGeometry(@Param('tripId') tripId: string, @Param('routeId') routeId: string, @Query() query: unknown) {
    const { context, request } = routeGeometryInput(query);
    return this.catalog.routeGeometry(travelUuid(tripId), { ...context, route_id: travelUuid(routeId) }, request);
  }

  @Get('catalog/trips/:tripId/routes/:routeId/tracks/:trackId')
  routeTrack(
    @Param('tripId') tripId: string, @Param('routeId') routeId: string, @Param('trackId') trackId: string, @Query() query: unknown,
  ) {
    return this.catalog.routeTrack(travelUuid(tripId), { ...routeReadInput(query), route_id: travelUuid(routeId) }, travelUuid(trackId));
  }

  @Get('catalog/trips/:tripId')
  detail(@Param('tripId') id: string) {
    return this.catalog.detail(travelUuid(id));
  }
}
