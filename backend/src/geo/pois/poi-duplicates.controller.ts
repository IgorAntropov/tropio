import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { GeoAccess } from '../geo-access.js';
import {
  duplicateCaseDetailInput,
  duplicateCaseListInput,
  duplicateDecisionInput,
  duplicateReportInput,
  duplicateResourceId,
} from './poi-duplicates.input.js';
import { PoiDuplicatesService } from './poi-duplicates.service.js';

@Controller()
export class PoiDuplicatesController {
  constructor(
    @Inject(GeoAccess) private readonly access: GeoAccess,
    @Inject(PoiDuplicatesService) private readonly duplicates: PoiDuplicatesService,
  ) {}

  @Post('poi-duplicate-reports')
  @HttpCode(201)
  async report(@Req() request: NodeRequest, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.duplicates.report(actorId, key, duplicateReportInput(body));
  }

  @Get('poi-duplicate-reports/:reportId')
  async reportStatus(@Req() request: NodeRequest, @Param('reportId') reportId: string) {
    return this.duplicates.reportStatus(await this.access.viewer(request), duplicateResourceId(reportId));
  }

  @Get('poi-duplicate-cases')
  async cases(@Req() request: NodeRequest, @Query() query: unknown) {
    return this.duplicates.cases(await this.access.viewer(request), duplicateCaseListInput(query));
  }

  @Get('poi-duplicate-cases/:caseId')
  async caseDetail(@Req() request: NodeRequest, @Param('caseId') caseId: string, @Query() query: unknown) {
    return this.duplicates.caseDetail(await this.access.viewer(request), duplicateResourceId(caseId), duplicateCaseDetailInput(query));
  }

  @Post('poi-duplicate-cases/:caseId/decisions')
  @HttpCode(201)
  async decide(@Req() request: NodeRequest, @Param('caseId') caseId: string, @Body() body: unknown) {
    const { actorId, key } = await this.access.mutation(request);
    return this.duplicates.decide(actorId, duplicateResourceId(caseId), key, duplicateDecisionInput(body));
  }
}
