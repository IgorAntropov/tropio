import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module.js';
import { Organizations } from '../src/commerce/organizations.js';
import { PartnerVerifications } from '../src/commerce/partner-verifications.js';
import { GeoDatabase } from '../src/geo/geo-database.js';
import {
  duplicateDecisionInput,
  duplicateReportInput,
} from '../src/geo/pois/poi-duplicates.input.js';
import { PoiDuplicatesService } from '../src/geo/pois/poi-duplicates.service.js';
import { poiCreateInput } from '../src/geo/pois/poi-input.js';
import { PoiPublicationMediaService } from '../src/geo/pois/poi-publication-media.service.js';
import { PoiPublicationsService } from '../src/geo/pois/poi-publications.service.js';
import { createPoiReportInput } from '../src/geo/pois/poi-reports.input.js';
import { PoiReportsService } from '../src/geo/pois/poi-reports.service.js';
import { PoiService } from '../src/geo/pois/poi.service.js';
import type {
  PointInput,
  RouteObjectText,
  TrackInput,
} from '../src/geo/routes/route-input.js';
import { RouteService } from '../src/geo/routes/route.service.js';
import { BffProblem } from '../src/http/bff-problem.js';
import { IdentityDatabase } from '../src/identity/identity-database.js';
import { IdentityService } from '../src/identity/identity.service.js';
import { Conversations } from '../src/messaging/conversations.js';
import { CatalogService } from '../src/publication/catalog.service.js';
import { publishInput } from '../src/publication/publication-input.js';
import { PublicationWorker } from '../src/publication/publication-worker.js';
import { SocialFriendships } from '../src/social/friendships.js';
import { PoiAuthorSubscriptions } from '../src/social/poi-author-subscriptions.js';
import { PoiCollections } from '../src/social/poi-collections.js';
import { PoiRatings } from '../src/social/poi-ratings.js';
import { PoiSaves } from '../src/social/poi-saves.js';
import { ProfileSocial } from '../src/social/profile-social.js';
import { TripReviewDiscussions } from '../src/social/trip-review-discussions.js';
import { TripReviewReports } from '../src/social/trip-review-reports.js';
import { TripReviews } from '../src/social/trip-reviews.js';
import { parsePersonalEquipment } from '../src/travel/equipment/equipment-input.js';
import { EquipmentLibrary } from '../src/travel/equipment/equipment-library.service.js';
import { ProfileTrips } from '../src/travel/profile-trips.js';
import {
  createOrganizationDepartureInput,
  createOrganizationTemplateInput,
} from '../src/travel/organization-template-input.js';
import { OrganizationTravel } from '../src/travel/organization-travel.js';
import { PublicCatalog } from '../src/travel/public-catalog.js';
import { PublicationService } from '../src/travel/publication.service.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import {
  createTripInput,
  dayInput,
  updateTripInput,
} from '../src/travel/travel-input.js';
import { TravelService } from '../src/travel/travel.service.js';
import type { TravelEditor } from '../src/travel/travel.service.js';
import { recordLifecycle } from '../src/travel/trip-lifecycle.js';
import type { TripLifecycle } from '../src/travel/trip-lifecycle.js';
import {
  demoPhoto,
  seedFeedDemo,
} from './feed-demo.js';
import type { FeedDemo } from './feed-demo.js';
import { seedFriendInvitations } from './friend-invitation-demo.js';
import type { FriendInvitationDemo } from './friend-invitation-demo.js';

type DemoRoutePhoto = ({ point: number } | { track: number }) & { asset: string };

interface DemoStop {
  name?: string;
  lon: number;
  lat: number;
  poi?: number;
  incomingTrack?: Pick<TrackInput, 'name' | 'description'> & { transport_mode?: TrackInput['transport_mode'] };
  incomingTrackAttributes?: Pick<RouteObjectText, 'difficulty' | 'surface_override'>;
  schedule?: NonNullable<PointInput['schedule']>;
}

type DemoPoi = Omit<DemoStop, 'incomingTrack' | 'incomingTrackAttributes' | 'schedule' | 'poi'> & { name: string; category: string; description: string };

interface DemoTrip {
  id: string;
  slug: string;
  owner: string;
  status: string;
  title: string;
  summary: string;
  startDate: string | null;
  endDate?: string;
  timezone: string;
  transportMode: string;
  difficulty: string;
  freeCapacity: number;
  admissionMode: string;
  cover?: string;
  routePhotos?: DemoRoutePhoto[];
  equipment?: { label: string; required: boolean }[];
  days: { description: string; stops: DemoStop[] }[];
  pois?: DemoPoi[];
  publicPois?: DemoPoi[];
}

interface TravelVersion {
  version: number;
  organizer: { id: string; email: string; displayName: string };
  trips: DemoTrip[];
  poiModerator?: TravelVersion['organizer'];
  standalonePoiOwner?: 'organizer';
  standalonePoiPublications?: {
    id: string;
    name: string;
    description: string;
    category: string;
    position: { lon: number; lat: number };
    state: 'pending' | 'approved';
    photos?: string[];
    savedBy?: string[];
    usedInTrips?: { ownerId: string; tripId: string }[];
  }[];
  globalPoiDuplicate?: {
    duplicateTripId: string;
    primaryTripId: string;
    state?: 'pending' | 'confirmed';
    reportReason?: string;
  };
}

interface EquipmentVersion {
  version: number;
  personalEquipment: {
    label: string;
    icon?: string;
    group?: { label: string };
    subgroup?: { label: string };
  }[];
}

interface AccountTripsVersion {
  version: number;
  accountTrips: {
    archive: { id: string; title: string; description: string };
    favorites: string[];
    participation: { tripId: string; mode: 'open' | 'request' }[];
  };
}

interface TravelersVersion {
  version: number;
  travelers: TravelVersion['organizer'][];
}

interface AvatarsVersion {
  version: number;
  initialAvatarId: string;
  avatars: { userId: string; avatarId: string }[];
}

interface FriendsVersion {
  version: number;
  friendRequests: { id: string; senderId: string; recipientId: string; status: 'pending' | 'accepted' }[];
}

interface Journey {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  startsInDays: number;
  timezone: string;
  transportMode: string;
  freeCapacity: number;
  admissionMode: 'open' | 'request';
  lifecycle: TripLifecycle;
  stops: DemoStop[];
  confirmed?: string[];
  declined?: string[];
  removed?: string[];
  pending?: string[];
  favorite?: boolean;
  cover?: string;
  routePhotos?: DemoRoutePhoto[];
  publicPois?: DemoPoi[];
}

interface JourneysVersion {
  version: number;
  journeys: Journey[];
  poiModerator?: TravelVersion['organizer'];
  completions?: { tripId: string; participantId: string; stars?: number }[];
  bios?: { userId: string; bio: string }[];
}

interface FeedVersion extends JourneysVersion {
  feed: FeedDemo;
}

interface TripReviewsVersion extends JourneysVersion {
  reviews: { tripId: string; authorId: string; stars: number; text: string }[];
}

interface TripReviewReportsVersion extends JourneysVersion {
  reviewReports: { tripId: string; authorId: string; reporterId: string; reason: string }[];
}

interface TripReviewDiscussionsVersion extends JourneysVersion {
  reviewDiscussions: {
    tripId: string;
    authorId: string;
    replies: {
      userId: string;
      clientRequestId: string;
      text: string;
      report?: { reporterId: string; reason: string };
    }[];
  }[];
}

export interface FriendInvitationVersion extends JourneysVersion {
  friendInvitations: FriendInvitationDemo;
}

interface DemoConversation {
  tripId: string;
  peerId?: string;
  messages: {
    authorId: string;
    text?: string;
    media?: 'voice' | 'video';
    attachments?: DemoAttachment[];
    location?: { latitude: number; longitude: number };
    replyTo?: number;
    reactions?: { userId: string; emoji: string }[];
    receipts?: { userId: string; status: 'delivered' | 'read' }[];
  }[];
}

type DemoAttachment = 'grovePhoto' | 'grovePdf' | 'groveVideo';

export interface ChatVersion extends JourneysVersion {
  chats: {
    travelers: TravelVersion['organizer'][];
    conversations: DemoConversation[];
  };
}

export interface OrganizationVersion {
  version: number;
  organizations: {
    id: string;
    name: string;
    ownerId: string;
    editorId: string;
    template: {
      title: string;
      description?: string;
      days: { description?: string }[];
    };
    departure: {
      start_date: string;
      end_date?: string;
      capacity: number;
      price_minor: number;
      currency: string;
      sales_start_date?: string;
      sales_end_date?: string;
    };
  }[];
}

export interface OrganizationDepartureVersion {
  version: number;
  organizationDepartures: OrganizationVersion['organizations'][number]['departure'] & { organizationId: string };
}

export interface DepartureChangesVersion {
  version: number;
  departureChanges: {
    organizationId: string;
    organizationName: string;
    owner: TravelVersion['organizer'];
    editor: TravelVersion['organizer'];
    applicant: TravelVersion['organizer'];
    template: OrganizationVersion['organizations'][number]['template'];
    startDates: string[];
  };
}

