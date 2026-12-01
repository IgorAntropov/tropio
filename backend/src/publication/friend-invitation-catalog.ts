import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { GeoPublicationService } from '../geo/publication/geo-publication.service.js';
import { BffProblem } from '../http/bff-problem.js';
import { IdentityService } from '../identity/identity.service.js';
import type { PublicOrganizer } from '../identity/identity.service.js';
import { SocialFriendships } from '../social/friendships.js';
import { PublicCatalog } from '../travel/public-catalog.js';
import type { Candidate } from '../travel/public-catalog.js';
import { travelUuid } from '../travel/travel-input.js';
import type { TravelEditor } from '../travel/travel.service.js';
import {
  InvitationPublicationChanged,
  TripFriendInvitations,
} from '../travel/trip-friend-invitations.js';

type Search = { q: string; cursor?: string; limit: number };
type FriendProfile = { user: PublicOrganizer; friendshipId: string };
type NotificationCandidate = Awaited<ReturnType<PublicCatalog['friendInvitationCandidates']>>[number];
type CheckPublication = (publicationId: string, tripId?: string) => Promise<boolean>;
type SendCommand = Parameters<TripFriendInvitations['send']>[2];
type ResponseCommand = Parameters<TripFriendInvitations['respond']>[2];
const batchSize = 100;

function normalizedName(value: string) {
  return value.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').trim().replace(/\s+/gu, ' ');
}

function encodeCursor(signature: string, id: string) {
  return Buffer.from(signature + id).toString('base64url');
}

