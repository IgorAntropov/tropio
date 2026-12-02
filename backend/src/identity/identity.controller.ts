import { isIP } from 'node:net';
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
import { equalSecret } from './identity-crypto.js';
import {
  avatarInput,
  emailInput,
  loginInput,
  profileInput,
  registerInput,
  resetInput,
  tokenInput,
  uuid,
} from './identity-input.js';
import { registrationLifetimeSeconds } from './identity-link.js';
import { registrationDocumentsView } from './identity-oauth-launch.js';
import {
  IdentityOAuthService,
  oauthFlowCookie,
  oauthLifetimeSeconds,
  oauthRegistrationCookie,
} from './identity-oauth.service.js';
import { IDENTITY_SETTINGS } from './identity.config.js';
import type { IdentitySettings } from './identity.config.js';
import {
  checkOrigin,
  mutationSession,
  ownerSessionCookie,
  readToken,
  registrationCookie,
  requireSession,
  sessionCookie,
} from './identity-session.js';
import { IdentityService } from './identity.service.js';

function source(request: NodeRequest, proxySecret: string | undefined): string {
  const proof = request.headers['x-tropio-proxy-secret'];
  const address = request.headers['x-tropio-client-ip'];
  if (proxySecret && typeof proof === 'string' && equalSecret(proof, proxySecret)
    && typeof address === 'string' && isIP(address)) {
    return address;
  }

  return request.socket.remoteAddress ?? 'unknown';
}