export interface PartnerVerificationVersion {
  version: number;
  partnerVerification: { organizationId: string; decisionId: string; verifierId: string; durationDays: number };
}

interface PoiRatingVersion {
  version: number;
  poiRatings: {
    publicationVersion: number;
    placeId: string;
    votes: { userId: string; score: number; tripId?: string }[];
  };
}

interface PoiGuideVersion {
  version: number;
  poiGuide: {
    publicationVersion: number;
    authorId: string;
    placeId: string;
    contributors: (TravelVersion['organizer'] & { tripId: string })[];
  };
}

interface PoiCollectionVersion {
  version: number;
  poiCollections: {
    id: string;
    name: string;
    places: { publicationVersion: number; placeId: string }[];
  }[];
}

type DemoApprovedPlace = NonNullable<TravelVersion['standalonePoiPublications']>[number] & { state: 'approved' };

interface PoiAuthorSubscriptionVersion {
  version: number;
  poiModerator: TravelVersion['organizer'];
  poiAuthorSubscription: { authorId: string; previousPlace: DemoApprovedPlace; newPlace: DemoApprovedPlace };
}

interface PoiAuthorShowcaseVersion {
  version: number;
  poiModerator: TravelVersion['organizer'];
  poiAuthorShowcase: { authorId: string; places: [DemoApprovedPlace, DemoApprovedPlace] };
}

interface PoiReportModerationVersion {
  version: number;
  poiModerator: TravelVersion['organizer'];
  poiReportModeration: {
    authorId: string;
    place: DemoApprovedPlace & { photos: [string, string] };
    markerTrip: Omit<DemoTrip, 'owner'>;
    routeTrip: Omit<DemoTrip, 'owner'>;
    reportDetails: string;
  };
}

export type DemoVersion = EquipmentVersion | TravelVersion | AccountTripsVersion | TravelersVersion | JourneysVersion | AvatarsVersion | FriendsVersion
  | FeedVersion | FriendInvitationVersion | ChatVersion | TripReviewsVersion | TripReviewReportsVersion | TripReviewDiscussionsVersion
  | OrganizationVersion | OrganizationDepartureVersion | PartnerVerificationVersion | PoiRatingVersion | PoiCollectionVersion | PoiAuthorSubscriptionVersion
  | PoiReportModerationVersion | PoiAuthorShowcaseVersion | PoiGuideVersion | DepartureChangesVersion;

interface DemoContext {
  identityUrl: string;
  travelUrl: string;
  geoUrl: string;
  socialUrl: string;
  messagingUrl?: string;
  commerceUrl?: string;
  organizationSeed?: { version: number; organization: OrganizationVersion['organizations'][number] };
  travelerId: string;
  startedAt: Date;
  assetsDirectory?: string;
  mediaDirectory?: string;
}

const demoChatMedia = {
  voice: { filename: 'meeting-point.m4a', contentType: 'audio/mp4' },
  video: { filename: 'meeting-point.mp4', contentType: 'video/mp4' },
} as const;

const demoChatAttachments = {
  grovePhoto: {
    kind: 'photo',
    file: 'places/grove.webp',
    name: 'Университетская роща.webp',
    contentType: 'image/webp',
  },
  grovePdf: {
    kind: 'pdf',
    file: 'grove-meeting.pdf',
    name: 'План прогулки.pdf',
    contentType: 'application/pdf',
  },
  groveVideo: {
    kind: 'video',
    file: 'grove-approach.mp4',
    name: 'Подход к роще.mp4',
    contentType: 'video/mp4',
  },
} as const;

