import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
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
import { uuid } from '../identity/identity-input.js';
import { GeoAccess } from './geo-access.js';
import { PlaceSearchService } from './place-search/place-search.service.js';
import {
  placeSearchInput,
  placeSearchSelectionScope,
  poiAttachReview,
  poiCreateInput,
  poiEditInput,
  poiListInput,
  poiModerationInput,
  poiRemoveInput,
  poiSearchInput,
  poiVisibilityInput,
} from './pois/poi-input.js';
import {
  poiReplacementInput,
  PoiReplacementService,
} from './pois/poi-replacement.service.js';
import { PoiService } from './pois/poi.service.js';
import { GeoProviders } from './providers/index.js';
import { routeFilePreview } from './routes/route-files.js';
import {
  routeDraftGeometryInput,
  routeDraftRevisionInput,
  routePosition,
} from './routes/route-input.js';
import { RouteService } from './routes/route.service.js';

function id(value: unknown): string {
  return uuid(value).toLowerCase();
}

async function withClientSignal<T>(response: NodeResponse, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const client = new AbortController();
  const abort = () => client.abort();
  if (response.destroyed) {
    abort();
  }
  response.once('close', abort);
  try {
    return await operation(client.signal);
  }
  finally {
    response.off('close', abort);
  }
}

@Controller()
export class GeoController {
  constructor(
    @Inject(GeoAccess) private readonly access: GeoAccess,
    @Inject(RouteService) private readonly routes: RouteService,
    @Inject(PoiService) private readonly pois: PoiService,
    @Inject(PoiReplacementService) private readonly replacements: PoiReplacementService,
    @Inject(GeoProviders) private readonly providers: GeoProviders,
    @Inject(PlaceSearchService) private readonly places: PlaceSearchService,
  ) {}

  @Get('routes/:routeId')
  async readRoute(@Req() request: NodeRequest, @Param('routeId') routeId: string) {
    return this.routes.read(await this.access.viewer(request), id(routeId));
  }

  @Get('routes/:routeId/route-view')
  async readRouteDraftView(@Req() request: NodeRequest, @Param('routeId') routeId: string) {
    return this.routes.readDraftView(await this.access.viewer(request), id(routeId));
  }

  @Get('routes/:routeId/scheme')
  async readRouteDraftScheme(@Req() request: NodeRequest, @Param('routeId') routeId: string, @Query() query: unknown) {
    return this.routes.readDraftScheme(await this.access.viewer(request), id(routeId), routeDraftRevisionInput(query));
  }

  @Get('routes/:routeId/geometry')
  async readRouteDraftGeometry(@Req() request: NodeRequest, @Param('routeId') routeId: string, @Query() query: unknown) {
    const actor = await this.access.viewer(request);
    const { revision, viewport } = routeDraftGeometryInput(query);
    return this.routes.readDraftViewport(actor, id(routeId), revision, viewport);
  }

  @Put('routes/:routeId')
  async replaceRoute(@Req() request: NodeRequest, @Param('routeId') routeId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.routes.replace(actorId, id(routeId), key, body);
  }

  @Post('route-files/preview')
  @HttpCode(200)
  async previewRouteFile(@Req() request: NodeRequest, @Body() body: unknown) {
    await this.access.confirmMutation(request, true);
    return routeFilePreview(body);
  }

  @Post('routes/:routeId/file-import')
  @HttpCode(200)
  async importRouteFile(
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
    @Param('routeId') routeId: string,
    @Body() body: unknown,
  ) {
    const { actorId, key } = await this.access.mutation(request);
    return withClientSignal(response, signal => this.routes.importFile(actorId, id(routeId), key, body, signal));
  }

  @Get('routes/:routeId/file-export')
  async exportRouteFile(@Req() request: NodeRequest, @Param('routeId') routeId: string, @Query() query: unknown) {
    return this.routes.exportFile(await this.access.viewer(request), id(routeId), query);
  }

  @Patch('routes/:routeId')
  async updateRouteObjectText(@Req() request: NodeRequest, @Param('routeId') routeId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.routes.updateObjectText(actorId, id(routeId), key, body);
  }

  @Get('routes/:routeId/media')
  async readRouteMedia(@Req() request: NodeRequest, @Param('routeId') routeId: string, @Query() query: unknown) {
    return this.routes.readDraftMedia(await this.access.viewer(request), id(routeId), routeDraftRevisionInput(query));
  }

  @Get('routes/:routeId/media/:mediaId')
  @Header('X-Content-Type-Options', 'nosniff')
  async readRouteImage(
    @Req() request: NodeRequest, @Param('routeId') routeId: string, @Param('mediaId') mediaId: string, @Query() query: unknown,
  ) {
    const image = await this.routes.readDraftImage(await this.access.viewer(request), id(routeId), routeDraftRevisionInput(query), id(mediaId));
    return new StreamableFile(image.bytes, { type: image.contentType });
  }

  @Post('routes/:routeId/media')
  @HttpCode(201)
  async addRouteMedia(@Req() request: NodeRequest, @Param('routeId') routeId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.routes.addObjectMedia(actorId, id(routeId), key, body);
  }