function decodeCursor(signature: string, cursor?: string) {
  if (cursor === undefined) {
    return undefined;
  }
  const decoded = Buffer.from(cursor, 'base64url').toString();
  if (!decoded.startsWith(signature)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const id = travelUuid(decoded.slice(signature.length));
  if (encodeCursor(signature, id) !== cursor) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return id;
}

function matchesNotificationCandidates(previous: NotificationCandidate[], current: NotificationCandidate[]) {
  const byId = new Map(current.map(invitation => [invitation.invitation_id, invitation]));
  return previous.length === current.length && previous.every((invitation) => {
    const next = byId.get(invitation.invitation_id);
    return next && next.publication_id === invitation.publication_id
      && next.access_generation === invitation.access_generation && next.friendship_id === invitation.friendship_id;
  });
}

@Injectable()
export class FriendInvitationCatalog {
  constructor(
    @Inject(TripFriendInvitations) private readonly invitations: TripFriendInvitations,
    @Inject(PublicCatalog) private readonly travel: PublicCatalog,
    @Inject(GeoPublicationService) private readonly geo: GeoPublicationService,
    @Inject(SocialFriendships) private readonly social: SocialFriendships,
    @Inject(IdentityService) private readonly identity: IdentityService,
  ) {}

  async candidates(tripId: string, viewer: TravelEditor, search: Search) {
    await this.invitations.assertTripOwner(tripId, viewer.userId);
    const query = normalizedName(search.q);
    const signature = createHash('sha256').update(JSON.stringify([viewer.userId, tripId, query])).digest('hex');
    const terms = query ? query.split(' ') : [];
    let after = decodeCursor(signature, search.cursor);
    const matching: FriendProfile[] = [];
    while (matching.length <= search.limit) {
      const batch = await this.social.friendCandidates(viewer.userId, after, batchSize);
      const profiles = await this.identity.publicOrganizers(batch.map(friend => friend.user_id));
      for (const friend of batch) {
        const user = profiles.get(friend.user_id);
        if (user && terms.every(term => normalizedName(user.display_name).includes(term))) {
          matching.push({ user, friendshipId: friend.friendship_id });
        }
      }
      if (batch.length < batchSize) {
        break;
      }
      after = batch.at(-1)!.user_id;
    }
    const page = matching.slice(0, search.limit);
    const states = await this.invitations.candidateStates(tripId, viewer.userId, page.map(({ user, friendshipId }) => ({
      recipient_user_id: user.id,
      friendship_id: friendshipId,
    })));
    const users = new Map(page.map(({ user }) => [user.id, user]));
    await viewer.confirmSession();
    return {
      viewer_id: viewer.userId,
      items: states.map(({ recipient_user_id, ...state }) => ({ user: users.get(recipient_user_id)!, ...state })),
      next_cursor: matching.length > search.limit ? encodeCursor(signature, page.at(-1)!.user.id) : null,
    };
  }

  send(tripId: string, editor: TravelEditor, command: SendCommand) {
    return this.withPublication(tripId, (_candidate, confirmPublicRoute) => this.invitations.send(tripId, editor, command, {
      confirmPublicRoute,
      confirmRecipient: async (recipientId) => {
        await this.identity.getPublicProfile(recipientId);
      },
      activeFriendshipId: recipientId => this.social.activeFriendshipId(editor.userId, recipientId),
    }));
  }

  revoke(tripId: string, invitationId: string, editor: TravelEditor) {
    return this.invitations.revoke(tripId, invitationId, editor, recipientId => this.social.activeFriendshipId(editor.userId, recipientId));
  }

  async notificationTrips(recipient: string, ids: string[]) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const candidates = await this.notificationCandidates(recipient, ids);
      if (!candidates.length) {
        return [];
      }
      const trips = [...new Map(candidates.map(candidate => [candidate.tripId, candidate])).values()];
      const visibleTrips = new Set<string>();
      let geoIssue: BffProblem | undefined;
      try {
        const summaries = await this.geo.readSummaries(trips.map(({ tripId, operationId, routes, poiIds }) => ({
          tripId,
          operationId,
          routes,
          poiIds,
        })));
        if (summaries.length !== trips.length) {
          throw new BffProblem('DEPENDENCY_UNAVAILABLE');
        }
        for (const [index, trip] of trips.entries()) {
          if (summaries[index]) {
            visibleTrips.add(trip.tripId);
          }
        }
      }
      catch (error) {
        if (!(error instanceof BffProblem) || error.code !== 'DEPENDENCY_UNAVAILABLE') {
          throw error;
        }
        geoIssue = error;
      }
      const current = await this.notificationCandidates(recipient, ids);
      if (!matchesNotificationCandidates(candidates, current)) {
        continue;
      }
      if (geoIssue) {
        throw geoIssue;
      }
      return current.filter(candidate => visibleTrips.has(candidate.tripId)).map(candidate => ({
        invitation_id: candidate.invitation_id,
        organizer_user_id: candidate.ownerId,
        trip_id: candidate.tripId,
        trip_title: candidate.snapshot.title,
        publication_id: candidate.publication_id,
        access_generation: candidate.access_generation,
      }));
    }
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  private async notificationCandidates(recipient: string, ids: string[]) {
    const candidates = await this.travel.friendInvitationCandidates(recipient, ids);
    if (!candidates.length) {
      return candidates;
    }
    const periods = await this.social.activeFriendshipIds(recipient, [...new Set(candidates.map(candidate => candidate.ownerId))]);
    return candidates.filter(candidate => periods.get(candidate.ownerId) === candidate.friendship_id);
  }

  async recipientState(invitationId: string, viewer: TravelEditor) {
    const tripId = await this.invitations.recipientTripId(invitationId, viewer.userId);
    return this.withPublication(tripId, async (candidate, confirmPublicRoute) => {
      if (!candidate) {
        throw new BffProblem('NOT_FOUND');
      }
      const checks = this.recipientChecks(viewer, confirmPublicRoute);
      const initial = await this.invitations.recipientState(invitationId, viewer, checks);
      const organizer = (await this.identity.publicOrganizers([initial.organizer_user_id])).get(initial.organizer_user_id) ?? null;
      const current = await this.invitations.recipientState(invitationId, viewer, checks);
      return {
        invitation_id: current.invitation_id,
        viewer_id: viewer.userId,
        trip: {
          trip_id: current.trip_id,
          title: candidate.snapshot.title,
          start_date: candidate.snapshot.start_date,
          end_date: candidate.snapshot.end_date,
          trip_type: candidate.snapshot.trip_type,
          cover_id: candidate.cover_id,
          organizer,
        },
        status: current.status,
        admission_mode: current.admission_mode,
        available_seats: current.available_seats,
        result_status: current.result_status,
        participation_status: current.participation_status,
        allowed_actions: current.allowed_actions,
      };
    });
  }

  async respond(invitationId: string, viewer: TravelEditor, command: ResponseCommand) {
    const tripId = await this.invitations.recipientTripId(invitationId, viewer.userId);
    return this.withPublication(tripId, (_candidate, confirmPublicRoute) =>
      this.invitations.respond(invitationId, viewer, command, this.recipientChecks(viewer, confirmPublicRoute)));
  }

  private recipientChecks(viewer: TravelEditor, confirmPublicRoute: CheckPublication) {
    return {
      confirmPublicRoute,
      activeFriendshipId: (organizerId: string) => this.social.activeFriendshipId(viewer.userId, organizerId),
    };
  }

  private async withPublication<T>(tripId: string, run: (candidate: Candidate | undefined, check: CheckPublication) => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const candidate = await this.travel.candidate(tripId);
      const check: CheckPublication = async (publicationId, checkedTripId = tripId) => {
        if (!candidate || candidate.publication_id !== publicationId || candidate.tripId !== checkedTripId) {
          throw new InvitationPublicationChanged();
        }
        const { operationId, routes, poiIds } = candidate;
        const [summary] = await this.geo.readSummaries([{
          tripId,
          operationId,
          routes,
          poiIds,
        }]);
        return Boolean(summary);
      };
      try {
        return await run(candidate, check);
      }
      catch (error) {
        if (!(error instanceof InvitationPublicationChanged)) {
          throw error;
        }
      }
    }
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
}
