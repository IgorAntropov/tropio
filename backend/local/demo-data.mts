import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  readdirSync,
  readFileSync,
} from 'node:fs';
import {
  mkdir,
  mkdtemp,
  rm,
} from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import {
  fileURLToPath,
  pathToFileURL,
} from 'node:url';
import pg from 'pg';
import demoAccount from '../../fixtures/demo-account.json' with { type: 'json' };
import type {
  ChatVersion,
  DemoVersion,
  FriendInvitationVersion,
} from './travel-demo.js';
import {
  allowLocalDemoData,
  ensureLocalDemoAccount,
} from './demo-account.mts';
import type { FeedDemo } from './feed-demo.js';

interface DemoDatabases {
  identityUrl: string;
  travelUrl: string;
  geoUrl: string;
  socialUrl: string;
  messagingUrl?: string;
  commerceUrl?: string;
}

interface AppliedVersion {
  version: number;
  filename: string;
  checksum: string;
  applied_at: Date | null;
}

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function matchesDemoFile(filename: string, data: DemoVersion) {
  if ('departureChanges' in data) {
    const item = data.departureChanges;
    return filename.endsWith('-departure-changes.json') && Object.keys(data).every(key => ['version', 'departureChanges'].includes(key))
      && item && canonicalDemoUuid(item.organizationId) && typeof item.organizationName === 'string' && item.organizationName.trim()
      && typeof item.template?.title === 'string' && item.template.days?.length === 2
      && Array.isArray(item.startDates) && item.startDates.length === 6 && new Set(item.startDates).size === item.startDates.length
      && item.startDates.every(value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value));
  }
  if ('poiGuide' in data) {
    return filename.endsWith('-poi-guide.json')
      && Object.keys(data).every(key => ['version', 'poiGuide'].includes(key))
      && Boolean(data.poiGuide);
  }
  if ('poiAuthorShowcase' in data) {
    return filename.endsWith('-poi-author-showcase.json')
      && Object.keys(data).every(key => ['version', 'poiModerator', 'poiAuthorShowcase'].includes(key))
      && Boolean(data.poiModerator && data.poiAuthorShowcase);
  }
  if ('poiReportModeration' in data) {
    return filename.endsWith('-poi-report-moderation.json')
      && Object.keys(data).every(key => ['version', 'poiModerator', 'poiReportModeration'].includes(key))
      && Boolean(data.poiModerator && data.poiReportModeration);
  }
  if ('poiAuthorSubscription' in data) {
    return filename.endsWith('-poi-author-subscription.json')
      && Object.keys(data).every(key => ['version', 'poiModerator', 'poiAuthorSubscription'].includes(key))
      && Boolean(data.poiModerator && data.poiAuthorSubscription);
  }
  if ('poiCollections' in data) {
    return filename.endsWith('-poi-collections.json')
      && Object.keys(data).every(key => ['version', 'poiCollections'].includes(key))
      && Array.isArray(data.poiCollections) && data.poiCollections.length > 0;
  }
  if ('poiRatings' in data) {
    const item = data.poiRatings;
    return filename.endsWith('-poi-ratings.json')
      && Object.keys(data).every(key => ['version', 'poiRatings'].includes(key))
      && item && canonicalDemoUuid(item.placeId) && Number.isInteger(item.publicationVersion)
      && Object.keys(item).every(key => ['placeId', 'publicationVersion', 'votes'].includes(key))
      && Array.isArray(item.votes) && item.votes.length > 0;
  }
  if ('partnerVerification' in data) {
    const item = data.partnerVerification;
    return filename.endsWith('-partner-verification.json')
      && Object.keys(data).every(key => ['version', 'partnerVerification'].includes(key))
      && item && canonicalDemoUuid(item.organizationId) && canonicalDemoUuid(item.decisionId) && canonicalDemoUuid(item.verifierId)
      && Number.isInteger(item.durationDays) && item.durationDays > 0 && item.durationDays <= 366;
  }
  if ('organizationDepartures' in data) {
    const item = data.organizationDepartures;
    return filename.endsWith('-departure-series.json')
      && Object.keys(data).every(key => ['version', 'organizationDepartures'].includes(key))
      && item && canonicalDemoUuid(item.organizationId);
  }
  if ('organizations' in data) {
    return filename.endsWith('-organizations.json') && Array.isArray(data.organizations) && data.organizations.length > 0
      && Object.keys(data).every(key => ['version', 'organizations'].includes(key))
      && data.organizations.every(org => org && canonicalDemoUuid(org.id) && canonicalDemoUuid(org.ownerId)
        && canonicalDemoUuid(org.editorId) && org.ownerId !== org.editorId
        && typeof org.name === 'string' && org.name.trim() && typeof org.template?.title === 'string'
        && Array.isArray(org.template.days) && org.departure && typeof org.departure === 'object');
  }
  if ('chats' in data) {
    return /-chat(?:-search|-interactions|-recording|-attachment|-receipt)?-scenarios\.json$/.test(filename) && Array.isArray(data.journeys)
      && Object.keys(data).every(key => ['version', 'journeys', 'chats'].includes(key));
  }
  if ('friendInvitations' in data) {
    return filename.endsWith('-friend-invitations.json') && Array.isArray(data.journeys)
      && Object.keys(data).every(key => ['version', 'journeys', 'friendInvitations'].includes(key));
  }
  if ('feed' in data) {
    return filename.endsWith('-feed.json') && Array.isArray(data.journeys)
      && Array.isArray(data.feed?.posts) && Array.isArray(data.feed?.stories);
  }
  if ('reviews' in data) {
    return filename.endsWith('-trip-reviews.json') && Array.isArray(data.journeys) && Array.isArray(data.reviews)
      && Object.keys(data).every(key => ['version', 'journeys', 'reviews'].includes(key));
  }
  if ('reviewReports' in data) {
    return filename.endsWith('-trip-review-reports.json') && Array.isArray(data.journeys) && Array.isArray(data.reviewReports)
      && data.reviewReports.every(report => uuidPattern.test(report.tripId) && uuidPattern.test(report.authorId)
        && uuidPattern.test(report.reporterId) && report.authorId !== report.reporterId && typeof report.reason === 'string'
        && report.reason.trim().length > 0 && report.reason.length <= 500)
      && Object.keys(data).every(key => ['version', 'journeys', 'reviewReports'].includes(key));
  }
  if ('reviewDiscussions' in data) {
    return filename.endsWith('-trip-review-discussions.json') && Array.isArray(data.journeys) && Array.isArray(data.reviewDiscussions)
      && Object.keys(data).every(key => ['version', 'journeys', 'reviewDiscussions'].includes(key))
      && data.reviewDiscussions.every(discussion => uuidPattern.test(discussion.tripId) && uuidPattern.test(discussion.authorId)
        && Array.isArray(discussion.replies) && discussion.replies.every(reply => uuidPattern.test(reply.userId)
          && uuidPattern.test(reply.clientRequestId) && typeof reply.text === 'string' && reply.text.trim().length > 0
          && reply.text.length <= 500 && (!reply.report || (uuidPattern.test(reply.report.reporterId)
            && typeof reply.report.reason === 'string' && reply.report.reason.trim().length > 0 && reply.report.reason.length <= 500))));
  }
  if ('friendRequests' in data) {
    return filename.endsWith('-personal-friends.json') && Array.isArray(data.friendRequests);
  }
  if ('avatars' in data) {
    return filename.endsWith('-personal-avatars.json') && data.initialAvatarId && Array.isArray(data.avatars);
  }
  if ('travelers' in data) {
    return filename.endsWith('-personal-travelers.json') && Array.isArray(data.travelers)
      && data.travelers.every(user => user.id && user.email?.endsWith('.test') && user.displayName?.trim());
  }
  if ('journeys' in data) {
    if ('completions' in data) {
      return filename.endsWith('-personal-profile.json') && Array.isArray(data.journeys) && Array.isArray(data.completions);
    }
    return filename.endsWith('-personal-journeys.json') && Array.isArray(data.journeys) && !('bios' in data);
  }
  if ('personalEquipment' in data) {
    return filename.endsWith('-personal-equipment.json') && Array.isArray(data.personalEquipment);
  }
  if ('accountTrips' in data) {
    const collections = data.accountTrips;
    return filename.endsWith('-personal-trips.json') && collections?.archive?.id && collections.archive.title?.trim()
      && Array.isArray(collections.favorites) && Array.isArray(collections.participation);
  }
  return !filename.includes('-personal-') && data.organizer?.id && data.organizer.email?.endsWith('.test')
    && data.organizer.displayName?.trim() && Array.isArray(data.trips);
}

