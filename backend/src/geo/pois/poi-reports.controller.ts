import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type {
  NodeRequest,
  NodeResponse,
} from '@nestjs/platform-node';
import { GeoAccess } from '../geo-access.js';
import {
  createPoiReportInput,
  decidePoiReportInput,
  getPoiReportCaseInput,
  listPoiReportInput,
  reportId,
  viewPoiReportPhotoInput,
} from './poi-reports.input.js';
import { PoiReportsService } from './poi-reports.service.js';

@Controller()
export class PoiReportsController {
  constructor(
    @Inject(GeoAccess) private readonly access: GeoAccess,
    @Inject(PoiReportsService) private readonly reports: PoiReportsService,
  ) {}

  @Post('pois/:poiId/reports')
  async report(
    @Req() request: NodeRequest, @Res() response: NodeResponse,
    @Param('poiId') poiId: string, @Body() body: unknown,
  ) {
    const { actorId, key } = await this.access.mutation(request);
    const result = await this.reports.report(actorId, reportId(poiId), key, createPoiReportInput(body));
    response.status(result.status).json(result.response);
  }

  @Get('poi-reports/:reportId')
  async status(@Req() request: NodeRequest, @Param('reportId') id: string) {
    return this.reports.status(await this.access.viewer(request), reportId(id));
  }

  @Get('poi-report-cases')
  async cases(@Req() request: NodeRequest, @Query() query: unknown) {
    return this.reports.cases(await this.access.viewer(request), listPoiReportInput(query));
  }

  @Get('poi-report-cases/:caseId')
  async detail(@Req() request: NodeRequest, @Param('caseId') id: string, @Query() query: unknown) {
    return this.reports.detail(await this.access.viewer(request), reportId(id), getPoiReportCaseInput(query));
  }

  @Post('poi-report-cases/:caseId/decisions')
  @HttpCode(200)
  async decide(@Req() request: NodeRequest, @Param('caseId') id: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.reports.decide(actorId, reportId(id), key, decidePoiReportInput(body));
  }

  @Post('poi-report-cases/:caseId/evidence/photos/:mediaId/view')
  @HttpCode(200)
  @Header('X-Content-Type-Options', 'nosniff')
  async viewPhoto(
    @Req() request: NodeRequest, @Param('caseId') id: string, @Param('mediaId') mediaId: string, @Body() body: unknown,
  ) {
    const verifySession = () => this.access.confirmMutation(request, true);
    const actor = await verifySession();
    const { bytes, contentType } = await this.reports.viewPhoto(actor, reportId(id), reportId(mediaId), viewPoiReportPhotoInput(body), verifySession);
    return new StreamableFile(bytes, { type: contentType });
  }
}