function commandKey(tripId: string, version: number, action: string) {
  const bytes = createHash('sha256').update(`tropio/demo/${version}/${tripId}/${action}`).digest();
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex', 0, 16);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function localDate(start: string, offset: number) {
  const date = new Date(start + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

export async function publishDemoTrip(
  publications: Pick<PublicationService, 'publish' | 'status'>, worker: Pick<PublicationWorker, 'prepare'>, editor: TravelEditor, tripId: string,
  command: ReturnType<typeof publishInput>, initialKey: string,
) {
  const retryUntil = Date.now() + 120_000;
  let delay = 1000;
  let operation = await publications.publish(editor, tripId, initialKey, command);
  while (operation.status !== 'succeeded') {
    if (Date.now() >= retryUntil) {
      const latest = await publications.status(editor.userId, tripId, operation.operation_id);
      if (latest.status === 'succeeded') {
        return latest.trip_revision_id;
      }
      throw new Error(`Истекло время ожидания публикации демопоездки ${tripId}`);
    }
    if (operation.status === 'failed') {
      if (operation.code !== 'PUBLICATION_TIMED_OUT') {
        throw new Error(`Публикация демопоездки ${tripId}: ${operation.code}`);
      }
      operation = await publications.publish(editor, tripId, operation.operation_id, command);
      delay = 1000;
      continue;
    }
    await worker.prepare({ id: operation.operation_id, trip_id: tripId });
    operation = await publications.status(editor.userId, tripId, operation.operation_id);
    if (operation.status === 'pending') {
      await new Promise(resolve => setTimeout(resolve, Math.min(delay, retryUntil - Date.now())));
      delay = Math.min(delay * 2, 32_000);
    }
  }
  return operation.trip_revision_id;
}

async function seedPersonalEquipment(library: EquipmentLibrary, editor: TravelEditor, version: EquipmentVersion) {
  for (const [index, fields] of version.personalEquipment.entries()) {
    for (let attempt = 0; ; attempt++) {
      const suffix = attempt === 0 ? '' : attempt === 1 ? ' (пример)' : ` (пример ${attempt})`;
      const input = parsePersonalEquipment({ ...fields, label: fields.label + suffix });
      const key = commandKey(editor.userId, version.version, `equipment/${index}/${attempt}`);
      try {
        const item = await library.add(editor, key, input);
        if (item.scope === 'personal' && item.icon === fields.icon
          && item.group?.label.toLowerCase() === fields.group?.label.toLowerCase()
          && item.subgroup?.label.toLowerCase() === fields.subgroup?.label.toLowerCase()) {
          break;
        }
      }
      catch (error) {
        if (!(error instanceof BffProblem) || error.code !== 'EQUIPMENT_DETAILS_CONFLICT') {
          throw error;
        }
      }
    }
  }
}

async function unlessTripChanged<T>(operation: Promise<T>, skip: BffProblem['code'][]) {
  try {
    return await operation;
  }
  catch (error) {
    if (!(error instanceof BffProblem) || !skip.includes(error.code)) {
      throw error;
    }
  }
}

async function seedTripPois(pois: PoiService, actorId: string, tripId: string, version: number, places: DemoPoi[], moderatorId?: string) {
  const { items } = await pois.categories();
  const categories = new Map(items.map(({ code, category_id }) => [code, category_id]));
  const placeIds: string[] = [];
  for (const [index, { name, lon, lat, category, description }] of places.entries()) {
    const categoryId = categories.get(category);
    if (!categoryId) {
      throw new Error(`Неизвестная категория POI ${category} в демопоездке ${tripId}`);
    }
    const input = poiCreateInput({
      category_id: categoryId,
      name,
      description,
      position: { lon, lat },
      ...(moderatorId ? { visibility: 'global' } : { visibility: 'trip', scope_trip_id: tripId }),
    });
    if (!moderatorId) {
      const place = await unlessTripChanged(pois.create(actorId, commandKey(tripId, version, `poi/${index}`), input), ['NOT_FOUND']);
      if (place) {
        placeIds[index] = place.poi_id;
      }
      continue;
    }
    const place = await pois.create(actorId, commandKey(tripId, version, `public-poi/${index}`), input);
    await pois.moderate(moderatorId, place.poi_id, commandKey(tripId, version, `review-poi/${index}`), {
      poi_revision_id: place.poi_revision_id!,
      decision: 'approved',
    });
    await pois.attach(actorId, tripId, place.poi_id, commandKey(tripId, version, `attach-poi/${index}`));
    placeIds[index] = place.poi_id;
  }
  return placeIds;
}

async function prepareTripSeeder(application: INestApplicationContext, version: number, assetsDirectory?: string, moderatorId?: string) {
  const geo = application.get(RouteService);
  const pois = application.get(PoiService);
  const travel = application.get(TravelService);
  const publications = application.get(PublicationService);
  const worker = application.get(PublicationWorker);
  const { difficulties } = await application.get(PublicCatalog).filterOptions();
  return async (editor: TravelEditor, trip: Omit<DemoTrip, 'owner' | 'slug'>, publicPlace?: { id: string; use: 'marker' | 'anchor' }) => {
    const difficulty = difficulties.find(level => level.value === trip.difficulty);
    if (!difficulty || !trip.days.length || !['published', 'draft'].includes(trip.status)) {
      throw new Error(`Некорректные поля демопоездки ${trip.id}`);
    }
    if (trip.pois?.length && trip.status !== 'draft') {
      throw new Error(`POI демопоездки ${trip.id} требуют личного черновика`);
    }
    if (trip.publicPois?.length && (!moderatorId || trip.status !== 'published')) {
      throw new Error(`Открытые POI демопоездки ${trip.id} требуют публикации и модератора`);
    }
    const key = (action: string) => commandKey(trip.id, version, action);
    const dateForDay = (index: number) => trip.startDate && localDate(trip.startDate, index);
    const cover = trip.cover ? await demoPhoto(assetsDirectory, trip.cover) : undefined;
    const fields = createTripInput({
      title: trip.title,
      description: trip.summary,
      start_date: trip.startDate,
      end_date: trip.endDate ?? dateForDay(trip.days.length - 1),
      timezone: trip.timezone,
      difficulty: difficulty.label,
      free_capacity: trip.freeCapacity,
      admission_mode: trip.admissionMode,
      ...(trip.equipment && { equipment: trip.equipment }),
      ...(cover && { cover: { content_type: cover.contentType, data_base64: cover.bytes.toString('base64') } }),
    });
    let draft = await travel.createTrip(editor, key('create'), fields, trip.id);
    const linkedPois = trip.days.some(day => day.stops.some(stop => stop.poi !== undefined));
    const draftPois = linkedPois && trip.pois?.length ? await seedTripPois(pois, editor.userId, trip.id, version, trip.pois) : [];
    const routes: ReturnType<typeof publishInput>['routes'] = [];
    for (const [index, day] of trip.days.entries()) {
      if (day.stops.length < 2) {
        throw new Error(`День ${index + 1} демопоездки ${trip.id} требует двух остановок`);
      }
      const input = dayInput({
        trip_revision_id: draft.trip_revision_id,
        description: day.description,
        local_date: dateForDay(index),
      }, true);
      draft = index === 0
        ? await travel.updateDay(editor, draft.days[0]!.day_id, key('first-day'), input)
        : await travel.createDay(editor, trip.id, key(`day/${index}`), input);
      const dayId = draft.days[index]!.day_id;
      draft = await travel.bindRoute(editor, dayId, key(`bind/${index}`), { trip_revision_id: draft.trip_revision_id });
      const routeId = draft.days[index]!.route_id!;
      const geometry = await geo.replace(editor.userId, routeId, key(`geometry/${index}`), {
        route_revision_id: null,
        points: day.stops.map(({ name, lon, lat, schedule, poi }, stopIndex) => {
          const anchor = publicPlace?.use === 'anchor' && index === 0 && stopIndex === 0;
          const poiId = anchor ? publicPlace.id : poi === undefined ? undefined : draftPois[poi];
          if (poi !== undefined && (!Number.isInteger(poi) || poi < 0 || !poiId)) {
            throw new Error(`Неизвестная POI остановки в демопоездке ${trip.id}`);
          }
          return {
            name,
            position: { lon, lat },
            ...(poiId && { poi_id: poiId }),
            ...(schedule && { schedule }),
          };
        }),
        tracks: day.stops.slice(1).map(({ incomingTrack }) => ({
          build_mode: 'straight',
          transport_mode: trip.transportMode,
          ...incomingTrack,
        })),
      });
      let routeRevision = geometry.route_revision_id!;
      for (const [position, { incomingTrackAttributes }] of day.stops.slice(1).entries()) {
        if (incomingTrackAttributes) {
          const saved = await geo.updateObjectText(editor.userId, routeId, key(`track-attributes/${index}/${position}`), {
            route_revision_id: routeRevision,
            target: { kind: 'track', id: geometry.tracks[position]!.track_id },
            changes: incomingTrackAttributes,
          });
          routeRevision = saved.route_revision_id;
        }
      }
      for (const [position, photo] of (index === 0 ? trip.routePhotos ?? [] : []).entries()) {
        const image = await demoPhoto(assetsDirectory, photo.asset);
        const target = 'point' in photo
          ? { point_id: geometry.points[photo.point]?.point_id }
          : { track_id: geometry.tracks[photo.track]?.track_id };
        const media = await geo.addObjectMedia(editor.userId, routeId, key(`route-photo/${position}`), {
          route_revision_id: routeRevision,
          ...target,
          content_type: image.contentType,
          data_base64: image.bytes.toString('base64'),
        });
        routeRevision = media.route_revision_id;
      }
      routes.push({ day_id: dayId, route_id: routeId, route_revision_id: routeRevision });
    }
    if (trip.pois?.length && !linkedPois) {
      await seedTripPois(pois, editor.userId, trip.id, version, trip.pois);
    }
    if (trip.status === 'published') {
      const poiIds = trip.publicPois?.length
        ? await seedTripPois(pois, editor.userId, trip.id, version, trip.publicPois, moderatorId)
        : [];
      if (publicPlace?.use === 'marker') {
        await pois.attach(editor.userId, trip.id, publicPlace.id, key('attach-marker'));
        poiIds.push(publicPlace.id);
      }
      draft = await travel.updateTrip(editor, trip.id, key('public'), updateTripInput({
        trip_revision_id: draft.trip_revision_id,
        visibility: 'public',
      }));
      const revision = await publishDemoTrip(publications, worker, editor, trip.id, publishInput({
        trip_revision_id: draft.trip_revision_id,
        routes,
        poi_ids: poiIds,
      }), key('publish'));
      return { revision, routes, poiIds };
    }
  };
}

async function seedJourneyRelations(
  database: TravelDatabase, catalog: CatalogService,
  journey: Pick<Journey, 'id' | 'ownerId' | 'admissionMode' | 'confirmed' | 'declined' | 'pending' | 'removed' | 'favorite'>,
  travelerId: string, owner: (id: string) => TravelEditor,
) {
  const history = await database.transaction(async (client) => {
    const { rows } = await client.query<{ user_id: string; state: 'finished' | 'removed' | 'pending' | 'favorite'; id: string | null }>(
      `SELECT user_id, CASE WHEN status = 'removed' THEN 'removed' ELSE 'finished' END AS state, id
       FROM travel.trip_participants WHERE trip_id = $1
       UNION ALL SELECT applicant_user_id, CASE WHEN status = 'pending' THEN 'pending' ELSE 'finished' END, id
         FROM travel.trip_applications WHERE trip_id = $1
       UNION ALL SELECT user_id, 'favorite', NULL FROM travel.trip_favorites WHERE trip_id = $1 AND user_id = $2
       UNION ALL SELECT actor_user_id, 'favorite', NULL FROM travel.trip_audit_events
         WHERE trip_id = $1 AND actor_user_id = $2 AND action IN ('trip.favorite.add', 'trip.favorite.remove')`,
      [journey.id, travelerId],
    );
    return rows;
  });
  const decided = new Set(history.filter(item => item.state === 'finished' || item.state === 'removed').map(item => item.user_id));
  const removed = new Set(history.filter(item => item.state === 'removed').map(item => item.user_id));
  const pending = new Map(history.filter(item => item.state === 'pending').map(item => [item.user_id, item.id!]));
  const editor = owner(journey.ownerId);
  const decisions = [
    ...(journey.confirmed ?? []).map(userId => ({ userId, action: 'accept' as const })),
    ...(journey.declined ?? []).map(userId => ({ userId, action: 'decline' as const })),
  ];
  for (const { userId, action } of decisions) {
    if (decided.has(userId)) {
      continue;
    }
    let requestId = pending.get(userId);
    if (!requestId) {
      const result = await catalog.apply(journey.id, owner(userId), action === 'decline' ? 'request' : journey.admissionMode);
      if (result.status === 'joined') {
        continue;
      }
      const { items } = await catalog.roster(journey.id, editor.userId);
      requestId = items.find(item => item.user_id === userId && item.status === 'pending')?.id;
    }
    if (requestId) {
      await catalog.decideRoster(journey.id, editor, requestId, action);
    }
  }
  for (const userId of journey.pending ?? []) {
    if (!decided.has(userId) && !pending.has(userId)) {
      await catalog.apply(journey.id, owner(userId), 'request');
    }
  }
  for (const userId of journey.removed ?? []) {
    if (removed.has(userId)) {
      continue;
    }
    await catalog.apply(journey.id, owner(userId), 'open');
    const { items } = await catalog.roster(journey.id, editor.userId);
    const participant = items.find(item => item.user_id === userId && item.status === 'joined');
    if (participant) {
      await catalog.decideRoster(journey.id, editor, participant.id, 'remove');
    }
  }
  if (journey.favorite && !history.some(item => item.state === 'favorite')) {
    await catalog.setFavorite(journey.id, owner(travelerId), true);
  }
}

async function seedDepartureChanges(application: INestApplicationContext, context: DemoContext, version: DepartureChangesVersion) {
  const { organizationId, organizationName, owner, editor, applicant, template: program, startDates } = version.departureChanges;
  const organizations = application.get(Organizations);
  const organizationTravel = application.get(OrganizationTravel);
  const identity = application.get(IdentityService);
  const actor = (userId: string): TravelEditor => ({ userId, confirmSession: async () => {
    await identity.getPublicProfile(userId);
  } });
  const organizer = actor(owner.id);
  const key = (action: string) => commandKey(organizationId, version.version, action);
  const org = await organizations.create(organizer, key('organization'), { name: organizationName, owner_user_id: owner.id }, organizationId);
  const membership = await organizations.listMembers(organizer, org.id);
  if (!membership.items.some(member => member.user_id === editor.id)) {
    await organizations.setMember(organizer, org.id, editor.id, true);
  }
  const template = await organizationTravel.createTemplate(organizer, org.id, key('template'), createOrganizationTemplateInput(program));
  const travel = application.get(TravelService);
  const catalog = application.get(CatalogService);
  const cover = await demoPhoto(context.assetsDirectory, 'places/grove.webp');
  const timezone = 'Asia/Tomsk';
  for (const start of startDates) {
    const trip = await organizationTravel.createDeparture(organizer, org.id, template.id, key(`departure/${start}`), createOrganizationDepartureInput({
      template_revision_id: template.template_revision_id,
      start_date: start,
      end_date: localDate(start, 1),
      capacity: 8,
      price_minor: 0,
      currency: 'RUB',
    }));
    const current = await travel.readDraft(owner.id, trip.id);
    if (current.lifecycle !== 'planned' || current.start_date !== start) {
      continue;
    }
    const tripKey = (action: string) => commandKey(trip.id, version.version, action);
    if (!current.publication_id) {
      let draft = await travel.updateTrip(organizer, trip.id, tripKey('public'), updateTripInput({
        trip_revision_id: trip.trip_revision_id,
        visibility: 'public',
        admission_mode: 'request',
        timezone,
        difficulty: 'Легко',
        cover: { content_type: cover.contentType, data_base64: cover.bytes.toString('base64') },
      }));
      const routes: ReturnType<typeof publishInput>['routes'] = [];
      for (const [index, day] of draft.days.entries()) {
        draft = await travel.bindRoute(organizer, day.day_id, tripKey(`route/${index}`), { trip_revision_id: draft.trip_revision_id });
        const routeId = draft.days[index]!.route_id!;
        const geometry = await application.get(RouteService).replace(owner.id, routeId, tripKey(`geometry/${index}`), {
          route_revision_id: null,
          points: [
            { name: index ? 'Сосновый бор' : 'Место сбора', position: { lon: 84.926, lat: 56.456 }, schedule: { local_date: localDate(start, index), local_time: '09:30', timezone } },
            { name: 'Берег Томи', position: { lon: 84.911, lat: 56.427 } },
          ],
          tracks: [{ build_mode: 'straight', transport_mode: 'foot' }],
        });
        routes.push({ day_id: day.day_id, route_id: routeId, route_revision_id: geometry.route_revision_id! });
      }
      await publishDemoTrip(application.get(PublicationService), application.get(PublicationWorker), organizer, trip.id, publishInput({
        trip_revision_id: draft.trip_revision_id,
        routes,
        poi_ids: [],
      }), tripKey('publish'));
    }
    await seedJourneyRelations(application.get(TravelDatabase), catalog, {
      id: trip.id,
      ownerId: owner.id,
      admissionMode: 'request',
      confirmed: [context.travelerId],
      pending: [applicant.id],
    }, context.travelerId, actor);
  }
}

async function seedJourneyChats(
  conversations: Conversations,
  examples: readonly DemoConversation[],
  organizerId: string,
  travelerId: string,
  key: (action: string) => string,
  { assetsDirectory, mediaDirectory }: Pick<DemoContext, 'assetsDirectory' | 'mediaDirectory'>,
) {
  for (const { tripId, peerId, messages } of examples) {
    const chat = await unlessTripChanged(peerId
      ? conversations.openDirect(travelerId, peerId)
      : conversations.openTrip(organizerId, tripId), ['NOT_FOUND']);
    if (!chat) {
      continue;
    }
    const scope = peerId ? `demo-chat/direct/${peerId}` : 'demo-chat/trip';
    const savedIds = new Map<number, string>();
    for (const [index, { authorId, text, media, replyTo, reactions, attachments, location, receipts }] of messages.entries()) {
      const target = replyTo === undefined ? undefined : savedIds.get(replyTo);
      if (replyTo !== undefined && !target) {
        continue;
      }
      const saved = await unlessTripChanged((async () => {
        const mediaId = media ? key(`${scope}/${index}/media`) : undefined;
        if (media && mediaId) {
          if (!mediaDirectory) {
            throw new Error('Для демонстрационной записи нужен каталог медиафайлов.');
          }
          const { filename, contentType } = demoChatMedia[media];
          await conversations.uploadMedia(authorId, chat.id, mediaId, async () => ({
            kind: media,
            contentType,
            bytes: await readFile(join(mediaDirectory, filename)),
          }));
        }
        const attachmentIds: string[] = [];
        for (const [position, attachment] of (attachments ?? []).entries()) {
          const { kind, file, name, contentType } = demoChatAttachments[attachment];
          const directory = kind === 'photo' ? assetsDirectory : mediaDirectory;
          if (!directory) {
            throw new Error('Для демонстрационного вложения нужен каталог медиафайлов.');
          }
          const id = key(`${scope}/${index}/attachment/${position}`);
          await conversations.uploadAttachment(authorId, chat.id, id, async () => ({
            kind,
            name,
            contentType,
            bytes: await readFile(join(directory, file)),
          }));
          attachmentIds.push(id);
        }
        return conversations.send(authorId, chat.id, key(`${scope}/${index}`), text ?? '', target, mediaId, {
          ...(attachmentIds.length && { attachmentIds }),
          ...(location && { location }),
        });
      })(), ['NOT_FOUND', 'CONVERSATION_READ_ONLY']);
      if (!saved) {
        continue;
      }
      savedIds.set(index, saved.id);
      for (const { userId, emoji } of reactions ?? []) {
        const state = await unlessTripChanged(conversations.reactions(userId, chat.id, [saved.id]), ['NOT_FOUND']);
        if (state?.items[0]?.own_emoji === null) {
          await unlessTripChanged(conversations.setReaction(userId, chat.id, saved.id, emoji), ['NOT_FOUND', 'CONVERSATION_READ_ONLY']);
        }
      }
      for (const { userId, status } of receipts ?? []) {
        if (status === 'read') {
          await unlessTripChanged(conversations.markRead(userId, chat.id, saved.id), ['NOT_FOUND']);
        }
        else {
          await unlessTripChanged(conversations.acknowledgeDelivery(userId, chat.id, [saved.id]), ['NOT_FOUND']);
        }
      }
    }
  }
}

async function seedJourney(
  application: INestApplicationContext, seedTrip: Awaited<ReturnType<typeof prepareTripSeeder>>, journey: Journey,
  context: DemoContext, version: number, owner: (id: string) => TravelEditor, chats: DemoConversation[],
) {
  const travel = application.get(TravelService);
  const database = application.get(TravelDatabase);
  const editor = owner(journey.ownerId);
  const key = (action: string) => commandKey(journey.id, version, action);
  try {
    const trip = await seedTrip(editor, {
      id: journey.id,
      title: journey.title,
      summary: journey.description,
      startDate: null,
      timezone: journey.timezone,
      difficulty: 'easy',
      transportMode: journey.transportMode,
      freeCapacity: journey.freeCapacity,
      admissionMode: journey.admissionMode,
      cover: journey.cover,
      routePhotos: journey.routePhotos,
      publicPois: journey.publicPois,
      days: [{ description: journey.description, stops: journey.stops }],
      status: 'published',
    });
    if (!trip) {
      throw new Error(`Не удалось опубликовать демопоездку ${journey.id}`);
    }
    const draft = await travel.readDraft(editor.userId, journey.id);
    if (draft.trip_revision_id === trip.revision) {
      await seedJourneyRelations(database, application.get(CatalogService), journey, context.travelerId, owner);
    }
    if (chats.length) {
      await seedJourneyChats(application.get(Conversations), chats, editor.userId, context.travelerId, key, context);
    }
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: journey.timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(context.startedAt);
    const startDate = localDate(date, journey.startsInDays);
    const scheduled = await travel.updateTrip(editor, journey.id, key('schedule'), updateTripInput({
      trip_revision_id: trip.revision,
      start_date: startDate,
      end_date: startDate,
    }));
    const datedDay = await travel.updateDay(editor, scheduled.days[0]!.day_id, key('day-date'), dayInput({
      trip_revision_id: scheduled.trip_revision_id,
      local_date: startDate,
    }, true));
    const revision = await publishDemoTrip(application.get(PublicationService), application.get(PublicationWorker), editor, journey.id,
      publishInput({ trip_revision_id: datedDay.trip_revision_id, routes: trip.routes, poi_ids: trip.poiIds }), key('dated-publication'));
    if (journey.lifecycle !== 'planned') {
      await recordLifecycle(database, editor, journey.id, key('lifecycle'), revision, journey.lifecycle);
    }
    return revision;
  }
  catch (error) {
    if (!(error instanceof BffProblem) || !['NOT_FOUND', 'IDEMPOTENCY_KEY_REUSED', 'TRIP_REVISION_CONFLICT', 'ROUTE_REVISION_CONFLICT'].includes(error.code)) {
      throw error;
    }
    const started = await database.transaction(async client => client.query(
      `SELECT FROM travel.trips t JOIN travel.draft_commands d ON d.trip_id = t.id
       WHERE t.id = $1 AND t.owner_user_id = $2 AND d.action = 'trip.create' AND d.idempotency_key = $3
       AND (t.archived_at IS NOT NULL OR $4 IN ('TRIP_REVISION_CONFLICT', 'ROUTE_REVISION_CONFLICT')
            OR ($4 = 'NOT_FOUND' AND t.visibility = 'private' AND EXISTS (
         SELECT FROM travel.route_operations o WHERE o.trip_id = t.id AND o.kind = 'publish' AND o.status = 'succeeded'
       )))`, [journey.id, editor.userId, key('create'), error.code],
    ));
    if (!started.rowCount) {
      throw error;
    }
  }
}

function demoPoiModerator(application: INestApplicationContext, moderatorId: string | undefined) {
  const database = application.get(IdentityDatabase);
  let granted = false;
  return {
    grant: async () => {
      if (moderatorId) {
        const inserted = await database.transaction(client => client.query(
          `INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, 'poi_moderator') ON CONFLICT DO NOTHING`,
          [moderatorId],
        ));
        granted = inserted.rowCount === 1;
      }
    },
    revoke: () => moderatorId && granted
      ? database.transaction(client => client.query(
          `DELETE FROM identity.user_roles WHERE user_id = $1 AND role_code = 'poi_moderator'`, [moderatorId],
        ))
      : undefined,
  };
}

async function tripSeedProgress(application: INestApplicationContext, trip: Pick<DemoTrip, 'id' | 'days'>, version: number, actorId: string) {
  const tripId = trip.id;
  const steps = ['create', 'public', ...trip.days.flatMap((_, index) => [index === 0 ? 'first-day' : `day/${index}`, `bind/${index}`])];
  const travel = application.get(TravelDatabase);
  const { rows: [saved] } = await travel.transaction(client => client.query<{
    archived: boolean; published: boolean; original_publication: boolean; fixture_revision: boolean; route_ids: string[];
  }>(
    `WITH RECURSIVE attempts AS (
       SELECT id, status FROM travel.route_operations WHERE (trip_id, initiator_user_id, kind, idempotency_key) = ($1, $2, 'publish', $3)
       UNION
       SELECT next.id, next.status FROM travel.route_operations next JOIN attempts prev ON next.idempotency_key = prev.id
       WHERE (next.trip_id, next.initiator_user_id, next.kind) = ($1, $2, 'publish') AND prev.status = 'failed'
     )
     SELECT trip.archived_at IS NOT NULL AS archived, EXISTS (SELECT FROM attempts WHERE status = 'succeeded') AS published,
       ARRAY(SELECT r.id FROM travel.routes r WHERE r.trip_id = trip.id AND r.archived_at IS NULL) AS route_ids,
       EXISTS (SELECT FROM travel.trip_versions saved JOIN attempts ON attempts.id = saved.operation_id
         WHERE (saved.trip_id, saved.publication_id) = (trip.id, trip.publication_id) AND attempts.status = 'succeeded') AS original_publication,
       EXISTS (SELECT FROM travel.draft_commands known WHERE (known.trip_id, known.actor_user_id) = (trip.id, $2)
         AND known.idempotency_key = ANY($5::uuid[]) AND known.response->>'trip_revision_id' = trip.trip_revision_id::text) AS fixture_revision
     FROM travel.draft_commands original JOIN travel.trips trip ON trip.id = original.trip_id
     WHERE (original.trip_id, original.actor_user_id, original.action, original.idempotency_key) = ($1, $2, 'trip.create', $4)`,
    [tripId, actorId, commandKey(tripId, version, 'publish'), commandKey(tripId, version, 'create'), steps.map(step => commandKey(tripId, version, step))],
  ));
  return saved;
}

async function duplicateTripProgress(application: INestApplicationContext, trip: DemoTrip, version: number, actorId: string, moderatorId: string) {
  const saved = await tripSeedProgress(application, trip, version, actorId);
  if (!saved) {
    return { skip: false, proven: false };
  }
  if (saved.archived || (saved.published ? !saved.original_publication : !saved.fixture_revision)) {
    return { skip: true, proven: true };
  }
  const geo = application.get(GeoDatabase);
  const { rows: [place] } = await geo.transaction(client => client.query<{ poi_id: string; unchanged: boolean; approved: boolean }>(
    `SELECT command.poi_id, command.result_revision_id = poi.head_revision_id AS unchanged, command.operation = 'moderate' AS approved
     FROM geo.poi_commands command JOIN geo.pois poi ON poi.id = command.poi_id
     WHERE (command.actor_id, command.operation, command.idempotency_key) IN (($1,'moderate',$2),($3,'create',$4))
     ORDER BY command.operation DESC LIMIT 1`,
    [moderatorId, commandKey(trip.id, version, 'review-poi/0'), actorId, commandKey(trip.id, version, 'public-poi/0')],
  ));
  if (saved.published) {
    return { skip: true, proven: true, poiId: place?.unchanged && place.approved ? place.poi_id : undefined };
  }
  return { skip: place !== undefined && !place.unchanged, proven: true };
}

async function seedGlobalPoiDuplicate(
  application: INestApplicationContext, version: TravelVersion, moderatorId: string, reporterId: string,
  places: ReadonlyMap<string, string>,
) {
  const { duplicateTripId, primaryTripId, state, reportReason } = version.globalPoiDuplicate!;
  const duplicatePoiId = places.get(duplicateTripId);
  const primaryPoiId = places.get(primaryTripId);
  if (!duplicatePoiId || !primaryPoiId) {
    return;
  }
  const database = application.get(GeoDatabase);
  const service = application.get(PoiDuplicatesService);
  const reportKey = commandKey(duplicateTripId, version.version, 'report-global-duplicate');
  const readCase = () => database.transaction(async (client) => {
    const { rows: [report] } = await client.query<{ case_id: string }>(
      'SELECT case_id FROM geo.poi_duplicate_reports WHERE (actor_user_id, idempotency_key) = ($1, $2)', [reporterId, reportKey],
    );
    return report?.case_id;
  });
  let caseId = await readCase();
  if (!caseId) {
    await service.report(reporterId, reportKey, duplicateReportInput({
      poi_ids: [duplicatePoiId, primaryPoiId],
      reason: reportReason ?? 'Две отметки одной смотровой площадки у Белого озера.',
    }));
    caseId = await readCase();
  }
  if (!caseId) {
    throw new Error('Geo не вернул дело по демонстрационной жалобе.');
  }
  if (state === 'pending') {
    return;
  }
  const reviewed = await service.caseDetail(moderatorId, caseId, { limit: 1, cursor: undefined });
  if (reviewed.state !== 'pending' || reviewed.pois.length !== 2) {
    return;
  }
  const keys = [duplicateTripId, primaryTripId].map(tripId => commandKey(tripId, version.version, 'review-poi/0'));
  const unchanged = await database.transaction(async (client) => {
    const { rows } = await client.query<{ poi_id: string; result_revision_id: string }>(
      `SELECT poi_id, result_revision_id FROM geo.poi_commands WHERE actor_id = $1 AND operation = 'moderate' AND idempotency_key = ANY($2::uuid[])`,
      [moderatorId, keys],
    );
    return reviewed.pois.every(poi => rows.some(row => row.poi_id === poi.poi_id && row.result_revision_id === poi.poi_revision_id));
  });
  if (!unchanged) {
    return;
  }
  await service.decide(moderatorId, caseId, commandKey(duplicateTripId, version.version, 'confirm-global-duplicate'), duplicateDecisionInput({
    action: 'confirm',
    case_revision_id: reviewed.case_revision_id,
    poi_revisions: reviewed.pois.map(({ poi_id, poi_revision_id }) => ({ poi_id, poi_revision_id })),
    primary_poi_id: primaryPoiId,
    reason: 'Основная карточка указывает на площадку с южной аллеи. Связи прежних публикаций сохранены.',
  }));
}

async function seedStandalonePoiPublications(
  application: INestApplicationContext, version: Pick<TravelVersion, 'version' | 'standalonePoiPublications'>, actorId: string, moderatorId: string,
  assetsDirectory?: string,
) {
  const service = application.get(PoiService);
  const publications = application.get(PoiPublicationsService);
  const database = application.get(GeoDatabase);
  const saves = application.get(PoiSaves);
  const travel = application.get(TravelService);
  const published = new Map<string, string>();
  const categories = new Map((await service.categories()).items.map(category => [category.code, category.category_id]));
  for (const place of version.standalonePoiPublications ?? []) {
    const key = (step: string) => commandKey(place.id, version.version, step);
    const savedBy = place.savedBy ?? [];
    const usedInTrips = place.usedInTrips ?? [];
    const seedActivity = async (poiId: string) => {
      try {
        if (savedBy.length) {
          await service.withPublicPoiAccess(poiId, () => saves.seedForDemo(key('bookmarks'), poiId, savedBy));
        }
        if (usedInTrips.length) {
          await service.get(null, poiId);
          await seedPoiDemoTrips(travel, service, place.name, poiId, usedInTrips, key);
        }
      }
      catch (error) {
        if (!(error instanceof BffProblem) || error.code !== 'NOT_FOUND') {
          throw error;
        }
      }
    };
    const categoryId = categories.get(place.category);
    if (!categoryId) {
      throw new Error('В демоданных не найдена категория места.');
    }
    const input = {
      category_id: categoryId,
      name: place.name,
      description: place.description,
      position: place.position,
      visibility: 'private' as const,
    };
    const { rows: [receipt] } = await database.transaction(client => client.query<{
      poi_id: string; untouched: boolean; workflow_revision_id: string | null; saved_revision: string | null; submitted_revision: string | null; decided_revision: string | null;
    }>(
      `SELECT p.id AS poi_id, p.head_revision_id = started.result_revision_id AS untouched,
         w.revision_id AS workflow_revision_id,
         saved.response->>'workflow_revision_id' AS saved_revision,
         submitted.response->>'workflow_revision_id' AS submitted_revision,
         decided.response->>'workflow_revision_id' AS decided_revision
       FROM geo.poi_commands started JOIN geo.pois p ON p.id = started.poi_id
       LEFT JOIN geo.poi_publications w ON w.poi_id = p.id
       LEFT JOIN geo.poi_publication_commands saved ON (saved.actor_id,saved.operation,saved.poi_id,saved.idempotency_key) = ($1,'save',p.id,$3)
       LEFT JOIN geo.poi_publication_commands submitted ON (submitted.actor_id,submitted.operation,submitted.poi_id,submitted.idempotency_key) = ($1,'submit',p.id,$4)
       LEFT JOIN geo.poi_publication_commands decided ON (decided.actor_id,decided.operation,decided.poi_id,decided.idempotency_key) = ($5,'decide',p.id,$6)
       WHERE (started.actor_id,started.operation,started.idempotency_key) = ($1,'create',$2)`,
      [actorId, key('create'), key('save'), key('submit'), moderatorId, key('decide')],
    ));
    if (receipt?.decided_revision && receipt.workflow_revision_id === receipt.decided_revision) {
      await seedActivity(receipt.poi_id);
      published.set(place.id, receipt.poi_id);
      continue;
    }
    if (receipt && (receipt.workflow_revision_id
      ? ![receipt.saved_revision, receipt.submitted_revision].includes(receipt.workflow_revision_id)
      : !receipt.untouched)) {
      continue;
    }
    let poiId = receipt?.poi_id;
    if (!poiId) {
      const createReview = await service.duplicateCheck(actorId, input);
      poiId = (await service.create(actorId, key('create'), {
        ...input,
        duplicate_confirmation: { review_token: createReview.review_token, reason: 'Проверены название и положение отдельного места.' },
      })).poi_id;
    }
    let revision = receipt?.workflow_revision_id;
    if (!revision) {
      const mediaIds: string[] = [];
      for (const [index, path] of (place.photos ?? []).entries()) {
        const image = await demoPhoto(assetsDirectory, path);
        const media = await unlessTripChanged(application.get(PoiPublicationMediaService).upload(actorId, poiId, key(`photo/${index}`), {
          content_type: image.contentType,
          data_base64: image.bytes.toString('base64'),
        }), ['NOT_FOUND']);
        if (!media) {
          break;
        }
        mediaIds.push(media.media_id);
      }
      if (mediaIds.length !== (place.photos?.length ?? 0)) {
        continue;
      }
      revision = (await publications.save(actorId, poiId, key('save'), {
        workflow_revision_id: null,
        category_id: categoryId,
        name: place.name,
        description: place.description,
        position: place.position,
        media_ids: mediaIds,
      })).workflow_revision_id;
    }
    if (revision && revision !== receipt?.submitted_revision) {
      const check = await publications.duplicateCheck(actorId, poiId);
      revision = (await publications.submit(actorId, poiId, key('submit'), {
        workflow_revision_id: revision,
        duplicate_confirmation: { review_token: check.review_token, reason: 'Отдельное место с подтверждённым положением.' },
      })).workflow_revision_id;
    }
    if (revision && place.state === 'approved') {
      await publications.decide(moderatorId, poiId, key('decide'), {
        workflow_revision_id: revision,
        decision: 'approved',
        reason: 'Название и положение места подтверждены.',
      });
      await seedActivity(poiId);
      published.set(place.id, poiId);
    }
  }
  return published;
}

async function seedPoiReportModeration(application: INestApplicationContext, version: PoiReportModerationVersion, context: DemoContext) {
  const { authorId, place, markerTrip, routeTrip, reportDetails } = version.poiReportModeration;
  const { id: moderatorId } = version.poiModerator;
  const published = await seedStandalonePoiPublications(application, {
    version: version.version,
    standalonePoiPublications: [place],
  }, authorId, moderatorId, context.assetsDirectory);
  const poiId = published.get(place.id);
  if (!poiId) {
    return;
  }
  const database = application.get(GeoDatabase);
  const pois = application.get(PoiService);
  const card = await unlessTripChanged(pois.get(null, poiId, true), ['NOT_FOUND']);
  const photo = card?.media[0];
  if (!card?.report_revision_id || card.media.length !== place.photos.length || !photo) {
    return;
  }
  const seedTrip = await prepareTripSeeder(application, version.version, context.assetsDirectory);
  for (const [trip, use] of [[markerTrip, 'marker'], [routeTrip, 'anchor']] as const) {
    const saved = await tripSeedProgress(application, trip, version.version, authorId);
    if (saved && (saved.archived || saved.published || !saved.fixture_revision)) {
      continue;
    }
    if (saved?.route_ids.length) {
      const { rowCount } = await database.transaction(client => client.query(
        `SELECT FROM geo.route_geometries g WHERE g.route_id = ANY($1::uuid[]) AND g.head_version IS NOT NULL
         AND NOT EXISTS (SELECT FROM geo.route_edit_operations o WHERE (o.route_id, o.result_version, o.actor_user_id, o.idempotency_key)
           = (g.route_id, g.head_version, $2, $3))`,
        [saved.route_ids, authorId, commandKey(trip.id, version.version, 'geometry/0')],
      ));
      if (rowCount) {
        continue;
      }
    }
    const operation = seedTrip({ userId: authorId, confirmSession: async () => {} }, trip, { id: poiId, use });
    await (saved ? unlessTripChanged(operation, ['NOT_FOUND', 'TRIP_REVISION_CONFLICT', 'ROUTE_REVISION_CONFLICT']) : operation);
  }
  const reportKey = commandKey(place.id, version.version, 'report-photo');
  const { rowCount: reported } = await database.transaction(client => client.query(
    `SELECT FROM geo.poi_report_commands WHERE (actor_id, operation, resource_id, idempotency_key) = ($1, 'report', $2, $3)`,
    [context.travelerId, poiId, reportKey],
  ));
  if (!reported) {
    await unlessTripChanged(application.get(PoiReportsService).report(context.travelerId, poiId, reportKey, createPoiReportInput({
      report_revision_id: card.report_revision_id,
      reason: 'privacy_disclosure',
      target: { kind: 'photo', media_id: photo.media_id },
      details: reportDetails,
    })), ['NOT_FOUND', 'POI_REVISION_CONFLICT']);
  }
}

async function seedPoiDemoTrips(
  travel: TravelService, pois: PoiService, title: string, poiId: string,
  trips: { ownerId: string; tripId: string }[], key: (step: string) => string,
) {
  const existing = await travel.readyTripIds(trips.map(trip => trip.tripId));
  for (const { ownerId, tripId } of trips) {
    if (!existing.has(tripId)) {
      await travel.createTrip({ userId: ownerId, confirmSession: async () => {} }, key(`trip/${tripId}`), { title }, tripId);
    }
    try {
      await pois.attach(ownerId, tripId, poiId, key(`attach/${tripId}`));
    }
    catch (error) {
      if (!(error instanceof BffProblem) || error.code !== 'NOT_FOUND') {
        throw error;
      }
    }
  }
}

async function findSeededPublicPoi(application: INestApplicationContext, authorId: string, placeId: string, publicationVersion: number) {
  const database = application.get(GeoDatabase);
  const { rows: [source] } = await database.transaction(client => client.query<{ poi_id: string; position_revision_id: string }>(
    `SELECT created.poi_id, r.position_revision_id FROM geo.poi_commands created
     JOIN geo.pois p ON p.id = created.poi_id
     JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
     JOIN geo.poi_publications publication ON publication.poi_id = created.poi_id
     JOIN geo.poi_publication_commands decided ON decided.poi_id = created.poi_id
       AND decided.operation = 'decide' AND decided.idempotency_key = $3
       AND decided.response->>'workflow_revision_id' = publication.revision_id::text
     WHERE (created.actor_id, created.operation, created.idempotency_key) = ($1, 'create', $2)`,
    [authorId, commandKey(placeId, publicationVersion, 'create'), commandKey(placeId, publicationVersion, 'decide')],
  ));
  return source;
}

async function seedPoiGuide(application: INestApplicationContext, version: PoiGuideVersion) {
  const { publicationVersion, authorId, placeId, contributors } = version.poiGuide;
  const source = await findSeededPublicPoi(application, authorId, placeId, publicationVersion);
  if (!source) {
    return;
  }
  const pois = application.get(PoiService);
  const place = await unlessTripChanged(pois.get(null, source.poi_id), ['NOT_FOUND']);
  if (place && !place.primary_poi_id) {
    await seedPoiDemoTrips(application.get(TravelService), pois, place.name, source.poi_id,
      contributors.map(({ id, tripId }) => ({ ownerId: id, tripId })),
      action => commandKey(placeId, version.version, action));
  }
}

async function seedPoiRatings(application: INestApplicationContext, version: PoiRatingVersion, travelerId: string) {
  const { publicationVersion, placeId, votes } = version.poiRatings;
  const source = await findSeededPublicPoi(application, travelerId, placeId, publicationVersion);
  if (!source) {
    return;
  }

  const ratings = application.get(PoiRatings);
  const identity = application.get(IdentityService);
  for (const { userId, score, tripId } of votes) {
    const context = { poiId: source.poi_id, ...(tripId ? { tripId } : {}) };
    const key = commandKey(placeId, version.version, `rating/${userId}`);
    try {
      const current = await ratings.read(context, userId);
      if (current.my_rating || current.position_revision_id !== source.position_revision_id) {
        continue;
      }
      await ratings.write(context, userId, {
        score,
        key,
        positionRevisionId: current.position_revision_id,
        expectedRatingRevisionId: null,
        ...(current.public_epoch ? { publicEpoch: current.public_epoch } : {}),
      }, async () => {
        await identity.getPublicProfile(userId);
      });
    }
    catch (error) {
      if (!(error instanceof BffProblem) || !['NOT_FOUND', 'POI_RATING_STATE_CHANGED', 'POI_RATING_CONTEXT_CHANGED'].includes(error.code)) {
        throw error;
      }
    }
  }
}

async function seedPoiCollections(application: INestApplicationContext, version: PoiCollectionVersion, travelerId: string) {
  const collections = application.get(PoiCollections);
  const identity = application.get(IdentityService);
  const database = application.get(GeoDatabase);
  const pois = application.get(PoiService);
  const actor = {
    userId: travelerId,
    confirmSession: async () => {
      await identity.getPublicProfile(travelerId);
    },
  };
  for (const draft of version.poiCollections) {
    const collection = await collections.create(actor, commandKey(draft.id, version.version, 'collection'), draft.name).catch((error: unknown) => {
      if (!(error instanceof BffProblem) || error.code !== 'NOT_FOUND') {
        throw error;
      }
    });
    if (!collection) {
      continue;
    }
    for (const { publicationVersion, placeId } of draft.places) {
      const { rows: [source] } = await database.transaction(client => client.query<{ poi_id: string }>(
        `SELECT poi_id FROM geo.poi_commands WHERE (actor_id, operation, idempotency_key) = ($1, 'create', $2)`,
        [travelerId, commandKey(placeId, publicationVersion, 'create')],
      ));
      if (!source) {
        continue;
      }
      try {
        const key = commandKey(draft.id, version.version, `collection-place/${publicationVersion}/${placeId}`);
        await pois.withPublicPoiAccess(source.poi_id, () => collections.seedPlaceForDemo(actor, key, collection.collection_id, source.poi_id));
      }
      catch (error) {
        if (!(error instanceof BffProblem) || error.code !== 'NOT_FOUND') {
          throw error;
        }
      }
    }
  }
}

export async function applyTravelDemoVersion(context: DemoContext, version: Exclude<DemoVersion, TravelersVersion>) {
  const application = await NestFactory.createApplicationContext(AppModule.configure(
    { databaseUrl: context.identityUrl },
    { databaseUrl: context.travelUrl, publicationWorker: false, tripLifecycleWorker: false },
    { databaseUrl: context.geoUrl, providers: { demManifestPath: '' }, reportRetentionWorker: false },
    context.socialUrl,
    { worker: false },
    context.messagingUrl,
    false,
    context.commerceUrl,
    { aiPreview: false },
  ), { logger: false, abortOnError: false });
  const moderatorId = 'poiModerator' in version ? version.poiModerator?.id : undefined;
  const moderator = demoPoiModerator(application, moderatorId);
  try {
    const identity = application.get(IdentityService);
    if ('departureChanges' in version) {
      await seedDepartureChanges(application, context, version);
      return;
    }
    if ('poiGuide' in version) {
      await seedPoiGuide(application, version);
      return;
    }
    if ('poiRatings' in version) {
      await seedPoiRatings(application, version, context.travelerId);
      return;
    }
    if ('poiCollections' in version) {
      await seedPoiCollections(application, version, context.travelerId);
      return;
    }
    if ('poiReportModeration' in version) {
      await moderator.grant();
      await seedPoiReportModeration(application, version, context);
      return;
    }
    if ('poiAuthorShowcase' in version) {
      const { authorId, places } = version.poiAuthorShowcase;
      await moderator.grant();
      await seedStandalonePoiPublications(application, {
        version: version.version,
        standalonePoiPublications: places,
      }, authorId, version.poiModerator.id, context.assetsDirectory);
      return;
    }
    if ('poiAuthorSubscription' in version) {
      const { authorId, previousPlace, newPlace } = version.poiAuthorSubscription;
      const author = application.get(PoiAuthorSubscriptions);
      const actor = {
        userId: context.travelerId,
        confirmSession: () => identity.getPublicProfile(context.travelerId),
      };
      await moderator.grant();
      await seedStandalonePoiPublications(application, { version: version.version, standalonePoiPublications: [previousPlace] }, authorId, version.poiModerator.id);
      await author.seedForDemo(actor, commandKey(newPlace.id, version.version, 'author-subscription'), authorId);
      await seedStandalonePoiPublications(application, { version: version.version, standalonePoiPublications: [newPlace] }, authorId, version.poiModerator.id);
      return;
    }
    if ('standalonePoiPublications' in version && moderatorId) {
      await moderator.grant();
      const ownerId = version.standalonePoiOwner === 'organizer' ? version.organizer.id : context.travelerId;
      await seedStandalonePoiPublications(application, version, ownerId, moderatorId);
      return;
    }
    if ('partnerVerification' in version) {
      const { organizationId, decisionId, verifierId, durationDays } = version.partnerVerification;
      const expiresAt = new Date(context.startedAt.getTime() + durationDays * 86_400_000).toISOString();
      await application.get(PartnerVerifications).seedInitial(organizationId, decisionId, expiresAt, verifierId);
      return;
    }
    if ('organizationDepartures' in version) {
      const { organizationSeed } = context;
      if (!organizationSeed) {
        throw new Error('В демоданных не найдена исходная организация.');
      }
      const { organization } = organizationSeed;
      const { organizationId, ...dates } = version.organizationDepartures;
      const travel = application.get(OrganizationTravel);
      const editor = { userId: organization.ownerId, confirmSession: async () => {} };
      const seedTemplate = await travel.createTemplate(editor, organizationId,
        commandKey(organizationId, organizationSeed.version, 'template'), createOrganizationTemplateInput(organization.template));
      const template = await travel.readTemplate(editor.userId, organizationId, seedTemplate.id);
      const departure = createOrganizationDepartureInput({ ...dates, template_revision_id: template.template_revision_id });
      await unlessTripChanged(
        travel.createDeparture(editor, organizationId, template.id, commandKey(organizationId, version.version, 'departure'), departure),
        ['IDEMPOTENCY_KEY_REUSED', 'TRIP_DEPARTURE_DATES_CONFLICT', 'INVALID_TRIP_DATES'],
      );
      return;
    }
    if ('organizations' in version) {
      const organizations = application.get(Organizations);
      const travel = application.get(OrganizationTravel);
      for (const item of version.organizations) {
        const editor = { userId: item.ownerId, confirmSession: async () => {} };
        const key = (action: string) => commandKey(item.id, version.version, action);
        const org = await organizations.create(editor, key('organization'), { name: item.name, owner_user_id: item.ownerId }, item.id);
        const membership = await organizations.listMembers(editor, org.id);
        if (!membership.items.some(member => member.user_id === item.editorId)) {
          await organizations.setMember(editor, org.id, item.editorId, true);
        }
        const template = await travel.createTemplate(editor, org.id, key('template'), createOrganizationTemplateInput(item.template));
        await travel.createDeparture(editor, org.id, template.id, key('departure'), createOrganizationDepartureInput({
          ...item.departure,
          template_revision_id: template.template_revision_id,
        }));
      }
      return;
    }
    if ('avatars' in version) {
      await identity.replaceInitialAvatars(version.initialAvatarId, version.avatars);
      return;
    }
    if ('friendRequests' in version) {
      const friendships = application.get(SocialFriendships);
      for (const { id, senderId, recipientId, status } of version.friendRequests) {
        const requestId = id.toLowerCase();
        try {
          await Promise.all([identity.getPublicProfile(senderId), identity.getPublicProfile(recipientId)]);
          await friendships.send(senderId, recipientId, requestId);
          if (status === 'accepted') {
            await friendships.respond(recipientId, requestId, 'accept');
          }
        }
        catch (error) {
          if (!(error instanceof BffProblem) || !['NOT_FOUND', 'FRIEND_REQUEST_ALREADY_HANDLED'].includes(error.code)) {
            throw error;
          }
        }
      }
      return;
    }
    const owner = (userId: string): TravelEditor => ({ userId, confirmSession: async () => {
      await identity.getPublicProfile(userId);
    } });
    const confirmReviewAccess = (userId: string, visible: () => Promise<boolean>) => async (authorId: string) => {
      if (!await visible() || !(await identity.publicOrganizers([authorId])).has(authorId)) {
        throw new BffProblem('NOT_FOUND');
      }
      await owner(userId).confirmSession();
    };
    if ('personalEquipment' in version) {
      await seedPersonalEquipment(application.get(EquipmentLibrary), owner(context.travelerId), version);
      return;
    }
    const travel = application.get(TravelService);
    const publications = application.get(PublicationService);
    if ('accountTrips' in version) {
      const catalog = application.get(CatalogService);
      const editor = owner(context.travelerId);
      const { archive, favorites, participation } = version.accountTrips;
      const key = (action: string) => commandKey(archive.id, version.version, action);
      const fields = createTripInput({ title: archive.title, description: archive.description });
      const draft = await travel.createTrip(editor, key('create'), fields, archive.id);
      await unlessTripChanged(publications.archive(editor, archive.id, key('archive'), {
        trip_revision_id: draft.trip_revision_id,
      }), ['NOT_FOUND', 'TRIP_REVISION_CONFLICT']);
      for (const tripId of favorites) {
        await unlessTripChanged(catalog.setFavorite(tripId, editor, true), ['NOT_FOUND']);
      }
      const current = await catalog.participation(editor.userId, participation.map(item => item.tripId));
      const participating = new Set([...current.trip_ids, ...current.joined_trip_ids]);
      for (const { tripId, mode } of participation) {
        if (!participating.has(tripId)) {
          await unlessTripChanged(catalog.apply(tripId, editor, mode), ['NOT_FOUND', 'TRIP_APPLICATION_UNAVAILABLE']);
        }
      }
      return;
    }
    if ('trips' in version && version.globalPoiDuplicate && version.globalPoiDuplicate.state !== 'pending' && moderatorId) {
      const key = commandKey(version.globalPoiDuplicate.duplicateTripId, version.version, 'confirm-global-duplicate');
      const previous = await application.get(GeoDatabase).transaction(client => client.query(
        'SELECT FROM geo.poi_duplicate_decisions WHERE (actor_user_id, idempotency_key) = ($1, $2)', [moderatorId, key],
      ));
      if (previous.rowCount) {
        return;
      }
    }
    await moderator.grant();
    const seedTrip = await prepareTripSeeder(application, version.version, context.assetsDirectory, moderatorId);
    if ('journeys' in version) {
      const revisions = new Map<string, string>();
      for (const journey of version.journeys) {
        const chats = 'chats' in version ? version.chats.conversations.filter(chat => chat.tripId === journey.id) : [];
        const revision = await seedJourney(application, seedTrip, journey, context, version.version, owner, chats);
        if (revision) {
          revisions.set(journey.id, revision);
        }
      }
      if ('friendInvitations' in version) {
        await seedFriendInvitations(application, version.friendInvitations, revisions, owner,
          (tripId, friendshipId) => commandKey(tripId, version.version, `friend-invitation/${friendshipId}`));
      }
      for (const { tripId, participantId, stars } of version.completions ?? []) {
        const fact = await unlessTripChanged(application.get(ProfileTrips).confirmCompletion(owner(participantId), tripId), ['NOT_FOUND']);
        if (fact && stars !== undefined) {
          await application.get(ProfileSocial).rateOrganizer(fact, stars);
        }
      }
      for (const { userId, bio } of version.bios ?? []) {
        await identity.setInitialPublicBio(userId, bio, context.startedAt);
      }
      if ('feed' in version) {
        await seedFeedDemo(application, version.feed, context.assetsDirectory,
          (ownerId, operation) => commandKey(ownerId, version.version, operation));
      }
      if ('reviews' in version) {
        const catalog = application.get(CatalogService);
        const reviews = application.get(TripReviews);
        for (const { tripId, authorId, stars, text } of version.reviews) {
          await unlessTripChanged(catalog.submitTripReview(tripId, owner(authorId),
            confirmWrite => reviews.save(tripId, authorId, { stars, text }, { initialOnly: true, confirmWrite })), ['NOT_FOUND']);
        }
      }
      if ('reviewReports' in version) {
        const catalog = application.get(CatalogService);
        const reviews = application.get(TripReviews);
        const reports = application.get(TripReviewReports);
        for (const { tripId, authorId, reporterId, reason } of version.reviewReports) {
          const review = (await reviews.list(tripId, authorId, null, 1)).own;
          if (!review) {
            continue;
          }
          await unlessTripChanged(catalog.withTripReviewContext(tripId, visible => reports.report(
            reporterId, tripId, review.id, reason, confirmReviewAccess(reporterId, visible),
          )), ['NOT_FOUND']);
        }
      }
      if ('reviewDiscussions' in version) {
        const catalog = application.get(CatalogService);
        const reviews = application.get(TripReviews);
        const discussions = application.get(TripReviewDiscussions);
        const reports = application.get(TripReviewReports);
        for (const { tripId, authorId, replies } of version.reviewDiscussions) {
          const review = (await reviews.list(tripId, authorId, null, 1)).own;
          if (!review) {
            continue;
          }
          for (const { userId, clientRequestId, text, report } of replies) {
            await unlessTripChanged(catalog.withTripReviewContext(tripId, async (visible, organizerId) => {
              const reply = await discussions.reply(tripId, review.id, { userId, organizerId },
                { text, clientRequestId }, confirmReviewAccess(userId, visible));
              if (report) {
                await reports.reportReply(report.reporterId, tripId, review.id, reply.id, report.reason,
                  confirmReviewAccess(report.reporterId, visible));
              }
            }), ['NOT_FOUND']);
          }
        }
      }
      return;
    }
    const places = new Map<string, string>();
    for (const trip of version.trips) {
      if (!['company', 'traveler'].includes(trip.owner)) {
        throw new Error(`Некорректный организатор демопоездки ${trip.id}`);
      }
      const userId = trip.owner === 'company' ? version.organizer.id : context.travelerId;
      const progress = moderatorId && (version.globalPoiDuplicate?.duplicateTripId === trip.id || version.globalPoiDuplicate?.primaryTripId === trip.id)
        ? () => duplicateTripProgress(application, trip, version.version, userId, moderatorId)
        : undefined;
      if (progress) {
        const saved = await progress();
        if (saved.skip) {
          if (saved.poiId) {
            places.set(trip.id, saved.poiId);
          }
          continue;
        }
      }
      try {
        const seeded = await seedTrip(owner(userId), trip);
        if (seeded?.poiIds[0]) {
          places.set(trip.id, seeded.poiIds[0]);
        }
      }
      catch (error) {
        if (!progress || !(error instanceof BffProblem)) {
          throw error;
        }
        const interrupted = error.code === 'IDEMPOTENCY_KEY_REUSED'
          ? (await progress()).skip
          : ['NOT_FOUND', 'TRIP_REVISION_CONFLICT', 'ROUTE_REVISION_CONFLICT', 'POI_REVISION_CONFLICT'].includes(error.code) && (await progress()).proven;
        if (!interrupted) {
          throw error;
        }
      }
    }
    if (version.globalPoiDuplicate && moderatorId) {
      await seedGlobalPoiDuplicate(application, version, moderatorId, context.travelerId, places);
    }
  }
  finally {
    try {
      await moderator.revoke();
    }
    finally {
      await application.close();
    }
  }
}
