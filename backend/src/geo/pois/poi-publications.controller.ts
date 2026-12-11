import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { GeoAccess } from '../geo-access.js';
import {
  publicationDecisionInput,
  publicationDraftInput,
  publicationId,
  publicationListInput,
  publicationReadInput,
  publicationRevisionInput,
  publicationSubmitInput,
  publicAuthorPublicationListInput,
} from './poi-publications.input.js';
import { PoiPublicationsService } from './poi-publications.service.js';

@Controller()
export class PoiPublicationsController {
  constructor(
    @Inject(GeoAccess) private readonly access: GeoAccess,
    @Inject(PoiPublicationsService) private readonly publications: PoiPublicationsService,
  ) {}

  @Get('poi-publications')
  async list(@Req() request: NodeRequest, @Query() query: unknown) {
    return this.publications.list(await this.access.viewer(request), publicationListInput(query));
  }

  @Get('poi-publications/author/:authorId')
  author(@Param('authorId') authorId: string, @Query() query: unknown) {
    return this.publications.author(publicationId(authorId), publicAuthorPublicationListInput(query));
  }

  @Get('pois/:poiId/publication')
  async get(@Req() request: NodeRequest, @Param('poiId') poiId: string, @Query() query: unknown) {
    return this.publications.get(await this.access.viewer(request), publicationId(poiId), publicationReadInput(query));
  }

  @Put('pois/:poiId/publication')
  async save(@Req() request: NodeRequest, @Param('poiId') poiId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.publications.save(actorId, publicationId(poiId), key, publicationDraftInput(body));
  }

  @Post('pois/:poiId/publication/duplicate-check')
  @HttpCode(200)
  async duplicateCheck(@Req() request: NodeRequest, @Param('poiId') poiId: string) {
    return this.publications.duplicateCheck(await this.access.confirmMutation(request, false), publicationId(poiId));
  }

  @Post('pois/:poiId/publication/submit')
  @HttpCode(200)
  async submit(@Req() request: NodeRequest, @Param('poiId') poiId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.publications.submit(actorId, publicationId(poiId), key, publicationSubmitInput(body));
  }

  @Post('pois/:poiId/publication/decide')
  @HttpCode(200)
  async decide(@Req() request: NodeRequest, @Param('poiId') poiId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.publications.decide(actorId, publicationId(poiId), key, publicationDecisionInput(body));
  }

  @Post('pois/:poiId/publication/cancel')
  @HttpCode(200)
  async cancel(@Req() request: NodeRequest, @Param('poiId') poiId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.publications.cancel(actorId, publicationId(poiId), key, publicationRevisionInput(body));
  }

  @Post('pois/:poiId/publication/withdraw')
  @HttpCode(200)
  async withdraw(@Req() request: NodeRequest, @Param('poiId') poiId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.publications.withdraw(actorId, publicationId(poiId), key, publicationRevisionInput(body));
  }
}
