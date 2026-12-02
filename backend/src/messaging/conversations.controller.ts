import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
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
  Res,
  StreamableFile,
} from '@nestjs/common';
import type {
  NodeRequest,
  NodeResponse,
} from '@nestjs/platform-node';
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
  attachmentDownloadInput,
  attachmentIdsInput,
  attachmentUploadInput,
  locationInput,
} from './conversation-attachment-input.js';
import {
  mediaUploadBytes,
  mediaUploadInput,
} from './conversation-media-input.js';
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

type BinaryDownload = Awaited<ReturnType<Conversations['downloadMedia' | 'downloadAttachment']>>;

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

  @Get('direct/:peerId/access')
  directAccess(@Req() request: NodeRequest, @Param('peerId') peerId: string, @Query() query: unknown) {
    return this.withActor(request, (actor) => {
      fields(query, []);
      return this.conversations.directAccess(actor, peerId);
    });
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
      const { client_message_id, text, reply_to_message_id, media_id, attachment_ids, location } = fields(body, [
        'client_message_id', 'text', 'reply_to_message_id', 'media_id', 'attachment_ids', 'location',
      ]);
      const media = media_id === undefined ? undefined : uuid(media_id);
      const attachmentIds = attachmentIdsInput(attachment_ids);
      const point = locationInput(location);
      const message = text === undefined && (media || attachmentIds || point) ? '' : text;
      if (typeof message !== 'string') {
        throw new BffProblem('INVALID_REQUEST');
      }
      return this.conversations.send(actor, conversationId, uuid(client_message_id), message,
        reply_to_message_id === undefined ? undefined : uuid(reply_to_message_id), media, { attachmentIds, location: point });
    }, true);
  }

  @Put(':conversationId/media/:mediaId')
  uploadMedia(
    @Req() request: NodeRequest, @Param('conversationId') conversationId: string,
    @Param('mediaId') mediaId: string, @Query() query: unknown,
  ) {
    return this.withUpload(request, (actor) => {
      const { kind, contentType, limit } = mediaUploadInput(request, query);
      return this.conversations.uploadMedia(actor, conversationId, mediaId, async () => ({
        kind,
        contentType,
        bytes: await mediaUploadBytes(request, limit),
      }));
    });
  }

  @Put(':conversationId/attachments/:attachmentId')
  uploadAttachment(
    @Req() request: NodeRequest, @Param('conversationId') conversationId: string,
    @Param('attachmentId') attachmentId: string, @Query() query: unknown,
  ) {
    return this.withUpload(request, (actor) => {
      const { kind, name, contentType, limit } = attachmentUploadInput(request, query);
      return this.conversations.uploadAttachment(actor, conversationId, attachmentId, async () => ({
        kind,
        name,
        contentType,
        bytes: await mediaUploadBytes(request, limit),
      }));
    });
  }

  private async withUpload<T>(request: NodeRequest, upload: (actor: string) => Promise<T>) {
    try {
      const token = mutationSession(request, this.settings.browserOrigin);
      const actor = await this.identity.authenticate(token);
      const uploaded = await upload(actor);
      await this.identity.authenticate(token);
      return uploaded;
    }
    catch (error) {
      if (!request.readableEnded && !request.destroyed) {
        request.resume();
      }
      throw error;
    }
  }

  @Get(':conversationId/messages/:messageId/media/:mediaId')
  downloadMedia(
    @Req() request: NodeRequest, @Res() response: NodeResponse, @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string, @Param('mediaId') mediaId: string,
  ) {
    return this.sendBinary(request, response,
      (actor, signal) => this.conversations.downloadMedia(actor, conversationId, messageId, mediaId, request.headers.range, signal));
  }

  @Get(':conversationId/messages/:messageId/attachments/:attachmentId')
  downloadAttachment(
    @Req() request: NodeRequest, @Res() response: NodeResponse, @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string, @Param('attachmentId') attachmentId: string, @Query() query: unknown,
  ) {
    return this.sendBinary(request, response, (actor, signal) => this.conversations.downloadAttachment(
      actor, conversationId, messageId, attachmentId, attachmentDownloadInput(query), request.headers.range, signal,
    ));
  }

  private async sendBinary(request: NodeRequest, response: NodeResponse, load: (actor: string, signal: AbortSignal) => Promise<BinaryDownload>) {
    const token = requireSession(request);
    const actor = await this.identity.authenticate(token);
    const controller = new AbortController();
    response.once('close', () => controller.abort());
    if (response.destroyed) {
      return;
    }
    const download = await load(actor, controller.signal);
    try {
      await this.identity.authenticate(token);
    }
    catch (error) {
      if ('stream' in download) {
        await download.stream?.cancel().catch(() => undefined);
      }
      throw error;
    }
    response.status(download.status);
    if (!('acceptsRanges' in download) || download.acceptsRanges) {
      response.setHeader('accept-ranges', 'bytes');
    }
    response.setHeader('x-content-type-options', 'nosniff');
    if (download.contentRange) {
      response.setHeader('content-range', download.contentRange);
    }
    if (download.status === 416) {
      response.end();
      return;
    }
    response.setHeader('content-type', download.contentType);
    response.setHeader('content-length', download.contentLength);
    if ('disposition' in download && download.disposition) {
      response.setHeader('content-disposition', download.disposition);
    }
    if (request.method === 'HEAD') {
      await download.stream.cancel().catch(() => undefined);
      response.end();
      return;
    }
    await pipeline(Readable.fromWeb(download.stream), response);
  }

  @Put(':conversationId/messages/:messageId/listened')
  markListened(
    @Req() request: NodeRequest, @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string, @Body() body: unknown,
  ) {
    return this.withActor(request, (actor) => {
      fields(body, []);
      return this.conversations.markListened(actor, conversationId, messageId);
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

  @Post(':conversationId/delivered')
  @HttpCode(204)
  acknowledgeDelivery(@Req() request: NodeRequest, @Param('conversationId') conversationId: string, @Body() body: unknown) {
    return this.withActor(request, actor => this.conversations.acknowledgeDelivery(actor, conversationId, fields(body, ['message_ids']).message_ids), true);
  }

  @Get(':conversationId/receipts')
  receiptStatuses(@Req() request: NodeRequest, @Param('conversationId') conversationId: string, @Query() query: unknown) {
    return this.withActor(request, (actor) => {
      const { message_ids } = fields(query, ['message_ids']);
      if (typeof message_ids !== 'string' || message_ids.length > 1849) {
        throw new BffProblem('INVALID_REQUEST');
      }
      return this.conversations.receiptStatuses(actor, conversationId, message_ids.split(','));
    });
  }

  @Get(':conversationId/messages/:messageId/readers')
  messageReaders(
    @Req() request: NodeRequest, @Param('conversationId') conversationId: string,
    @Param('messageId') messageId: string, @Query() query: unknown,
  ) {
    return this.withActor(request, actor => this.conversations.messageReaders(actor, conversationId, messageId, cursorInput(query)));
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
