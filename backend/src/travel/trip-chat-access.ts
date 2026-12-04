import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { paidPublicationVisibleSql } from './paid-departure-publication.js';
import { tripOrganizerSql } from './publication-state.js';
import type { TripCoverFile } from './trip-cover.js';
import { TravelDatabase } from './travel-database.js';

export type GroupChatAccess = 'write' | 'read' | 'none';
export type GroupChatMetadata = { title: string | null; cover_id: string | null };
export type TripChatRecipient = { recipient_user_id: string; participant_id: string | null };
export type TripChatRecipientCheck = TripChatRecipient & { id: string; trip_id: string };
type GroupSendSnapshot = { access: GroupChatAccess; recipients: TripChatRecipient[] };
export type GroupChatDetails = GroupChatMetadata & {
  roster_kind: 'current' | 'final';
  participants: { user_id: string; role: 'organizer' | 'participant' }[];
  catalog_available: boolean;
};

const liveTripSql = `t.lifecycle IN ('planned', 'in_progress')
  AND t.visibility = 'public' AND t.publication_id IS NOT NULL AND t.archived_at IS NULL
  AND ${paidPublicationVisibleSql('t.publication_id')}`;

const historicalTripSql = `t.lifecycle IN ('completed', 'cancelled')`;
const activeTripMembershipSql = `
  SELECT t.id, ${tripOrganizerSql} AS owner_user_id FROM travel.trips t WHERE ${tripOrganizerSql} = $1 AND ${liveTripSql}
  UNION ALL
  SELECT t.id, ${tripOrganizerSql} FROM travel.trip_participants viewer
  JOIN travel.trips t ON t.id = viewer.trip_id
  WHERE viewer.user_id = $1 AND viewer.status = 'confirmed' AND ${tripOrganizerSql} <> $1 AND ${liveTripSql}`;

const groupDecisionSql = `CASE
           WHEN ${liveTripSql} AND (${tripOrganizerSql} = $1 OR EXISTS (
             SELECT FROM travel.trip_participants p WHERE p.trip_id = t.id AND p.user_id = $1 AND p.status = 'confirmed'
           )) THEN 'write'
           WHEN s.organizer_user_id = $1 OR EXISTS (
             SELECT FROM travel.trip_chat_roster_members m WHERE m.trip_id = s.trip_id AND m.user_id = $1
           ) THEN 'read'
           ELSE 'none' END`;
const groupTripsSql = `FROM (SELECT DISTINCT unnest($2::text[]) AS id) requested
         LEFT JOIN travel.trips t ON t.id = requested.id::uuid
         LEFT JOIN travel.trip_chat_roster_snapshots s ON s.trip_id = t.id AND ${historicalTripSql}`;

const groupDecisionJoinSql = `CROSS JOIN LATERAL (SELECT ${groupDecisionSql} AS access) decision`;
const groupDecisionVersionSql = `${groupTripsSql}
  LEFT JOIN travel.trip_audit_events audit ON audit.id = s.audit_event_id
  ${groupDecisionJoinSql}`;
const groupVersionJoinSql = `LATERAL (
    SELECT v.snapshot, v.cover_id FROM travel.trip_versions v
    WHERE v.trip_id = t.id AND (
      (decision.access = 'write' AND v.publication_id = t.publication_id)
      OR (decision.access = 'read' AND v.created_at <= audit.occurred_at)
    )
    ORDER BY v.trip_version DESC LIMIT 1
  ) version ON true`;
const groupVersionSql = `${groupDecisionVersionSql} JOIN ${groupVersionJoinSql}`;
const groupTitleSql = `CASE WHEN jsonb_typeof(version.snapshot->'title') = 'string' THEN version.snapshot->>'title' END AS title`;

@Injectable()
export class TripChatAccess {
  readonly chatAccessChanged: TravelDatabase['chatAccessChanged'];

  constructor(@Inject(TravelDatabase) private readonly database: TravelDatabase) {
    this.chatAccessChanged = database.chatAccessChanged;
  }