function canonicalDemoUuid(value: unknown): value is string {
  return typeof value === 'string' && uuidPattern.test(value) && value === value.toLowerCase();
}

function registerChatDemo(data: ChatVersion, filename: string, users: Set<string>) {
  const invalid = () => new Error(`Некорректные демонстрационные беседы: ${filename}`);
  const { travelers, conversations } = data.chats ?? {};
  if (!Array.isArray(travelers) || !Array.isArray(conversations)) {
    throw invalid();
  }
  const newUsers = new Set<string>();
  const emails = new Set<string>();
  for (const traveler of travelers) {
    if (!traveler || !canonicalDemoUuid(traveler.id) || users.has(traveler.id) || newUsers.has(traveler.id) || 'password' in traveler
      || typeof traveler.email !== 'string' || !traveler.email.includes('@') || !traveler.email.endsWith('.test')
      || emails.has(traveler.email.toLowerCase()) || typeof traveler.displayName !== 'string' || !traveler.displayName.trim()) {
      throw invalid();
    }
    newUsers.add(traveler.id);
    emails.add(traveler.email.toLowerCase());
  }
  const journeys = new Map(data.journeys.map(journey => [journey?.id, journey]));
  const groups = new Set<string>();
  const peers = new Set<string>();
  const receiptScenario = filename.endsWith('-chat-receipt-scenarios.json');
  for (const conversation of conversations) {
    if (!conversation || !canonicalDemoUuid(conversation.tripId) || !Array.isArray(conversation.messages)
      || !conversation.messages.length) {
      throw invalid();
    }
    const journey = journeys.get(conversation.tripId);
    if (!journey || !journey.confirmed?.includes(demoAccount.id) || !['planned', 'completed'].includes(journey.lifecycle)) {
      throw invalid();
    }
    const { peerId } = conversation;
    if (peerId !== undefined) {
      if (journey.lifecycle !== 'completed' || journey.ownerId !== peerId || !newUsers.has(peerId)
        || peers.has(peerId) || data.journeys.some(other => other && other !== journey
          && ['planned', 'in_progress'].includes(other.lifecycle)
          && [other.ownerId, ...other.confirmed ?? []].includes(peerId)
          && [other.ownerId, ...other.confirmed ?? []].includes(demoAccount.id))) {
        throw invalid();
      }
      peers.add(peerId);
    }
    else {
      if (groups.has(conversation.tripId)) {
        throw invalid();
      }
      groups.add(conversation.tripId);
    }
    const authors = peerId ? [demoAccount.id, peerId] : [journey.ownerId, ...journey.confirmed];
    for (const [index, message] of conversation.messages.entries()) {
      const location = message?.location;
      const attachments = message?.attachments;
      const attachmentScenario = filename.endsWith('-chat-attachment-scenarios.json');
      if (!message || !authors.includes(message.authorId)
        || (message.media !== undefined && (!filename.endsWith('-chat-recording-scenarios.json')
          || !['voice', 'video'].includes(message.media)))
        || (attachments !== undefined && (!attachmentScenario || !Array.isArray(attachments) || !attachments.length
          || attachments.length + Number(!!location) > 5
          || attachments.some(item => !['grovePhoto', 'grovePdf', 'groveVideo'].includes(item))))
        || (location !== undefined && (!attachmentScenario || !location
          || !Number.isFinite(location.latitude) || Math.abs(location.latitude) > 90
          || !Number.isFinite(location.longitude) || Math.abs(location.longitude) > 180))
        || (message.text === undefined
          ? !message.media && !attachments && !location
          : typeof message.text !== 'string'
            || !message.text.trim() || Array.from(message.text).length > 2000)
          || (message.replyTo !== undefined && (!Number.isInteger(message.replyTo) || message.replyTo < 0 || message.replyTo >= index))) {
        throw invalid();
      }
      if (message.reactions !== undefined && (!Array.isArray(message.reactions)
        || message.reactions.some(reaction => !reaction || !authors.includes(reaction.userId) || typeof reaction.emoji !== 'string')
        || new Set(message.reactions.map(reaction => reaction.userId)).size !== message.reactions.length)) {
        throw invalid();
      }
      const { receipts } = message;
      if (receipts !== undefined && (!receiptScenario || !Array.isArray(receipts) || !receipts.length
        || receipts.some(receipt => !receipt || !authors.includes(receipt.userId) || receipt.userId === message.authorId
          || !['delivered', 'read'].includes(receipt.status))
        || new Set(receipts.map(receipt => receipt.userId)).size !== receipts.length)) {
        throw invalid();
      }
    }
  }
  for (const id of newUsers) {
    users.add(id);
  }
}

