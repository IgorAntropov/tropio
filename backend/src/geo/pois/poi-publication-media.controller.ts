import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../../http/bff-problem.js';
import { uuid } from '../../identity/identity-input.js';
import { GeoAccess } from '../geo-access.js';
import { PoiPublicationMediaService } from './poi-publication-media.service.js';
import { PoiPublicationsService } from './poi-publications.service.js';

function resourceId(value: unknown) {
  return uuid(value).toLowerCase();
}

@Controller('pois/:poiId/publication/draft-media')
export class PoiPublicationMediaController {
  constructor(
    @Inject(GeoAccess) private readonly access: GeoAccess,
    @Inject(PoiPublicationMediaService) private readonly media: PoiPublicationMediaService,
    @Inject(PoiPublicationsService) private readonly publications: PoiPublicationsService,
  ) {}

  @Post()
  @HttpCode(201)
  async upload(@Req() request: NodeRequest, @Param('poiId') poiId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.media.upload(actorId, resourceId(poiId), key, body);
  }

  @Get(':mediaId')
  async get(
    @Req() request: NodeRequest,
    @Param('poiId') poiId: string,
    @Param('mediaId') mediaId: string,
    @Query('scope') scope: unknown,
  ) {
    if (scope !== undefined && scope !== 'moderation') {
      throw new BffProblem('INVALID_REQUEST');
    }
    const result = await this.media.get(await this.access.viewer(request), resourceId(poiId), resourceId(mediaId), scope === 'moderation');
    return new StreamableFile(result.bytes, { type: result.contentType });
  }

  @Delete(':mediaId')
  async remove(
    @Req() request: NodeRequest,
    @Param('poiId') poiId: string,
    @Param('mediaId') mediaId: string,
    @Body() body: unknown,
  ) {
    const { actorId, key } = await this.access.mutation(request);
    if (typeof body !== 'object' || body === null || Array.isArray(body) || Object.keys(body).length !== 1 || !('workflow_revision_id' in body)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const id = resourceId(poiId);
    const revision = body.workflow_revision_id === null ? null : resourceId(body.workflow_revision_id);
    await this.media.remove(actorId, id, resourceId(mediaId), revision, key);
    return this.publications.get(actorId, id);
  }
}
