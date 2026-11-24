import {
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { uuid } from '../identity/identity-input.js';
import {
  mutationSession,
  requireSession,
} from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import type { PublicOrganizer } from '../identity/identity.service.js';
import { SocialFriendships } from '../social/friendships.js';
import type {
  FriendRequestAction,
  FriendshipList,
} from '../social/friendships.js';

const pageSize = 24;
const visibilityBatchSize = 100;

function listKind(value: unknown): FriendshipList {
  if (value !== 'friends' && value !== 'incoming' && value !== 'sent') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value;
}

function requestAction(value: string): FriendRequestAction {
  if (value !== 'accept' && value !== 'decline' && value !== 'revoke') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value;
}

function targetId(viewerId: string, raw: string) {
  const userId = uuid(raw).toLowerCase();
  if (userId === viewerId) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return userId;
}

@Controller('me')
export class FriendshipsController {
  constructor(
    @Inject(SocialFriendships) private readonly social: SocialFriendships,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly identitySettings: IdentitySettings,
  ) {}

  private async readForViewer<T extends object>(request: NodeRequest, read: (viewerId: string) => Promise<T>) {
    const token = requireSession(request);
    const viewerId = await this.identity.authenticate(token);
    const result = await read(viewerId);
    await this.identity.authenticate(token);
    return { viewer_id: viewerId, ...result };
  }

  private async* visibleCandidateBatches(viewerId: string, kind: FriendshipList, start?: string) {
    let cursor = start;
    for (;;) {
      const candidates = await this.social.candidates(viewerId, kind, cursor, visibilityBatchSize);
      const profiles = await this.identity.publicOrganizers(candidates.map(row => row.user_id));
      yield candidates.flatMap((row) => {
        const user = profiles.get(row.user_id);
        return user ? [{ user, request_id: row.request_id }] : [];
      });
      if (candidates.length < visibilityBatchSize) {
        return;
      }
      cursor = candidates.at(-1)!.user_id;
    }
  }

  private async mutationActor(request: NodeRequest) {
    const token = mutationSession(request, this.identitySettings.browserOrigin);
    const viewerId = await this.identity.authenticate(token);
    return {
      viewerId,
      guard: {
        confirmSession: async () => {
          if (await this.identity.authenticate(token) !== viewerId) {
            throw new BffProblem('SESSION_REQUIRED');
          }
        },
        confirmAvailable: async (userId: string) => {
          await this.identity.getPublicProfile(userId);
        },
      },
    };
  }

  @Get('friends')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  list(@Req() request: NodeRequest, @Query('kind') kind: unknown, @Query('cursor') cursor: unknown) {
    return this.readForViewer(request, async (viewerId) => {
      const items: { user: PublicOrganizer; request_id: string | null }[] = [];
      const start = cursor === undefined ? undefined : uuid(cursor).toLowerCase();
      for await (const batch of this.visibleCandidateBatches(viewerId, listKind(kind), start)) {
        const remaining = pageSize - items.length;
        items.push(...batch.slice(0, remaining));
        if (batch.length > remaining) {
          return { items, next_cursor: items.at(-1)!.user.id };
        }
      }
      return { items, next_cursor: null };
    });
  }

  @Get('friends/incoming-count')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  incomingCount(@Req() request: NodeRequest) {
    return this.readForViewer(request, async (viewerId) => {
      let count = 0;
      for await (const batch of this.visibleCandidateBatches(viewerId, 'incoming')) {
        count += batch.length;
      }
      return { count };
    });
  }

  @Get('friend-requests/with/:userId')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  relationship(@Req() request: NodeRequest, @Param('userId') raw: string) {
    return this.readForViewer(request, async (viewerId) => {
      const userId = targetId(viewerId, raw);
      await this.identity.getPublicProfile(userId);
      return { state: await this.social.state(viewerId, userId) };
    });
  }

  @Put('friend-requests/with/:userId')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async send(@Req() request: NodeRequest, @Param('userId') raw: string) {
    const { viewerId, guard } = await this.mutationActor(request);
    const userId = targetId(viewerId, raw);
    const key = uuid(request.headers['idempotency-key']).toLowerCase();
    return { viewer_id: viewerId, state: await this.social.send(viewerId, userId, { ...guard, key }) };
  }

  @Post('friend-requests/:requestId/:action')
  @HttpCode(204)
  async respond(@Req() request: NodeRequest, @Param('requestId') raw: string, @Param('action') rawAction: string) {
    const { viewerId, guard } = await this.mutationActor(request);
    const requestId = uuid(raw).toLowerCase();
    const action = requestAction(rawAction);
    await this.social.respond(viewerId, requestId, action, guard);
  }
}