  @Post('routes/:routeId/restore')
  @HttpCode(200)
  async restoreRoute(@Req() request: NodeRequest, @Param('routeId') routeId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.routes.restore(actorId, id(routeId), key, body);
  }

  @Post('tracks/:trackId/split')
  @HttpCode(200)
  async splitTrack(@Req() request: NodeRequest, @Param('trackId') trackId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.routes.split(actorId, id(trackId), key, body);
  }

  @Post('routes/:routeId/merge')
  @HttpCode(200)
  async mergeTracks(@Req() request: NodeRequest, @Param('routeId') routeId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.routes.merge(actorId, id(routeId), key, body);
  }

  @Get('routes/:routeId/tracks/:trackId/deletion-preview')
  async previewRouteTrackDeletion(
    @Req() request: NodeRequest, @Param('routeId') routeId: string, @Param('trackId') trackId: string, @Query() query: unknown,
  ) {
    return this.routes.previewTrackDeletion(await this.access.viewer(request), id(routeId), id(trackId), routeDraftRevisionInput(query));
  }

  @Post('routes/:routeId/delete-track')
  @HttpCode(200)
  async deleteRouteTrack(@Req() request: NodeRequest, @Param('routeId') routeId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.routes.deleteTrack(actorId, id(routeId), key, body);
  }

  @Post('routes/:routeId/connect-gap')
  @HttpCode(200)
  async connectRouteGap(
    @Req() request: NodeRequest, @Param('routeId') routeId: string, @Body() body: unknown,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return withClientSignal(response, async (signal) => {
      const { actorId, key } = await this.access.mutation(request);
      return this.routes.connectGap(actorId, id(routeId), key, body, signal);
    });
  }

  @Post('routes/:routeId/recalculate-elevation')
  @HttpCode(200)
  async recalculateRouteElevation(
    @Req() request: NodeRequest, @Param('routeId') routeId: string, @Body() body: unknown,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return withClientSignal(response, async (signal) => {
      const { actorId, key } = await this.access.mutation(request);
      return this.routes.recalculateElevation(actorId, id(routeId), key, body, signal);
    });
  }

  @Post('routes/:routeId/reorder')
  @HttpCode(200)
  async reorderRoutePoints(
    @Req() request: NodeRequest, @Param('routeId') routeId: string, @Body() body: unknown,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return withClientSignal(response, async (signal) => {
      const { actorId, key } = await this.access.mutation(request);
      return this.routes.reorder(actorId, id(routeId), key, body, signal);
    });
  }

  @Post('routes/:routeId/reorder/preview')
  @HttpCode(200)
  async previewRouteReorder(
    @Req() request: NodeRequest, @Param('routeId') routeId: string, @Body() body: unknown,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    return withClientSignal(response, async (signal) => {
      const actorId = await this.access.confirmMutation(request, true);
      return this.routes.previewReorder(actorId, id(routeId), body, signal);
    });
  }