function registerFriendInvitationDemo(
  data: FriendInvitationVersion, filename: string, users: Set<string>, requestIds: Set<string>, periodIds: Set<string>, friendPairs: Set<string>,
) {
  const invalid = () => new Error(`Некорректные демонстрационные адресные приглашения: ${filename}`);
  const { travelers, senderId, recipientId, periods } = data.friendInvitations ?? {};
  if (!Array.isArray(travelers) || travelers.length !== 2 || !canonicalDemoUuid(senderId) || recipientId !== demoAccount.id
    || !Array.isArray(periods) || periods.length !== 2) {
    throw invalid();
  }
  const newIds = new Set<string>();
  const emails = new Set<string>();
  for (const user of travelers) {
    if (!user || !canonicalDemoUuid(user.id) || users.has(user.id) || newIds.has(user.id) || 'password' in user
      || typeof user.email !== 'string' || !user.email.includes('@') || !user.email.endsWith('.test')
      || emails.has(user.email.toLowerCase()) || typeof user.displayName !== 'string' || !user.displayName.trim()) {
      throw invalid();
    }
    newIds.add(user.id);
    emails.add(user.email.toLowerCase());
  }
  const pair = [senderId, recipientId].sort().join('/');
  if (!newIds.has(senderId) || friendPairs.has(pair)
    || !data.journeys.every(journey => journey && canonicalDemoUuid(journey.id))
    || !data.journeys.some(journey => journey.ownerId === recipientId && journey.admissionMode === 'request' && journey.lifecycle === 'planned')) {
    throw invalid();
  }
  const journeys = new Map(data.journeys.map(journey => [journey.id, journey]));
  for (const [index, period] of periods.entries()) {
    if (!period || !canonicalDemoUuid(period.requestId) || !canonicalDemoUuid(period.friendshipId)
      || requestIds.has(period.requestId) || periodIds.has(period.friendshipId)
      || !Array.isArray(period.tripIds) || period.tripIds.length !== index + 1
      || new Set(period.tripIds).size !== period.tripIds.length) {
      throw invalid();
    }
    for (const tripId of period.tripIds) {
      const journey = journeys.get(tripId);
      if (!journey || journey.ownerId !== senderId || journey.admissionMode !== 'open' || journey.lifecycle !== 'planned'
        || !Number.isInteger(journey.freeCapacity) || journey.freeCapacity < 1 || journey.confirmed?.includes(recipientId)) {
        throw invalid();
      }
    }
    requestIds.add(period.requestId);
    periodIds.add(period.friendshipId);
  }
  const openTripId = periods[0]!.tripIds[0]!;
  const full = journeys.get(periods[1]!.tripIds.find(id => id !== openTripId) ?? '');
  const open = journeys.get(openTripId)!;
  if (!periods[1]!.tripIds.includes(openTripId) || (open.confirmed?.length ?? 0) >= open.freeCapacity
    || !full || full.confirmed?.length !== full.freeCapacity
    || !full.confirmed.every(id => id !== senderId && newIds.has(id))) {
    throw invalid();
  }
  for (const id of newIds) {
    users.add(id);
  }
  friendPairs.add(pair);
}

