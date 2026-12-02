import { Buffer } from 'node:buffer';
import type {
  IncomingMessage,
  Server,
} from 'node:http';
import type { Duplex } from 'node:stream';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import WebSocket, { WebSocketServer } from 'ws';
import type {
  RawData,
  VerifyClientCallbackAsync,
} from 'ws';
import { BffProblem } from '../http/bff-problem.js';
import { uuid } from '../identity/identity-input.js';
import {
  checkOrigin,
  requireSession,
} from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { SocialFriendships } from '../social/friendships.js';
import { TripChatAccess } from '../travel/trip-chat-access.js';
import { fields } from '../travel/travel-input.js';
import { Conversations } from './conversations.js';
import type {
  ConversationMessageCreated,
  ConversationReactionChanged,
  ConversationReceiptsChanged,
} from './conversations.js';
import { messageForViewer } from './conversations.js';

const endpoint = '/api/v1/conversations/socket';
const privateHeaders = { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie, Origin' };
const maxPending = 64;
const maxSubscriptions = 64;
const maxBufferedBytes = 256 * 1024;
const maintenanceInterval = 25_000;

type Session = { token: string; actor: string };
type Rights = Awaited<ReturnType<Conversations['subscriptionAccess']>>;
type Subscription = { rights: Rights };
type Peer = {
  session: Session;
  socket: WebSocket;
  subscriptions: Map<string, Subscription>;
  tail: Promise<void>;
  pending: number;
  refreshPending: boolean;
  subscribing: boolean;
  alive: boolean;
  closed: boolean;
};
type AccessChanged = {
  type: 'access.changed';
  conversation_id: string;
  can_read: boolean;
  can_send: boolean | null;
};

function command(data: RawData, binary: boolean) {
  if (binary || !Buffer.isBuffer(data)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  let value: unknown;
  try {
    value = JSON.parse(data.toString('utf8'));
  }
  catch {
    throw new BffProblem('INVALID_REQUEST');
  }
  const { type, conversation_id } = fields(value, ['type', 'conversation_id']);
  if (type !== 'subscribe' && type !== 'unsubscribe') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { type, id: uuid(conversation_id).toLowerCase() };
}

@Injectable()
export class ConversationSocket implements OnModuleDestroy {
  private readonly peers = new Set<Peer>();
  private readonly sessions = new WeakMap<IncomingMessage, Session>();
  private http?: Server;
  private server?: WebSocketServer;
  private timer?: NodeJS.Timeout;
  private stopped = false;

  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly identitySettings: IdentitySettings,
    @Inject(TripChatAccess) private readonly travel: TripChatAccess,
    @Inject(SocialFriendships) private readonly social: SocialFriendships,
    @Inject(Conversations) private readonly conversations: Conversations,
  ) {}

  attach(http: Server) {
    const server = new WebSocketServer({
      noServer: true,
      maxPayload: 1024,
      perMessageDeflate: false,
      handleProtocols: () => false,
      verifyClient: this.verifyUpgrade,
    });
    server.on('headers', (headers) => {
      for (const [name, value] of Object.entries(privateHeaders)) {
        headers.push(name + ': ' + value);
      }
    });
    http.on('upgrade', this.upgrade);
    this.http = http;
    this.server = server;
    this.identity.sessionChanged.on('changed', this.sessionChanged);
    this.travel.chatAccessChanged.on('changed', this.travelChanged);
    this.social.chatAccessChanged.on('changed', this.friendsChanged);
    this.conversations.messageCreated.on('created', this.publish);
    this.conversations.reactionChanged.on('changed', this.publish);
    this.conversations.receiptsChanged.on('changed', this.publish);
    this.timer = setInterval(() => this.maintainConnections(), maintenanceInterval);
    this.timer.unref();
  }

  private readonly upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (!this.server || request.url !== endpoint) {
      socket.destroy();
      return;
    }
    this.server.handleUpgrade(request, socket, head, client => this.connected(client, request));
  };

  private readonly verifyUpgrade: VerifyClientCallbackAsync = ({ req }, finish) => {
    void this.authenticateUpgrade(req).then((session) => {
      if (this.stopped) {
        finish(false, 503, undefined, privateHeaders);
        return;
      }
      this.sessions.set(req, session);
      finish(true);
    }, (error: unknown) => {
      const code = error instanceof BffProblem ? error.code : undefined;
      const status = code === 'CSRF_REJECTED' ? 403 : code === 'SESSION_REQUIRED' ? 401 : 503;
      finish(false, status, undefined, privateHeaders);
    });
  };

  private async authenticateUpgrade(request: IncomingMessage): Promise<Session> {
    checkOrigin(request, this.identitySettings.browserOrigin);
    const token = requireSession(request);
    return { token, actor: await this.identity.authenticate(token) };
  }

  private connected(socket: WebSocket, request: IncomingMessage) {
    const session = this.sessions.get(request);
    this.sessions.delete(request);
    if (!session || this.stopped) {
      socket.terminate();
      return;
    }
    const peer: Peer = {
      session,
      socket,
      subscriptions: new Map(),
      tail: Promise.resolve(),
      pending: 0,
      refreshPending: false,
      subscribing: false,
      alive: true,
      closed: false,
    };
    this.peers.add(peer);
    socket.on('message', (data, binary) => this.enqueue(peer, () => this.handleCommand(peer, data, binary)));
    socket.on('pong', () => {
      peer.alive = true;
    });
    socket.once('close', () => this.forget(peer));
    socket.on('error', () => {
      this.forget(peer);
      socket.terminate();
    });
    this.enqueue(peer, () => this.requireActiveSession(peer));
  }

  private async handleCommand(peer: Peer, data: RawData, binary: boolean) {
    const { type, id } = command(data, binary);
    await this.requireActiveSession(peer);
    if (type === 'unsubscribe') {
      if (peer.subscriptions.has(id)) {
        await this.checkAccess(peer, id);
        peer.subscriptions.delete(id);
      }
      return;
    }
    if (!peer.subscriptions.has(id) && peer.subscriptions.size >= maxSubscriptions) {
      this.closePeer(peer, 1008);
      return;
    }
    peer.subscribing = true;
    try {
      await this.checkAccess(peer, id, true);
    }
    finally {
      peer.subscribing = false;
    }
  }

  private async requireActiveSession(peer: Peer) {
    const actor = await this.identity.authenticate(peer.session.token);
    if (actor !== peer.session.actor) {
      throw new BffProblem('SESSION_REQUIRED');
    }
  }

  private async checkAccess(peer: Peer, id: string, announce = false) {
    let rights: Rights | undefined;
    try {
      rights = await this.conversations.subscriptionAccess(peer.session.actor, id);
    }
    catch (error) {
      if (!(error instanceof BffProblem) || error.code !== 'NOT_FOUND') {
        throw error;
      }
    }
    // The owner check can wait on I/O while the session is rotated or revoked.
    await this.requireActiveSession(peer);
    if (peer.closed) {
      return false;
    }
    const prior = peer.subscriptions.get(id);
    const canSend = rights ? rights.canSend : false;
    const changed = prior?.rights.canSend !== canSend;
    if (!rights) {
      peer.subscriptions.delete(id);
    }
    else if (prior) {
      prior.rights = rights;
    }
    else {
      peer.subscriptions.set(id, { rights });
    }
    if (announce || !rights || changed) {
      this.send(peer, {
        type: 'access.changed',
        conversation_id: id,
        can_read: Boolean(rights),
        can_send: canSend,
      });
    }
    return Boolean(rights) && !peer.closed;
  }

  private readonly publish = (
    event: ConversationMessageCreated | ConversationReactionChanged | ConversationReceiptsChanged,
    viewers?: ReadonlySet<string>,
  ) => {
    for (const peer of this.peers) {
      if (event.type === 'conversation.receipts_changed' && !viewers?.has(peer.session.actor)) {
        continue;
      }
      const id = event.conversation_id;
      const subscription = peer.subscriptions.get(id);
      if (subscription) {
        this.enqueue(peer, async () => {
          if (peer.subscriptions.get(id) !== subscription) {
            return;
          }
          await this.requireActiveSession(peer);
          if (await this.checkAccess(peer, id)) {
            this.send(peer, event.type === 'message.created' ? { ...event, message: messageForViewer(event.message, peer.session.actor) } : event);
          }
        });
      }
    }
  };

  private readonly sessionChanged = (actor: string) => {
    for (const peer of this.peers) {
      if (peer.session.actor === actor) {
        this.scheduleRefresh(peer);
      }
    }
  };

  private readonly travelChanged = (tripId: string) => {
    for (const peer of this.peers) {
      if (peer.subscribing) {
        this.scheduleRefresh(peer);
        continue;
      }
      for (const { rights } of peer.subscriptions.values()) {
        if (rights.tripId === tripId || rights.peerId) {
          this.scheduleRefresh(peer);
          break;
        }
      }
    }
  };

  private readonly friendsChanged = (first: string, second: string) => {
    for (const peer of this.peers) {
      const actor = peer.session.actor;
      const other = actor === first ? second : actor === second ? first : null;
      if (other && (peer.subscribing || [...peer.subscriptions.values()].some(({ rights }) => rights.peerId === other))) {
        this.scheduleRefresh(peer);
      }
    }
  };

  private scheduleRefresh(peer: Peer) {
    if (!peer.refreshPending) {
      peer.refreshPending = true;
      this.enqueue(peer, async () => {
        peer.refreshPending = false;
        await this.requireActiveSession(peer);
        for (const id of peer.subscriptions.keys()) {
          await this.checkAccess(peer, id);
          if (peer.closed) {
            break;
          }
        }
      });
    }
  }

  private enqueue(peer: Peer, work: () => Promise<void>) {
    if (peer.closed) {
      return;
    }
    if (peer.pending >= maxPending) {
      this.closePeer(peer, 1013);
      return;
    }
    peer.pending++;
    peer.tail = peer.tail.then(async () => {
      if (!peer.closed) {
        await work();
      }
    }).catch((error: unknown) => {
      const policy = error instanceof BffProblem && (error.code === 'SESSION_REQUIRED' || error.code === 'INVALID_REQUEST');
      this.closePeer(peer, policy ? 1008 : 1013);
    }).finally(() => {
      peer.pending--;
    });
  }

  private send(peer: Peer, event: AccessChanged | ConversationReactionChanged | ConversationReceiptsChanged
    | (Omit<ConversationMessageCreated, 'message'> & { message: ReturnType<typeof messageForViewer> })) {
    if (peer.closed || peer.socket.readyState !== WebSocket.OPEN) {
      return;
    }
    if (peer.socket.bufferedAmount >= maxBufferedBytes) {
      this.closePeer(peer, 1013);
      return;
    }
    peer.socket.send(JSON.stringify(event));
  }

  private forget(peer: Peer) {
    peer.closed = true;
    peer.subscriptions.clear();
    this.peers.delete(peer);
  }

  private closePeer(peer: Peer, code: number) {
    this.forget(peer);
    peer.socket.close(code);
  }

  private maintainConnections() {
    for (const peer of this.peers) {
      if (!peer.alive) {
        this.forget(peer);
        peer.socket.terminate();
        continue;
      }
      peer.alive = false;
      peer.socket.ping();
      this.scheduleRefresh(peer);
    }
  }

  onModuleDestroy() {
    this.stopped = true;
    clearInterval(this.timer);
    this.http?.off('upgrade', this.upgrade);
    this.identity.sessionChanged.off('changed', this.sessionChanged);
    this.travel.chatAccessChanged.off('changed', this.travelChanged);
    this.social.chatAccessChanged.off('changed', this.friendsChanged);
    this.conversations.messageCreated.off('created', this.publish);
    this.conversations.reactionChanged.off('changed', this.publish);
    this.conversations.receiptsChanged.off('changed', this.publish);
    for (const client of this.server?.clients ?? []) {
      client.terminate();
    }
    for (const peer of this.peers) {
      this.forget(peer);
    }
    this.server?.close();
  }
}