  @Post('routing/calculate')
  @HttpCode(200)
  async preview(@Req() request: NodeRequest, @Body() body: unknown) {
    await this.access.confirmMutation(request, true);
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).some(key => !['from', 'to', 'transport_mode', 'build_mode'].includes(key))) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const fields = body as Record<string, unknown>;
    const mode = fields.build_mode === undefined ? 'automatic' : fields.build_mode;
    const transport = fields.transport_mode;
    if ((mode !== 'automatic' && mode !== 'straight')
      || (transport !== 'car' && transport !== 'bicycle' && transport !== 'foot')) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const from = routePosition(fields.from);
    const to = routePosition(fields.to);
    if (from.lat === to.lat && from.lon === to.lon) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const preview = await this.providers.preview({
      from,
      to,
      transport_mode: transport,
      build_mode: mode,
    });
    if (!preview.geometry) {
      return preview;
    }
    return { ...preview, elevation_profile: await this.providers.elevation(preview.geometry) };
  }

  @Get('poi-categories')
  categories() {
    return this.pois.categories();
  }

  @Get('pois')
  async listPois(@Req() request: NodeRequest, @Query() query: unknown) {
    const input = poiListInput(query);
    const actor = input.scope === 'global' ? null : await this.access.viewer(request);
    return this.pois.list(actor, input);
  }

  @Get('pois/search')
  async searchPois(@Req() request: NodeRequest, @Query() query: unknown) {
    const input = poiSearchInput(query);
    const actor = input.scope === 'global' && !input.trip_id ? null : await this.access.viewer(request);
    return this.pois.search(actor, input);
  }

  @Get('trips/:tripId/place-search')
  async searchPlaces(
    @Req() request: NodeRequest, @Res({ passthrough: true }) response: NodeResponse,
    @Param('tripId') tripId: string, @Query() query: unknown,
  ) {
    const actorId = await this.access.viewer(request);
    return withClientSignal(response, signal => this.places.search(actorId, id(tripId), placeSearchInput(query), signal));
  }

  @Get('trips/:tripId/place-search/pois/:poiId')
  async selectPlaceSearchPoi(
    @Req() request: NodeRequest, @Res({ passthrough: true }) response: NodeResponse,
    @Param('tripId') tripId: string, @Param('poiId') poiId: string, @Query() query: unknown,
  ) {
    const actorId = await this.access.viewer(request);
    return withClientSignal(response, async (signal) => {
      signal.throwIfAborted();
      const selected = await this.pois.selectForPlaceSearch(actorId, id(tripId), id(poiId), placeSearchSelectionScope(query));
      signal.throwIfAborted();
      return selected;
    });
  }

  @Post('pois/duplicate-check')
  @HttpCode(200)
  async checkPoiDuplicates(@Req() request: NodeRequest, @Body() body: unknown) {
    const actor = await this.access.confirmMutation(request, true);
    return this.pois.duplicateCheck(actor, poiCreateInput(body));
  }

  @Get('pois/:poiId')
  async readPoi(@Req() request: NodeRequest, @Param('poiId') poiId: string, @Query('scope') scope?: unknown) {
    return this.pois.get(await this.poiViewer(request, scope), id(poiId), scope === 'global');
  }

  @Post('pois')
  @HttpCode(201)
  async createPoi(@Req() request: NodeRequest, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.pois.create(actorId, key, poiCreateInput(body));
  }

  @Patch('pois/:poiId')
  async updatePoi(@Req() request: NodeRequest, @Param('poiId') poiId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.pois.edit(actorId, id(poiId), key, poiEditInput(body));
  }

  @Delete('pois/:poiId')
  @HttpCode(204)
  async removePoi(@Req() request: NodeRequest, @Param('poiId') poiId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    await this.pois.remove(actorId, id(poiId), key, poiRemoveInput(body));
  }

  @Patch('pois/:poiId/visibility')
  async changeVisibility(@Req() request: NodeRequest, @Param('poiId') poiId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.pois.changeVisibility(actorId, id(poiId), key, poiVisibilityInput(body));
  }

  @Post('pois/:poiId/moderation')
  @HttpCode(200)
  async moderatePoi(@Req() request: NodeRequest, @Param('poiId') poiId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.pois.moderate(actorId, id(poiId), key, poiModerationInput(body));
  }

  @Put('trips/:tripId/pois/:poiId')
  @HttpCode(204)
  async attachPoi(@Req() request: NodeRequest, @Param('tripId') tripId: string, @Param('poiId') poiId: string, @Body() body: unknown) {
    const hasBody = body !== undefined || Number(request.headers['content-length']) > 0 || request.headers['transfer-encoding'] !== undefined;
    const { actorId, key } = await this.access.mutation(request, hasBody);
    await this.pois.attach(actorId, id(tripId), id(poiId), key, hasBody ? poiAttachReview(body) : undefined);
  }

  @Post('trips/:tripId/poi-replacements/preview')
  @HttpCode(200)
  async previewPoiReplacement(
    @Req() request: NodeRequest, @Res({ passthrough: true }) response: NodeResponse, @Param('tripId') tripId: string, @Body() body: unknown,
  ) {
    const actor = await this.access.confirmMutation(request, true);
    const input = poiReplacementInput(body);
    return withClientSignal(response, signal => this.replacements.preview(actor, id(tripId), input, signal));
  }

  @Post('trips/:tripId/poi-replacements')
  @HttpCode(200)
  async applyPoiReplacement(
    @Req() request: NodeRequest, @Res({ passthrough: true }) response: NodeResponse, @Param('tripId') tripId: string, @Body() body: unknown,
  ) {
    const { actorId, key } = await this.access.mutation(request);
    const input = poiReplacementInput(body, true);
    return withClientSignal(response, signal => this.replacements.apply(actorId, id(tripId), key, input, signal));
  }

  @Post('trips/:tripId/poi-replacements/:operationId/undo')
  @HttpCode(200)
  async undoPoiReplacement(
    @Req() request: NodeRequest, @Res({ passthrough: true }) response: NodeResponse, @Param('tripId') tripId: string,
    @Param('operationId') operationId: string, @Body() body: unknown,
  ) {
    const { actorId, key } = await this.access.mutation(request, false);
    if (body !== undefined || Number(request.headers['content-length']) > 0 || request.headers['transfer-encoding'] !== undefined) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return withClientSignal(response, signal => this.replacements.undo(actorId, id(tripId), key, id(operationId), signal));
  }

  @Get('pois/:poiId/media/:mediaId')
  async readPoiMedia(
    @Req() request: NodeRequest,
    @Param('poiId') poiId: string,
    @Param('mediaId') mediaId: string,
    @Query('scope') scope?: unknown,
  ) {
    const media = await this.pois.media(await this.poiViewer(request, scope), id(poiId), id(mediaId));
    return new StreamableFile(media.bytes, { type: media.contentType });
  }

  private poiViewer(request: NodeRequest, scope: unknown) {
    if (scope === undefined) {
      return this.access.optionalViewer(request);
    }
    if (scope !== 'global') {
      throw new BffProblem('INVALID_REQUEST');
    }
    return null;
  }
}