function readDemoVersions(directory: string) {
  const files = readdirSync(directory).filter(file => file.endsWith('.json')).sort();
  if (!files.length) {
    throw new Error('Нет версий локальных демонстрационных данных.');
  }
  const ids = new Set<string>();
  const organizationIds = new Set<string>();
  const slugs = new Set<string>();
  const users = new Set([demoAccount.id]);
  const publishedPlaces = new Map<number, Map<string, Map<string, string>>>();
  const standaloneAuthors = new Map<number, string>();
  const savedDemoPlaces = new Map<number, Set<string>>();
  const requestIds = new Set<string>();
  const periodIds = new Set<string>();
  const friendPairs = new Set<string>();
  const completed = new Map<string, { ownerId: string; confirmed?: string[] }>();
  return files.map((filename, index) => {
    const bytes = readFileSync(join(directory, filename));
    const data = JSON.parse(bytes.toString('utf8')) as DemoVersion;
    const version = index + 1;
    if (!/^\d{4}-[a-z][a-z0-9-]*\.json$/.test(filename) || Number(filename.slice(0, 4)) !== version || data.version !== version
      || !matchesDemoFile(filename, data)) {
      throw new Error(`Некорректная версия демонстрационных данных: ${filename}`);
    }
    if ('avatars' in data) {
      if (new Set(data.avatars.map(item => item.userId)).size !== data.avatars.length
        || data.avatars.some(item => !users.has(item.userId) || !item.avatarId)) {
        throw new Error(`Некорректные аватары демонстрационных пользователей: ${filename}`);
      }
    }
    if ('organizer' in data) {
      if ('standalonePoiOwner' in data && (data.standalonePoiOwner !== 'organizer' || !('standalonePoiPublications' in data)
        || !canonicalDemoUuid(data.organizer.id) || users.has(data.organizer.id))) {
        throw new Error(`Некорректный автор демонстрационных POI: ${filename}`);
      }
      users.add(data.organizer.id);
    }
    const moderator = 'poiModerator' in data ? data.poiModerator : undefined;
    if (moderator) {
      if (!uuidPattern.test(moderator.id) || users.has(moderator.id) || !moderator.email?.endsWith('.test')
        || !moderator.displayName?.trim()) {
        throw new Error(`Некорректный модератор демонстрационных POI: ${filename}`);
      }
      users.add(moderator.id);
    }
    if ('globalPoiDuplicate' in data && data.globalPoiDuplicate) {
      const { duplicateTripId, primaryTripId, state, reportReason } = data.globalPoiDuplicate;
      if (!filename.endsWith('-global-poi-duplicates.json') || !moderator || duplicateTripId === primaryTripId
        || (state !== undefined && !['pending', 'confirmed'].includes(state))
        || (state === 'pending' && reportReason === undefined)
        || (reportReason !== undefined && (typeof reportReason !== 'string' || !reportReason.trim()
          || [...reportReason.trim()].length > 1000 || reportReason.includes('\0') || /[\uD800-\uDFFF]/u.test(reportReason)))
        || ![duplicateTripId, primaryTripId].every(tripId => data.trips.some(trip =>
          trip.id === tripId && trip.status === 'published' && trip.publicPois?.length === 1))) {
        throw new Error(`Некорректная демонстрационная пара дублей POI: ${filename}`);
      }
    }
    if ('standalonePoiPublications' in data && (!filename.endsWith('-standalone-poi-publications.json')
      || !moderator || !Array.isArray(data.standalonePoiPublications) || !data.standalonePoiPublications.length
      || new Set(data.standalonePoiPublications.map(place => place.id)).size !== data.standalonePoiPublications.length
      || !data.standalonePoiPublications.every(place => canonicalDemoUuid(place.id)
        && typeof place.name === 'string' && place.name.trim() && typeof place.description === 'string'
        && typeof place.category === 'string' && place.category.trim()
        && (place.state === 'pending' || place.state === 'approved')
        && (place.savedBy === undefined || (place.state === 'approved' && Array.isArray(place.savedBy)
          && new Set(place.savedBy).size === place.savedBy.length && place.savedBy.every(id => users.has(id))))
        && Number.isFinite(place.position?.lon) && Number.isFinite(place.position?.lat)))) {
      throw new Error(`Некорректные демонстрационные публикации POI: ${filename}`);
    }
    if ('standalonePoiPublications' in data) {
      const approved = new Map<string, Map<string, string>>();
      for (const place of data.standalonePoiPublications ?? []) {
        if (place.usedInTrips === undefined) {
          if (place.state === 'approved') {
            approved.set(place.id, new Map());
          }
          continue;
        }
        if (place.state !== 'approved' || !Array.isArray(place.usedInTrips)
          || !place.usedInTrips.length || place.usedInTrips.some(item => !item || !canonicalDemoUuid(item.tripId) || !users.has(item.ownerId))
          || new Set(place.usedInTrips.map(item => item.tripId)).size !== place.usedInTrips.length
          || place.usedInTrips.some(item => ids.has(item.tripId))) {
          throw new Error(`Некорректные демонстрационные связи POI с путешествиями: ${filename}`);
        }
        for (const { tripId } of place.usedInTrips) {
          ids.add(tripId);
        }
        approved.set(place.id, new Map(place.usedInTrips.map(({ tripId, ownerId }) => [tripId, ownerId])));
      }
      publishedPlaces.set(version, approved);
      if (data.standalonePoiOwner === 'organizer') {
        standaloneAuthors.set(version, data.organizer.id);
      }
      savedDemoPlaces.set(version, new Set(data.standalonePoiPublications
        ?.filter(place => place.savedBy?.includes(demoAccount.id)).map(place => place.id)));
    }
    if ('poiGuide' in data) {
      const { publicationVersion, authorId, placeId, contributors } = data.poiGuide;
      const emails = new Set<string>();
      if (standaloneAuthors.get(publicationVersion) !== authorId || !canonicalDemoUuid(authorId)
        || !publishedPlaces.get(publicationVersion)?.has(placeId) || !Array.isArray(contributors) || !contributors.length) {
        throw new Error(`Некорректный источник демонстрационного «Народного гида»: ${filename}`);
      }
      for (const contributor of contributors) {
        if (!contributor || !Object.keys(contributor).every(key => ['id', 'email', 'displayName', 'tripId'].includes(key))
          || !canonicalDemoUuid(contributor.id) || users.has(contributor.id)
          || !canonicalDemoUuid(contributor.tripId) || ids.has(contributor.tripId)
          || typeof contributor.email !== 'string' || !/^[a-z0-9._-]+@tropio\.test$/.test(contributor.email)
          || emails.has(contributor.email) || typeof contributor.displayName !== 'string' || !contributor.displayName.trim()) {
          throw new Error(`Некорректный участник демонстрационного «Народного гида»: ${filename}`);
        }
        users.add(contributor.id);
        ids.add(contributor.tripId);
        emails.add(contributor.email);
      }
    }
    if ('poiAuthorSubscription' in data) {
      const { authorId, previousPlace, newPlace } = data.poiAuthorSubscription;
      if (!moderator || !canonicalDemoUuid(authorId) || !users.has(authorId)
        || authorId === demoAccount.id || authorId === moderator.id
        || ![previousPlace, newPlace].every(place => place && canonicalDemoUuid(place.id)
          && Object.keys(place).every(key => ['id', 'name', 'description', 'category', 'position', 'state'].includes(key))
          && !ids.has(place.id) && place.state === 'approved' && typeof place.name === 'string' && place.name.trim()
          && typeof place.description === 'string' && typeof place.category === 'string' && place.category.trim()
          && Number.isFinite(place.position?.lon) && Number.isFinite(place.position?.lat))
        || previousPlace.id === newPlace.id) {
        throw new Error(`Некорректная демонстрационная подписка на автора мест: ${filename}`);
      }
      ids.add(previousPlace.id);
      ids.add(newPlace.id);
    }
    if ('poiAuthorShowcase' in data) {
      const { authorId, places } = data.poiAuthorShowcase;
      if (!moderator || !canonicalDemoUuid(authorId) || !users.has(authorId)
        || authorId === demoAccount.id || authorId === moderator.id
        || !Array.isArray(places) || places.length !== 2
        || !places.every(place => place && canonicalDemoUuid(place.id)
          && Object.keys(place).every(key => ['id', 'name', 'description', 'category', 'position', 'state', 'photos'].includes(key))
          && !ids.has(place.id) && place.state === 'approved' && typeof place.name === 'string' && place.name.trim()
          && typeof place.description === 'string' && typeof place.category === 'string' && place.category.trim()
          && Number.isFinite(place.position?.lon) && Number.isFinite(place.position?.lat))
        || places[0].id === places[1].id
        || !Array.isArray(places[0].photos) || places[0].photos.length !== 1
        || typeof places[0].photos[0] !== 'string' || !/^places\/[a-z-]+\.webp$/.test(places[0].photos[0])
        || places[1].photos !== undefined) {
        throw new Error(`Некорректная демонстрационная витрина автора POI: ${filename}`);
      }
      for (const { id } of places) {
        ids.add(id);
      }
    }
    if ('poiReportModeration' in data) {
      const { authorId, place, markerTrip, routeTrip, reportDetails } = data.poiReportModeration;
      if (!moderator || !canonicalDemoUuid(authorId) || !users.has(authorId)
        || authorId === demoAccount.id || authorId === moderator.id
        || !place || !canonicalDemoUuid(place.id) || ids.has(place.id) || place.state !== 'approved'
        || typeof place.name !== 'string' || !place.name.trim() || typeof place.description !== 'string'
        || typeof place.category !== 'string' || !place.category.trim()
        || !Number.isFinite(place.position?.lon) || !Number.isFinite(place.position?.lat)
        || !Array.isArray(place.photos) || place.photos.length !== 2 || new Set(place.photos).size !== 2
        || !place.photos.every(photo => typeof photo === 'string' && /^places\/[a-z-]+\.webp$/.test(photo))
        || typeof reportDetails !== 'string' || !reportDetails.trim() || [...reportDetails].length > 1000
        || ![markerTrip, routeTrip].every(trip => trip && canonicalDemoUuid(trip.id) && trip.status === 'published'
          && typeof trip.slug === 'string' && trip.slug.trim() && !trip.pois && !trip.publicPois && !trip.routePhotos
          && Array.isArray(trip.days) && trip.days.length === 1 && Array.isArray(trip.days[0]?.stops)
          && trip.days[0].stops.length >= 2 && trip.days[0].stops.every(stop => stop && stop.poi === undefined
            && Number.isFinite(stop.lon) && Number.isFinite(stop.lat)))
          || routeTrip.days[0]?.stops[0]?.lon !== place.position.lon || routeTrip.days[0]?.stops[0]?.lat !== place.position.lat) {
        throw new Error(`Некорректная демонстрационная жалоба на POI: ${filename}`);
      }
      ids.add(place.id);
    }
    if ('poiCollections' in data) {
      const collections = data.poiCollections;
      const valid = collections.every(collection => collection
        && Object.keys(collection).every(key => ['id', 'name', 'places'].includes(key))
        && canonicalDemoUuid(collection.id)
        && typeof collection.name === 'string' && collection.name.trim() === collection.name
        && [...collection.name].length >= 1 && [...collection.name].length <= 80
        && !/[\0\uD800-\uDFFF]/u.test(collection.name)
        && Array.isArray(collection.places) && collection.places.length > 0
        && collection.places.every(place => place && Object.keys(place).every(key => ['publicationVersion', 'placeId'].includes(key))
          && savedDemoPlaces.get(place.publicationVersion)?.has(place.placeId))
        && new Set(collection.places.map(place => place.placeId)).size === collection.places.length);
      if (!valid || new Set(collections.map(collection => collection.id)).size !== collections.length) {
        throw new Error(`Некорректные демонстрационные коллекции POI: ${filename}`);
      }
    }
    if ('poiRatings' in data) {
      const { publicationVersion, placeId, votes } = data.poiRatings;
      const trips = publishedPlaces.get(publicationVersion)?.get(placeId);
      const validVotes = trips && votes.every(vote => vote && Object.keys(vote).every(key => ['userId', 'score', 'tripId'].includes(key))
        && users.has(vote.userId) && vote.userId !== demoAccount.id
        && Number.isInteger(vote.score) && vote.score >= 1 && vote.score <= 5
        && (vote.tripId === undefined || trips.get(vote.tripId) === vote.userId));
      if (!validVotes || new Set(votes.map(vote => vote.userId)).size !== votes.length) {
        throw new Error(`Некорректные демонстрационные оценки POI: ${filename}`);
      }
    }
    if ('organizations' in data) {
      for (const org of data.organizations) {
        if (organizationIds.has(org.id) || !users.has(org.ownerId) || !users.has(org.editorId)) {
          throw new Error(`Некорректная демонстрационная организация: ${filename}`);
        }
        organizationIds.add(org.id);
      }
    }
    if ('departureChanges' in data) {
      const { organizationId, owner, editor, applicant } = data.departureChanges;
      if (organizationIds.has(organizationId)) {
        throw new Error(`Повтор UUID демонстрационной организации: ${filename}`);
      }
      organizationIds.add(organizationId);
      for (const profile of [owner, editor, applicant]) {
        if (!profile || !canonicalDemoUuid(profile.id) || users.has(profile.id) || 'password' in profile
          || typeof profile.email !== 'string' || !profile.email.endsWith('.test')
          || typeof profile.displayName !== 'string' || !profile.displayName.trim()) {
          throw new Error(`Некорректный участник демонстрационного выезда: ${filename}`);
        }
        users.add(profile.id);
      }
    }
    if ('organizationDepartures' in data && !organizationIds.has(data.organizationDepartures.organizationId)) {
      throw new Error(`Не найдена организация для демонстрационного выезда: ${filename}`);
    }
    if ('travelers' in data) {
      for (const user of data.travelers) {
        if (users.has(user.id)) {
          throw new Error(`Повтор UUID демонстрационного путешественника: ${user.id}`);
        }
        users.add(user.id);
      }
    }
    if ('friendRequests' in data) {
      for (const request of data.friendRequests) {
        if (!request || typeof request.id !== 'string' || !uuidPattern.test(request.id)
          || !users.has(request.senderId) || !users.has(request.recipientId) || request.senderId === request.recipientId
          || !['pending', 'accepted'].includes(request.status)) {
          throw new Error(`Некорректные запросы в друзья: ${filename}`);
        }
        const id = request.id.toLowerCase();
        const pair = [request.senderId, request.recipientId].sort().join('/');
        if (requestIds.has(id) || friendPairs.has(pair)) {
          throw new Error(`Некорректные запросы в друзья: ${filename}`);
        }
        requestIds.add(id);
        friendPairs.add(pair);
      }
    }
    if ('friendInvitations' in data) {
      registerFriendInvitationDemo(data, filename, users, requestIds, periodIds, friendPairs);
    }
    if ('chats' in data) {
      registerChatDemo(data, filename, users);
    }
    if ('journeys' in data) {
      if ('bios' in data && (!filename.endsWith('-personal-profile.json') || !Array.isArray(data.bios)
        || new Set(data.bios.map(item => item?.userId)).size !== data.bios.length
        || data.bios.some(item => !item || !users.has(item.userId) || typeof item.bio !== 'string'
          || !item.bio.trim() || Array.from(item.bio).length > 1000))) {
        throw new Error(`Некорректные описания демонстрационных профилей: ${filename}`);
      }
      for (const journey of data.journeys) {
        const id = journey.id.toLowerCase();
        const members = [...journey.confirmed ?? [], ...journey.pending ?? []];
        if (ids.has(id) || !users.has(journey.ownerId) || !members.every(userId => users.has(userId))
          || members.includes(journey.ownerId) || new Set(members).size !== members.length
          || (journey.ownerId === demoAccount.id && journey.favorite)
          || (journey.publicPois?.length && (!moderator || journey.ownerId === moderator.id))
          || (journey.pending?.length && journey.admissionMode !== 'request')
          || !Number.isInteger(journey.startsInDays) || !['planned', 'in_progress', 'completed', 'cancelled'].includes(journey.lifecycle)) {
          throw new Error(`Некорректный пример личного путешествия: ${journey.id}`);
        }
        ids.add(id);
        if (journey.lifecycle === 'completed') {
          completed.set(id, journey);
        }
      }
      const completions = new Set<string>();
      for (const { tripId, participantId, stars } of data.completions ?? []) {
        const key = tripId + '/' + participantId;
        const trip = completed.get(tripId);
        if (!trip || (trip.ownerId !== participantId && !trip.confirmed?.includes(participantId)) || completions.has(key)
          || (stars !== undefined && (trip.ownerId === participantId || !Number.isInteger(stars) || stars < 1 || stars > 5))) {
          throw new Error(`Некорректное подтверждение участия в демопоездке: ${key}`);
        }
        completions.add(key);
      }
    }
    if ('feed' in data) {
      const entries = [...data.feed.posts, ...data.feed.stories];
      const invalidReport = (post: FeedDemo['posts'][number], authorId: string, report: typeof post.report) =>
        report !== undefined && (!report || post.audience !== 'world' || report.reporterId === authorId
          || !users.has(report.reporterId) || typeof report.reason !== 'string' || !report.reason.trim()
          || Array.from(report.reason).length > 500);
      if (entries.some(entry => !users.has(entry.authorId) || !['friends', 'world'].includes(entry.audience)
        || !Array.isArray(entry.photos) || entry.photos.some(photo => typeof photo !== 'string'))
      || data.feed.posts.some(post => invalidReport(post, post.authorId, post.report)
        || post.comments?.some(({ authorId, text, report }) => !users.has(authorId) || !text?.trim()
          || invalidReport(post, authorId, report)))) {
        throw new Error(`Некорректные примеры публикаций и историй: ${filename}`);
      }
    }
    if ('reviews' in data) {
      const seen = new Set<string>();
      for (const review of data.reviews) {
        if (!review || !canonicalDemoUuid(review.tripId) || !canonicalDemoUuid(review.authorId)
          || !completed.get(review.tripId)?.confirmed?.includes(review.authorId)
          || !Number.isInteger(review.stars) || review.stars < 1 || review.stars > 5
          || typeof review.text !== 'string' || Array.from(review.text).length > 2000) {
          throw new Error(`Некорректный отзыв о демонстрационной поездке: ${filename}`);
        }
        const key = review.tripId + '/' + review.authorId;
        if (seen.has(key)) {
          throw new Error(`Повтор отзыва о демонстрационной поездке: ${key}`);
        }
        seen.add(key);
      }
    }
    if ('accountTrips' in data) {
      const id = data.accountTrips.archive.id.toLowerCase();
      if (ids.has(id) || !data.accountTrips.favorites.every(tripId => ids.has(tripId))
        || !data.accountTrips.participation.every(item => ids.has(item.tripId) && ['open', 'request'].includes(item.mode))) {
        throw new Error(`Некорректная поездка в личных подборках: ${filename}`);
      }
      ids.add(id);
    }
    const trips = 'trips' in data
      ? data.trips
      : 'poiReportModeration' in data ? [data.poiReportModeration.markerTrip, data.poiReportModeration.routeTrip] : [];
    for (const trip of trips) {
      const id = trip.id.toLowerCase();
      if (ids.has(id) || slugs.has(trip.slug)) {
        throw new Error('Повтор UUID или slug демонстрационной поездки: ' + trip.slug);
      }
      ids.add(id);
      slugs.add(trip.slug);
    }
    return {
      version,
      filename,
      data,
      checksum: createHash('sha256').update(bytes).digest('hex'),
    };
  });
}