  async groupAccess(userId: string, tripIds: readonly string[]): Promise<Map<string, GroupChatAccess>> {
    if (!tripIds.length) {
      return new Map();
    }
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ id: string; access: GroupChatAccess }>(
        `SELECT requested.id, ${groupDecisionSql} AS access ${groupTripsSql}`,
        [userId, tripIds],
      );
      return new Map(rows.map(({ id, access }) => [id, access]));
    });
  }

  async groupSendSnapshot(userId: string, tripId: string): Promise<GroupSendSnapshot> {
    return this.database.transaction(async (client) => {
      const { rows: [snapshot] } = await client.query<GroupSendSnapshot>(
        `SELECT decision.access, coalesce((
           SELECT jsonb_agg(recipient) FROM (
             SELECT ${tripOrganizerSql} AS recipient_user_id, NULL::uuid AS participant_id WHERE ${tripOrganizerSql} <> $1
             UNION ALL
             SELECT p.user_id, p.id FROM travel.trip_participants p
             WHERE p.trip_id = t.id AND p.status = 'confirmed' AND p.user_id NOT IN ($1, ${tripOrganizerSql})
           ) recipient
           WHERE decision.access = 'write'
         ), '[]'::jsonb) AS recipients
         ${groupTripsSql}
         ${groupDecisionJoinSql}`,
        [userId, [tripId]],
      );
      return snapshot!;
    });
  }

  async notificationRecipients(facts: readonly TripChatRecipientCheck[]): Promise<Set<string>> {
    if (!facts.length) {
      return new Set();
    }
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `SELECT requested.id FROM jsonb_to_recordset($1::jsonb)
           AS requested(id uuid, trip_id uuid, recipient_user_id uuid, participant_id uuid)
         JOIN travel.trips t ON t.id = requested.trip_id
         LEFT JOIN travel.trip_chat_roster_snapshots s ON s.trip_id = t.id AND ${historicalTripSql}
         WHERE (${liveTripSql} AND (
           (requested.participant_id IS NULL AND requested.recipient_user_id = ${tripOrganizerSql})
           OR EXISTS (
             SELECT FROM travel.trip_participants p
             WHERE (p.id, p.trip_id, p.user_id) = (requested.participant_id, t.id, requested.recipient_user_id)
               AND p.status = 'confirmed'
           )
         )) OR (
           (requested.participant_id IS NULL AND requested.recipient_user_id = s.organizer_user_id)
           OR EXISTS (
             SELECT FROM travel.trip_chat_roster_members m
             WHERE (m.trip_id, m.user_id, m.participant_entry_id) = (s.trip_id, requested.recipient_user_id, requested.participant_id)
           )
         )`,
        [JSON.stringify(facts)],
      );
      return new Set(rows.map(({ id }) => id));
    });
  }

  async readableTripIds(userId: string): Promise<string[]> {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ id: string }>(
        `SELECT id FROM (${activeTripMembershipSql}) active
         UNION
         SELECT s.trip_id FROM travel.trip_chat_roster_snapshots s JOIN travel.trips t ON t.id = s.trip_id
         WHERE s.organizer_user_id = $1 AND ${historicalTripSql}
         UNION
         SELECT m.trip_id FROM travel.trip_chat_roster_members m JOIN travel.trips t ON t.id = m.trip_id
         WHERE m.user_id = $1 AND ${historicalTripSql}`,
        [userId],
      );
      return rows.map(({ id }) => id);
    });
  }

  async groupMetadata(userId: string, tripIds: readonly string[]): Promise<Map<string, GroupChatMetadata>> {
    if (!tripIds.length) {
      return new Map();
    }
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ id: string } & GroupChatMetadata>(
        `SELECT requested.id, version.cover_id, ${groupTitleSql} ${groupVersionSql}`,
        [userId, tripIds],
      );
      return new Map(rows.map(({ id, ...metadata }) => [id, metadata]));
    });
  }

  async groupDetails(userId: string, tripId: string): Promise<GroupChatDetails | undefined> {
    return this.database.transaction(async (client) => {
      const { rows: [details] } = await client.query<GroupChatDetails>(
        `SELECT version.cover_id, ${groupTitleSql},
           CASE WHEN decision.access = 'write' THEN 'current' ELSE 'final' END AS roster_kind,
           (t.visibility = 'public' AND t.archived_at IS NULL AND ${paidPublicationVisibleSql('t.publication_id')} AND EXISTS (
             SELECT FROM travel.trip_catalog_entries c WHERE (c.trip_id, c.publication_id) = (t.id, t.publication_id)
           )) AS catalog_available,
           (SELECT jsonb_agg(member ORDER BY member.role, member.user_id) FROM (
             SELECT CASE WHEN decision.access = 'write' THEN ${tripOrganizerSql} ELSE s.organizer_user_id END AS user_id,
               'organizer'::text AS role
             UNION ALL
             SELECT p.user_id, 'participant' FROM travel.trip_participants p
             WHERE decision.access = 'write' AND p.trip_id = t.id AND p.status = 'confirmed' AND p.user_id <> ${tripOrganizerSql}
             UNION ALL
             SELECT m.user_id, 'participant' FROM travel.trip_chat_roster_members m
             WHERE decision.access = 'read' AND m.trip_id = s.trip_id AND m.user_id <> s.organizer_user_id
           ) member) AS participants
         ${groupDecisionVersionSql} LEFT JOIN ${groupVersionJoinSql}
         WHERE decision.access IN ('read', 'write')`,
        [userId, [tripId]],
      );
      return details;
    });
  }

  async groupCover(userId: string, tripId: string, coverId: string): Promise<TripCoverFile | undefined> {
    return this.database.transaction(async (client) => {
      const { rows: [cover] } = await client.query<TripCoverFile>(
        `SELECT c.content_type, c.bytes
         ${groupVersionSql}
         JOIN travel.trip_covers c ON (c.trip_id, c.id) = (t.id, version.cover_id)
         WHERE c.id = $3`,
        [userId, [tripId], coverId],
      );
      return cover;
    });
  }

  async activeTripPeers(userId: string, peerIds: readonly string[]): Promise<Set<string>> {
    if (!peerIds.length) {
      return new Set();
    }
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ user_id: string }>(
        `WITH active_trips AS (${activeTripMembershipSql})
         SELECT DISTINCT requested.id AS user_id FROM active_trips trip
         CROSS JOIN LATERAL (
           SELECT trip.owner_user_id AS user_id WHERE trip.owner_user_id = ANY ($2::text[]::uuid[])
           UNION ALL
           SELECT p.user_id FROM travel.trip_participants p
           WHERE p.trip_id = trip.id AND p.user_id = ANY ($2::text[]::uuid[]) AND p.status = 'confirmed'
         ) peer
         JOIN unnest($2::text[]) AS requested(id) ON requested.id::uuid = peer.user_id
         WHERE peer.user_id <> $1`,
        [userId, peerIds],
      );
      return new Set(rows.map(({ user_id }) => user_id));
    });
  }
}