@Controller()
export class IdentityController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
    @Inject(IdentityOAuthService) private readonly oauth: IdentityOAuthService,
  ) {}

  private cookieOptions(path: string) {
    return {
      path,
      secure: this.settings.secureCookies,
      httpOnly: true,
      sameSite: 'lax',
    } as const;
  }

  private setSession(response: NodeResponse, token: string, expiresAt: Date, owner = false): void {
    const maxAge = Math.max(0, expiresAt.getTime() - Date.now());
    response.cookie(sessionCookie, token, { ...this.cookieOptions('/api/v1'), maxAge });
    if (owner) {
      response.cookie(ownerSessionCookie, token, { ...this.cookieOptions('/admin'), maxAge });
    }
    else {
      response.clearCookie(ownerSessionCookie, this.cookieOptions('/admin'));
    }
  }

  private setRegistration(response: NodeResponse, token: string): void {
    response.cookie(registrationCookie, token, {
      ...this.cookieOptions('/api/v1/auth'),
      maxAge: registrationLifetimeSeconds * 1000,
    });
  }

  @Get('auth/oauth/:choice/start')
  @HttpCode(303)
  async startOAuth(
    @Param('choice') choice: string,
    @Query() query: unknown,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ): Promise<void> {
    const { url, proof } = await this.oauth.start(choice, query, source(request, this.settings.proxySecret));
    response.cookie(oauthFlowCookie, proof, {
      ...this.cookieOptions('/api/v1/auth/oauth'),
      maxAge: oauthLifetimeSeconds * 1000,
    });
    response.clearCookie(oauthRegistrationCookie, this.cookieOptions('/api/v1/auth/oauth'));
    response.setHeader('location', url.href);
    response.setHeader('referrer-policy', 'no-referrer');
  }

  @Get('auth/oauth/:choice/callback')
  @HttpCode(303)
  async finishOAuth(
    @Param('choice') choice: string,
    @Query() query: unknown,
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
  ): Promise<void> {
    const cookie = this.cookieOptions('/api/v1/auth/oauth');
    let location = '/login?oauth=failed';
    try {
      const result = await this.oauth.callback(choice, query, readToken(request, oauthFlowCookie), source(request, this.settings.proxySecret));
      response.clearCookie(oauthFlowCookie, cookie);
      if ('retry' in result) {
        location = result.retry;
      }
      else if ('registrationProof' in result) {
        response.cookie(oauthRegistrationCookie, result.registrationProof, { ...cookie, maxAge: oauthLifetimeSeconds * 1000 });
        location = '/register?oauth=confirm';
      }
      else {
        this.setSession(response, result.token, result.expiresAt);
        location = result.returnTo;
      }
    }
    catch (error) {
      if (error instanceof BffProblem && error.code === 'NOT_FOUND') {
        throw error;
      }
    }
    response.setHeader('location', location);
    response.setHeader('referrer-policy', 'no-referrer');
  }

  @Get('auth/oauth/registration')
  async oauthRegistration(@Req() request: NodeRequest) {
    return this.oauth.registration(readToken(request, oauthRegistrationCookie));
  }

  @Get('auth/registration-documents')
  @Header('Cache-Control', 'no-store')
  registrationDocuments() {
    const { registrationDocuments } = this.settings;
    if (!registrationDocuments) {
      throw new BffProblem('NOT_FOUND');
    }
    return registrationDocumentsView(registrationDocuments);
  }

  @Post('auth/oauth/registration')
  @HttpCode(200)
  async completeOAuth(
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
    @Body() body: unknown,
  ) {
    checkOrigin(request, this.settings.browserOrigin);
    requireJson(request);
    const result = await this.oauth.complete(readToken(request, oauthRegistrationCookie), body, source(request, this.settings.proxySecret));
    this.setSession(response, result.token, result.expiresAt);
    response.clearCookie(oauthRegistrationCookie, this.cookieOptions('/api/v1/auth/oauth'));
    return { return_to: result.returnTo };
  }

  @Post('auth/register')
  @HttpCode(202)
  async register(
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
    @Body() body: unknown,
  ): Promise<void> {
    checkOrigin(request, this.settings.browserOrigin);
    requireJson(request);
    const { email, password, termsVersion } = registerInput(body);
    const { registrationDocuments, registrationDocumentsRequired } = this.settings;
    if (registrationDocumentsRequired && !registrationDocuments) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    if (registrationDocuments && termsVersion !== registrationDocuments.termsVersion) {
      throw new BffProblem('INVALID_REQUEST');
    }
    await this.identity.limit('register', source(request, this.settings.proxySecret), email);
    const proof = await this.identity.register(email, password, readToken(request, registrationCookie));
    this.setRegistration(response, proof);
  }

  @Post('auth/resend-verification')
  @HttpCode(202)
  async resendVerification(
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
    @Body() body: unknown,
  ): Promise<void> {
    checkOrigin(request, this.settings.browserOrigin);
    requireJson(request);
    const email = emailInput(body);
    await this.identity.limit('resend-verification', source(request, this.settings.proxySecret), email);
    const proof = readToken(request, registrationCookie);
    await this.identity.resendVerification(email, proof);
    if (proof) {
      this.setRegistration(response, proof);
    }
  }

  @Post('auth/verify-email')
  @HttpCode(204)
  async verifyEmail(
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
    @Body() body: unknown,
  ): Promise<void> {
    checkOrigin(request, this.settings.browserOrigin);
    requireJson(request);
    const token = tokenInput(body);
    await this.identity.limit('verify-email', source(request, this.settings.proxySecret));
    const session = await this.identity.verifyEmail(token, readToken(request, registrationCookie));
    this.setSession(response, session.token, session.expiresAt);
    response.clearCookie(registrationCookie, this.cookieOptions('/api/v1/auth'));
  }

  @Post('auth/login')
  @HttpCode(200)
  async login(
    @Req() request: NodeRequest,
    @Res({ passthrough: true }) response: NodeResponse,
    @Body() body: unknown,
  ) {
    checkOrigin(request, this.settings.browserOrigin);
    requireJson(request);
    const { email, password } = loginInput(body);
    await this.identity.limit('login', source(request, this.settings.proxySecret), email);
    const session = await this.identity.login(email, password);
    this.setSession(response, session.token, session.expiresAt, session.owner);
    return session.profile;
  }

  @Post('auth/refresh')
  @HttpCode(200)
  async refresh(@Req() request: NodeRequest, @Res({ passthrough: true }) response: NodeResponse) {
    const session = await this.identity.refresh(mutationSession(request, this.settings.browserOrigin));
    this.setSession(response, session.token, session.expiresAt, session.owner);
    return session.profile;
  }

  @Post('auth/logout')
  @HttpCode(204)
  async logout(@Req() request: NodeRequest, @Res({ passthrough: true }) response: NodeResponse): Promise<void> {
    await this.identity.logout(mutationSession(request, this.settings.browserOrigin));
    response.clearCookie(sessionCookie, this.cookieOptions('/api/v1'));
    response.clearCookie(ownerSessionCookie, this.cookieOptions('/admin'));
  }

  @Get('admin/access')
  @HttpCode(204)
  async adminAccess(@Req() request: NodeRequest): Promise<void> {
    await this.identity.requireOwner(requireSession(request));
  }

  @Get('admin/users')
  @Header('Cache-Control', 'private, no-store')
  listAdminUsers(@Req() request: NodeRequest, @Query() query: unknown) {
    return this.identity.listAdminUsers(requireSession(request), query);
  }

  @Post('auth/request-password-reset')
  @HttpCode(202)
  async requestPasswordReset(@Req() request: NodeRequest, @Body() body: unknown): Promise<void> {
    checkOrigin(request, this.settings.browserOrigin);
    requireJson(request);
    const email = emailInput(body);
    await this.identity.limit('request-password-reset', source(request, this.settings.proxySecret), email);
    await this.identity.requestPasswordReset(email);
  }

  @Post('auth/reset-password')
  @HttpCode(204)
  async resetPassword(@Req() request: NodeRequest, @Body() body: unknown): Promise<void> {
    checkOrigin(request, this.settings.browserOrigin);
    requireJson(request);
    const { token, password } = resetInput(body);
    await this.identity.limit('reset-password', source(request, this.settings.proxySecret));
    await this.identity.resetPassword(token, password);
  }

  @Get('me')
  getMe(@Req() request: NodeRequest) {
    return this.identity.getMe(requireSession(request));
  }

  @Patch('me')
  patchProfile(@Req() request: NodeRequest, @Body() body: unknown) {
    const token = mutationSession(request, this.settings.browserOrigin);
    requireJson(request);
    return this.identity.patchProfile(token, profileInput(body));
  }

  @Patch('me/avatar')
  chooseAvatar(@Req() request: NodeRequest, @Body() body: unknown) {
    const token = mutationSession(request, this.settings.browserOrigin);
    requireJson(request);
    return this.identity.chooseAvatar(token, avatarInput(body));
  }

  @Get('avatar-assets')
  avatarAssets() {
    return this.identity.avatarAssets();
  }

  @Get('users/:id')
  getPublicProfile(@Param('id') id: string) {
    return this.identity.getPublicProfile(uuid(id));
  }

  @Get('users/:id/avatars/:avatarId')
  async avatarImage(@Param('id') id: string, @Param('avatarId') avatarId: string) {
    const bytes = await this.identity.avatarImage(uuid(id), uuid(avatarId));
    return new StreamableFile(bytes, { type: 'image/webp', length: bytes.length });
  }
}