export async function retryDemoStatementTimeout(apply: () => Promise<void>) {
  try {
    await apply();
  }
  catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== '57014'
      || error.message !== 'canceling statement due to statement timeout') {
      throw error;
    }
    await apply();
  }
}

async function applyPendingVersions(client: pg.Client, databases: DemoDatabases, versions: ReturnType<typeof readDemoVersions>, completed: number) {
  const outputRoot = fileURLToPath(new URL('./dist/', import.meta.url));
  const assetsDirectory = fileURLToPath(new URL('../../frontend/public/landing/', import.meta.url));
  const mediaDirectory = fileURLToPath(new URL('../../fixtures/demo/media/', import.meta.url));
  await mkdir(outputRoot, { recursive: true });
  const output = await mkdtemp(join(outputRoot, 'build-'));
  try {
    const compiler = createRequire(import.meta.url).resolve('typescript/bin/tsc');
    const config = fileURLToPath(new URL('./tsconfig.json', import.meta.url));
    const build = spawn(process.execPath, [compiler, '-p', config, '--outDir', output], { stdio: 'inherit' });
    const [exitCode] = await once(build, 'exit');
    if (exitCode !== 0) {
      throw new Error('Не удалось собрать локальную миграцию Travel и Geo.');
    }
    const worker: Pick<typeof import('./travel-demo.js'), 'applyTravelDemoVersion'>
      = await import(pathToFileURL(join(output, 'local/travel-demo.js')).href);

    const organizationSeeds = versions.flatMap(({ version, data }) => 'organizations' in data
      ? data.organizations.map(organization => ({ version, organization }))
      : []);
    for (const { version, filename, checksum, data } of versions.slice(completed)) {
      await client.query(
        'INSERT INTO travel.local_demo_versions (version, filename, checksum) VALUES ($1, $2, $3) ON CONFLICT (version) DO NOTHING',
        [version, filename, checksum],
      );
      const { rows: [entry] } = await client.query<{ started_at: Date }>(
        'SELECT started_at FROM travel.local_demo_versions WHERE version = $1', [version],
      );
      await retryDemoStatementTimeout(async () => {
        if ('travelers' in data) {
          for (const user of data.travelers) {
            await ensureLocalDemoAccount(databases.identityUrl, user);
          }
          return;
        }
        if ('organizer' in data) {
          const { id, email, displayName } = data.organizer;
          const signIn = 'standalonePoiOwner' in data && data.standalonePoiOwner === 'organizer';
          await ensureLocalDemoAccount(databases.identityUrl, signIn
            ? {
                id,
                email,
                displayName,
                password: demoAccount.password,
                preserveExistingPassword: true,
              }
            : { id, email, displayName });
        }
        if ('friendInvitations' in data) {
          for (const profile of data.friendInvitations.travelers) {
            await ensureLocalDemoAccount(databases.identityUrl, { ...profile, password: demoAccount.password, preserveExistingPassword: true });
          }
        }
        if ('chats' in data) {
          for (const profile of data.chats.travelers) {
            await ensureLocalDemoAccount(databases.identityUrl, { ...profile, password: demoAccount.password, preserveExistingPassword: true });
          }
        }
        if ('poiModerator' in data && data.poiModerator) {
          const { id, email, displayName } = data.poiModerator;
          await ensureLocalDemoAccount(databases.identityUrl, { id, email, displayName });
        }
        if ('poiGuide' in data) {
          for (const { id, email, displayName } of data.poiGuide.contributors) {
            await ensureLocalDemoAccount(databases.identityUrl, { id, email, displayName });
          }
        }
        if ('departureChanges' in data) {
          const { owner, editor, applicant } = data.departureChanges;
          for (const profile of [owner, editor, applicant]) {
            await ensureLocalDemoAccount(databases.identityUrl, { ...profile, password: demoAccount.password, preserveExistingPassword: true });
          }
        }
        const organizationSeed = 'organizationDepartures' in data
          ? organizationSeeds.find(item => item.organization.id === data.organizationDepartures.organizationId)
          : undefined;
        await worker.applyTravelDemoVersion({
          ...databases,
          organizationSeed,
          travelerId: demoAccount.id,
          startedAt: entry!.started_at,
          assetsDirectory,
          mediaDirectory,
        }, data);
      });
      await client.query('UPDATE travel.local_demo_versions SET applied_at = clock_timestamp() WHERE version = $1', [version]);
    }
  }
  finally {
    await rm(output, { recursive: true, force: true });
  }
}

