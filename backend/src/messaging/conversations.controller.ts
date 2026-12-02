import {
  Body,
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
  StreamableFile,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import { uuid } from '../identity/identity-input.js';
import {
  mutationSession,
  requireSession,
} from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { fields } from '../travel/travel-input.js';
import {
  reactionEmojiInput,
  reactionMessagesInput,
  reactionPeopleInput,
} from './conversation-reaction-input.js';
import {
  cursorInput,
  listSearchInput,
  messageSearchInput,
} from './conversation-search-input.js';
import { Conversations } from './conversations.js';

@Controller('conversations')
export class ConversationsController {
  constructor(
    @Inject(Conversations) private readonly conversations: Conversations,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
  ) {}

  @Get()
  list(@Req() request: NodeRequest, @Query() query: unknown) {
    return this.withActor(request, actor => this.conversations.list(actor, cursorInput(query)));
  }

  @Post('search')
  @HttpCode(200)
  searchList(@Req() request: NodeRequest, @Body() body: unknown) {
    return this.withActor(request, actor => this.conversations.searchList(actor, listSearchInput(body)), true);
  }

  @Get('unread-count')
  unreadCount(@Req() request: NodeRequest) {
    return this.withActor(request, actor => this.conversations.unreadCount(actor));
  }

  @Post('direct')
  @HttpCode(200)
  openDirect(@Req() request: NodeRequest, @Body() body: unknown) {
    return this.withActor(request, (actor) => {
      const { peer_id } = fields(body, ['peer_id']);
      return this.conversations.openDirect(actor, uuid(peer_id));
    }, true);
  }

  @Post('trip')
  @HttpCode(200)
  openTrip(@Req() request: NodeRequest, @Body() body: unknown) {
    return this.withActor(request, (actor) => {
      const { trip_id } = fields(body, ['trip_id']);
      return this.conversations.openTrip(actor, uuid(trip_id));
    }, true);
  }

  @Get(':conversationId')
  get(@Req() request: NodeRequest, @Param('conversationId') conversationId: string) {
    return this.withActor(request, actor => this.conversations.get(actor, conversationId));
  }

  @Get(':conversationId/details')
  details(@Req() request: NodeRequest, @Param('conversationId') conversationId: string) {
    return this.withActor(request, actor => this.conversations.details(actor, conversationId));
  }

  @Get(':conversationId/cover/:coverId')
  @Header('X-Content-Type-Options', 'nosniff')
  async cover(@Req() request: NodeRequest, @Param('conversationId') conversationId: string, @Param('coverId') coverId: string) {
    const image = await this.withActor(request, actor => this.conversations.cover(actor, conversationId, coverId));
    return new StreamableFile(image.bytes, { type: image.content_type });
  }

  @Get(':conversationId/messages')
  history(@Req() request: NodeRequest, @Param('conversationId') conversationId: string, @Query() query: unknown) {
    return this.withActor(request, actor => this.conversations.history(actor, conversationId, cursorInput(query)));
  }

  @Post(':conversationId/messages/search')
  @HttpCode(200)
  searchMessages(@Req() request: NodeRequest, @Param('conversationId') conversationId: string, @Body() body: unknown) {
    return this.withActor(request, actor => this.conversations.searchMessages(actor, conversationId, messageSearchInput(body)), true);
  }

  @Get(':conversationId/messages/around/:messageId')
  context(
    @Req() request: NodeRequest, @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string, @Query() query: unknown,
  ) {
    return this.withActor(request, actor => this.conversations.context(actor, conversationId, messageId, cursorInput(query)));
  }

  @Get(':conversationId/message-authors')
  authors(@Req() request: NodeRequest, @Param('conversationId') conversationId: string, @Query() query: unknown) {
    return this.withActor(request, actor => this.conversations.authors(actor, conversationId, cursorInput(query)));
  }

  @Post(':conversationId/messages')
  @HttpCode(200)
  send(@Req() request: NodeRequest, @Param('conversationId') conversationId: string, @Body() body: unknown) {
    return this.withActor(request, (actor) => {
      const { client_message_id, text, reply_to_message_id } = fields(body, ['client_message_id', 'text', 'reply_to_message_id']);
      if (typeof text !== 'string') {
        throw new BffProblem('INVALID_REQUEST');
      }
      return this.conversations.send(actor, conversationId, uuid(client_message_id), text,
        reply_to_message_id === undefined ? undefined : uuid(reply_to_message_id));
    }, true);
  }

  @Get(':conversationId/reactions')
  reactions(@Req() request: NodeRequest, @Param('conversationId') conversationId: string, @Query() query: unknown) {
    return this.withActor(request, actor => this.conversations.reactions(actor, conversationId, reactionMessagesInput(query)));
  }

  @Get(':conversationId/messages/:messageId/reactions')
  reactionPeople(
    @Req() request: NodeRequest, @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string, @Query() query: unknown,
  ) {
    return this.withActor(request, (actor) => {
      const { cursor, emoji } = reactionPeopleInput(query);
      return this.conversations.reactionPeople(actor, conversationId, messageId, cursor, emoji);
    });
  }

  @Put(':conversationId/messages/:messageId/reaction')
  setReaction(
    @Req() request: NodeRequest, @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string, @Body() body: unknown,
  ) {
    return this.withActor(request, actor => this.conversations.setReaction(actor, conversationId, messageId, reactionEmojiInput(body)), true);
  }

  @Put(':conversationId/read')
  markRead(@Req() request: NodeRequest, @Param('conversationId') conversationId: string, @Body() body: unknown) {
    return this.withActor(request, (actor) => {
      const { through_message_id } = fields(body, ['through_message_id']);
      return this.conversations.markRead(actor, conversationId, uuid(through_message_id));
    }, true);
  }

  private async withActor<T>(request: NodeRequest, operation: (actor: string) => Promise<T>, mutation = false) {
    const token = mutation ? mutationSession(request, this.settings.browserOrigin) : requireSession(request);
    const actor = await this.identity.authenticate(token);
    if (mutation) {
      requireJson(request);
    }
    const result = await operation(actor);
    await this.identity.authenticate(token);
    return result;
  }
}
