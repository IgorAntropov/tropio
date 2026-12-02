import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../http/bff-problem.js';
import type { PublicOrganizer } from '../identity/identity.service.js';
import { IdentityService } from '../identity/identity.service.js';
import { SocialFriendships } from '../social/friendships.js';
import type { GroupChatMetadata } from '../travel/trip-chat-access.js';
import { TripChatAccess } from '../travel/trip-chat-access.js';

export type ConversationIdentity = PublicOrganizer & { is_online?: boolean };

@Injectable()
export class ConversationAccess {
  constructor(
    @Inject(TripChatAccess) private readonly travel: TripChatAccess,
    @Inject(SocialFriendships) private readonly social: SocialFriendships,
    @Inject(IdentityService) private readonly identity: IdentityService,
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

  async readableTripIds(actorId: string) {
    return this.travel.readableTripIds(actorId).catch(() => {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    });
  }

  async groupSendSnapshot(actorId: string, tripId: string) {
    return this.travel.groupSendSnapshot(actorId, tripId).catch(() => {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    });
  }

  async groupMetadata(actorId: string, tripIds: string[], strict = false) {
    if (strict) {
      return this.travel.groupMetadata(actorId, tripIds);
    }
    return this.travel.groupMetadata(actorId, tripIds).catch(() => new Map<string, GroupChatMetadata>());
  }

  async groupDetails(actorId: string, tripId: string) {
    return this.travel.groupDetails(actorId, tripId).catch(() => {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    });
  }

  async groupCover(actorId: string, tripId: string, coverId: string) {
    return this.travel.groupCover(actorId, tripId, coverId).catch(() => {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    });
  }

  async identities(userIds: readonly string[], strict = false): Promise<Map<string, ConversationIdentity>> {
    const ids = [...new Set(userIds)];
    if (!ids.length) {
      return new Map();
    }
    const [profiles, active] = await Promise.all([
      this.identity.publicOrganizers(ids).catch((error: unknown) => {
        if (strict) {
          throw error;
        }
        return new Map<string, PublicOrganizer>();
      }),
      this.identity.activeTravelers(ids).catch(() => null),
    ]);
    return new Map([...profiles].map(([id, profile]) => [
      id,
      { ...profile, ...(active && { is_online: active.has(id) }) },
    ]));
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