export async function applyLocalDemoData(
  databases: DemoDatabases,
  directory = fileURLToPath(new URL('../../fixtures/demo/', import.meta.url)),
): Promise<boolean> {
  const { messagingUrl, commerceUrl, ...core } = databases;
  if (!allowLocalDemoData([...Object.values(core), ...(messagingUrl ? [messagingUrl] : []), ...(commerceUrl ? [commerceUrl] : [])])) {
    return false;
  }
  const versions = readDemoVersions(directory);
  if (!messagingUrl && versions.some(({ data }) => 'chats' in data)) {
    throw new Error('Для демонстрационных бесед нужен локальный адрес базы Messaging.');
  }
  if (!commerceUrl && versions.some(({ data }) => 'organizations' in data || 'partnerVerification' in data || 'departureChanges' in data)) {
    throw new Error('Для демонстрационных организаций нужен локальный адрес базы Commerce.');
  }
  const client = new pg.Client({ connectionString: databases.travelUrl, connectionTimeoutMillis: 5000 });
  client.on('error', () => {});
  await client.connect();
  try {
    await client.query('SET ROLE tropio_travel_runtime');
    await client.query('SET search_path TO pg_catalog');
    await client.query('SELECT pg_advisory_lock(1746837265, 2)');
    const { rows } = await client.query<AppliedVersion>(
      'SELECT version, filename, checksum, applied_at FROM travel.local_demo_versions ORDER BY version',
    );
    for (const [index, row] of rows.entries()) {
      const version = versions[index];
      if (version?.version !== row.version || version.filename !== row.filename || version.checksum !== row.checksum
        || (row.applied_at === null && index !== rows.length - 1)) {
        throw new Error(`История локальных демонстрационных данных расходится с ${row.filename}`);
      }
    }
    await ensureLocalDemoAccount(databases.identityUrl, demoAccount);
    const completed = rows.filter(row => row.applied_at !== null).length;
    if (completed < versions.length) {
      await applyPendingVersions(client, databases, versions, completed);
    }
    return true;
  }
  finally {
    await client.end();
  }
}
