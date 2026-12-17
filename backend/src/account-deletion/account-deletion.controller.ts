import {
  Body,
  Controller,
  HttpCode,
  Inject,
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
import { IdentityAccountDeletion } from '../identity/identity-account-deletion.js';
import {
  accountDeletionInput,
  accountDeletionStatusInput,
  deletionPreviewInput,
  uuid,
} from '../identity/identity-input.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import {
  checkOrigin,
  mutationSession,
} from '../identity/identity-session.js';
import { AccountDeletionFlow } from './account-deletion-flow.js';

@Controller()
export class AccountDeletionController {
  constructor(
    @Inject(IdentityAccountDeletion) private readonly identity: IdentityAccountDeletion,
    @Inject(AccountDeletionFlow) private readonly flow: AccountDeletionFlow,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  @Post('me/deletion-preview')
  @HttpCode(200)
  preview(@Req() request: NodeRequest, @Body() body: unknown) {
    const token = mutationSession(request, this.settings.browserOrigin);
    requireJson(request);
    deletionPreviewInput(body);
    return this.flow.preview(token);
  }

  @Post('me/deletion')
  @HttpCode(200)
  async confirm(@Req() request: NodeRequest, @Body() body: unknown, @Res({ passthrough: true }) response: NodeResponse) {
    const token = mutationSession(request, this.settings.browserOrigin);
    requireJson(request);
    const { operationId, password } = accountDeletionInput(body);
    const key = uuid(request.headers['idempotency-key']).toLowerCase();
    const result = await this.flow.confirm(token, operationId, key, password);
    if (result.state === 'confirmation_required') {
      throw new BffProblem('ACCOUNT_DELETION_PREVIEW_STALE');
    }
    response.status(result.state === 'completed' ? 200 : 202);
    return result;
  }

  @Post('account-deletion/status')
  @HttpCode(200)
  status(@Req() request: NodeRequest, @Body() body: unknown) {
    checkOrigin(request, this.settings.browserOrigin);
    requireJson(request);
    const { operationId, statusToken } = accountDeletionStatusInput(body);
    return this.identity.status(operationId, statusToken);
  }
}
