import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../http/bff-problem.js';
import { SocialFriendships } from '../social/friendships.js';
import { TripChatAccess } from '../travel/trip-chat-access.js';

@Injectable()
export class ConversationAccess {
  constructor(
    @Inject(TripChatAccess) private readonly travel: TripChatAccess,
    @Inject(SocialFriendships) private readonly social: SocialFriendships,
  ) {}

  async groups(actorId: string, tripIds: string[]) {
    if (!tripIds.length) {
      return new Map<string, 'write' | 'read' | 'none'>();
    }
    try {
      const decisions = await this.travel.groupAccess(actorId, tripIds);
      if (tripIds.every(id => decisions.has(id))) {
        return decisions;
      }
    }
    catch {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  async directWrites(actorId: string, peerIds: string[]) {
    const requested = new Set(peerIds);
    if (!requested.size) {
      return new Map<string, boolean | null>();
    }
    return new Promise<Map<string, boolean | null>>((resolve) => {
      const confirmed = new Set<string>();
      let pending = 2;
      let failed = false;
      const settled = (grants: { has: (peerId: string) => boolean } | null) => {
        pending -= 1;
        if (grants === null) {
          failed = true;
        }
        else {
          for (const peerId of requested) {
            if (grants.has(peerId)) {
              confirmed.add(peerId);
            }
          }
        }
        if (pending === 0 || confirmed.size === requested.size) {
          const unconfirmed = failed ? null : false;
          resolve(new Map(peerIds.map(peerId => [peerId, confirmed.has(peerId) ? true : unconfirmed])));
        }
      };
      void this.travel.activeTripPeers(actorId, peerIds).then(settled, () => settled(null));
      void this.social.activeFriendshipIds(actorId, peerIds).then(settled, () => settled(null));
    });
  }
}
