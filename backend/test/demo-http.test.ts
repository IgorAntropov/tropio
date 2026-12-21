import { randomUUID } from 'node:crypto';
import {
  copyFile,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import type { NestNodeApplication } from '@nestjs/platform-node';
import pg from 'pg';
import {
  afterAll,
  beforeAll,
  expect,
  it,
  vi,
} from 'vitest';
import account from '../../fixtures/demo-account.json' with { type: 'json' };
import versionOne from '../../fixtures/demo/0001-travel.json' with { type: 'json' };
import equipmentVersion from '../../fixtures/demo/0002-equipment.json' with { type: 'json' };
import personalVersion from '../../fixtures/demo/0003-personal-equipment.json' with { type: 'json' };
import collectionsVersion from '../../fixtures/demo/0004-personal-trips.json' with { type: 'json' };
import travelersVersion from '../../fixtures/demo/0005-personal-travelers.json' with { type: 'json' };
import journeysVersion from '../../fixtures/demo/0006-personal-journeys.json' with { type: 'json' };
import avatarsVersion from '../../fixtures/demo/0007-personal-avatars.json' with { type: 'json' };
import profileVersion from '../../fixtures/demo/0008-personal-profile.json' with { type: 'json' };
import invitationsVersion from '../../fixtures/demo/0009-personal-journeys.json' with { type: 'json' };
import friendsVersion from '../../fixtures/demo/0010-personal-friends.json' with { type: 'json' };
import largeRoutesVersion from '../../fixtures/demo/0011-large-routes.json' with { type: 'json' };
import feedVersion from '../../fixtures/demo/0014-feed.json' with { type: 'json' };
import offlineTripVersion from '../../fixtures/demo/0018-personal-journeys.json' with { type: 'json' };
import lifecycleTripVersion from '../../fixtures/demo/0019-personal-journeys.json' with { type: 'json' };
import meetingTripVersion from '../../fixtures/demo/0020-personal-journeys.json' with { type: 'json' };
import reminderTripVersion from '../../fixtures/demo/0021-personal-journeys.json' with { type: 'json' };
import applicationEmailTripVersion from '../../fixtures/demo/0022-personal-journeys.json' with { type: 'json' };
import applicationNotificationTripVersion from '../../fixtures/demo/0023-personal-journeys.json' with { type: 'json' };
import confirmationNotificationTripVersion from '../../fixtures/demo/0024-personal-journeys.json' with { type: 'json' };
import declineNotificationTripVersion from '../../fixtures/demo/0025-personal-journeys.json' with { type: 'json' };
import removalNotificationTripVersion from '../../fixtures/demo/0026-personal-journeys.json' with { type: 'json' };
import friendInvitationVersion from '../../fixtures/demo/0027-friend-invitations.json' with { type: 'json' };
import completionVisibilityVersion from '../../fixtures/demo/0028-personal-profile.json' with { type: 'json' };
import populatedProfileVersion from '../../fixtures/demo/0029-personal-profile.json' with { type: 'json' };
import chatScenariosVersion from '../../fixtures/demo/0030-chat-scenarios.json' with { type: 'json' };
import chatSearchScenariosVersion from '../../fixtures/demo/0031-chat-search-scenarios.json' with { type: 'json' };
import chatInteractionsVersion from '../../fixtures/demo/0032-chat-interactions-scenarios.json' with { type: 'json' };
import chatRecordingVersion from '../../fixtures/demo/0033-chat-recording-scenarios.json' with { type: 'json' };
import chatAttachmentVersion from '../../fixtures/demo/0034-chat-attachment-scenarios.json' with { type: 'json' };
import chatReceiptVersion from '../../fixtures/demo/0035-chat-receipt-scenarios.json' with { type: 'json' };
import moderationVersion from '../../fixtures/demo/0036-feed.json' with { type: 'json' };
import entryModerationVersion from '../../fixtures/demo/0037-feed.json' with { type: 'json' };
import tripReviewsVersion from '../../fixtures/demo/0038-trip-reviews.json' with { type: 'json' };
import tripReviewReportsVersion from '../../fixtures/demo/0039-trip-review-reports.json' with { type: 'json' };
import tripReviewDiscussionsVersion from '../../fixtures/demo/0040-trip-review-discussions.json' with { type: 'json' };
import organizerRatingsVersion from '../../fixtures/demo/0041-personal-profile.json' with { type: 'json' };
import organizationsVersion from '../../fixtures/demo/0042-organizations.json' with { type: 'json' };
import departureSeriesVersion from '../../fixtures/demo/0043-departure-series.json' with { type: 'json' };
import partnerDemoVersion from '../../fixtures/demo/0045-partner-verification.json' with { type: 'json' };
import checkoutDemoVersion from '../../fixtures/demo/0044-organizations.json' with { type: 'json' };
import mergeTracksVersion from '../../fixtures/demo/0046-route-track-merge.json' with { type: 'json' };
import poiSearchVersion from '../../fixtures/demo/0047-poi-search-route.json' with { type: 'json' };
import poiReplacementVersion from '../../fixtures/demo/0048-poi-replacement.json' with { type: 'json' };
import trackAttributesVersion from '../../fixtures/demo/0049-route-track-attributes.json' with { type: 'json' };
import routeElevationVersion from '../../fixtures/demo/0050-route-elevation.json' with { type: 'json' };
import routeDayCopyVersion from '../../fixtures/demo/0051-route-day-copy.json' with { type: 'json' };
import tripCopyVersion from '../../fixtures/demo/0052-trip-copy.json' with { type: 'json' };
import poiDuplicatesVersion from '../../fixtures/demo/0053-global-poi-duplicates.json' with { type: 'json' };
import poiModerationQueueVersion from '../../fixtures/demo/0054-global-poi-duplicates.json' with { type: 'json' };
import standalonePoisVersion from '../../fixtures/demo/0055-standalone-poi-publications.json' with { type: 'json' };
import poiRouteProposalVersion from '../../fixtures/demo/0056-poi-route-proposal.json' with { type: 'json' };
import poiDiscussionVersion from '../../fixtures/demo/0057-standalone-poi-publications.json' with { type: 'json' };
import poiSaveVersion from '../../fixtures/demo/0058-standalone-poi-publications.json' with { type: 'json' };
import poiSaveCountVersion from '../../fixtures/demo/0059-standalone-poi-publications.json' with { type: 'json' };
import poiTripUseCountVersion from '../../fixtures/demo/0060-standalone-poi-publications.json' with { type: 'json' };
import poiViewsVersion from '../../fixtures/demo/0061-standalone-poi-publications.json' with { type: 'json' };
import poiNotificationsVersion from '../../fixtures/demo/0062-standalone-poi-publications.json' with { type: 'json' };
import poiStatisticsVersion from '../../fixtures/demo/0063-standalone-poi-publications.json' with { type: 'json' };
import poiSaveIntegrityVersion from '../../fixtures/demo/0064-standalone-poi-publications.json' with { type: 'json' };
import poiRatingsVersion from '../../fixtures/demo/0065-poi-ratings.json' with { type: 'json' };
import poiCollectionsVersion from '../../fixtures/demo/0066-poi-collections.json' with { type: 'json' };
import poiAuthorSubscriptionVersion from '../../fixtures/demo/0067-poi-author-subscription.json' with { type: 'json' };
import poiReportModerationVersion from '../../fixtures/demo/0068-poi-report-moderation.json' with { type: 'json' };
import poiAuthorShowcaseVersion from '../../fixtures/demo/0069-poi-author-showcase.json' with { type: 'json' };
import { PartnerVerifications } from '../src/commerce/partner-verifications.js';
import { ensureLocalDemoAccount } from '../local/demo-account.mts';
import { applyLocalDemoData } from '../local/demo-data.mjs';
import { applyTravelDemoVersion } from '../local/travel-demo.js';
import { PoiRatings } from '../src/social/poi-ratings.js';
import { GeoDatabase } from '../src/geo/geo-database.js';
import { PoiPublicationsService } from '../src/geo/pois/poi-publications.service.js';
import { decidePoiReportInput } from '../src/geo/pois/poi-reports.input.js';
import { PoiReportsService } from '../src/geo/pois/poi-reports.service.js';
import { createApplication } from '../src/create-application.js';
import { IdentityDatabase } from '../src/identity/identity-database.js';
import { IdentityService } from '../src/identity/identity.service.js';
import type { ChatEmailSender } from '../src/mail/chat-digest-mail.js';
import { ApplicationNotificationIntake } from '../src/notification/application-notification-intake.js';
import { PoiAuthorSubscriptionIntake } from '../src/notification/poi-author-subscription-intake.js';
import type { PushSender } from '../src/notification/web-push.js';
import { PoiSaveCountRefreshWorker } from '../src/profile/poi-save-count-refresh-worker.js';
import { PoiTripUseCountRefreshWorker } from '../src/profile/poi-trip-use-count-refresh-worker.js';
import { SocialFriendships } from '../src/social/friendships.js';
import { PoiSaves } from '../src/social/poi-saves.js';
import { SocialDatabase } from '../src/social/profile-social.js';
import { updateTripInput } from '../src/travel/travel-input.js';
import { TravelService } from '../src/travel/travel.service.js';
import { TripFriendInvitations } from '../src/travel/trip-friend-invitations.js';

interface Trip {
  trip_id: string;
  trip_revision_id: string;
  publication_id: string | null;
  title: string;
}

interface Card {
  trip_id: string;
  organizer: { id: string; display_name: string };
  days: { lines: { coordinates: number[][] }[] }[];
}

const origin = 'http://127.0.0.1:3000';
const databases = {
  identityUrl: process.env.TROPIO_IDENTITY_TEST_DATABASE_URL!,
  travelUrl: process.env.TROPIO_TRAVEL_TEST_DATABASE_URL!,
  geoUrl: process.env.TROPIO_GEO_TEST_DATABASE_URL!,
  socialUrl: process.env.TROPIO_SOCIAL_TEST_DATABASE_URL!,
  messagingUrl: process.env.TROPIO_MESSAGING_TEST_DATABASE_URL!,
  commerceUrl: process.env.TROPIO_COMMERCE_TEST_DATABASE_URL!,
};
const notificationDatabaseUrl = process.env.TROPIO_NOTIFICATION_TEST_DATABASE_URL!;
const pushSender = vi.fn<PushSender>(async () => ({ statusCode: 201 }));
const chatEmailSender = vi.fn<ChatEmailSender>(async () => 'accepted');
let app: NestNodeApplication;
let base: string;
let fixtureDirectory: string;
let auth: { 'cookie': string; 'x-csrf-token': string };

interface LibraryItem {
  id: string;
  label: string;
  scope: string;
  icon?: string;
  group?: { id: string; label: string };
  subgroup?: { id: string; label: string };
}

async function read<T>(path: string, headers?: Record<string, string>): Promise<T> {
  const response = await fetch(base + path, { headers });
  expect(response.status, path).toBe(200);
  return response.json() as Promise<T>;
}

async function session(owner: { id: string; email: string; password: string }) {
  const login = await fetch(base + '/auth/login', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ email: owner.email, password: owner.password }),
  });
  expect(login.status).toBe(200);
  const profile = await login.json() as { id: string; csrf_token: string };
  expect(profile.id).toBe(owner.id);
  const cookie = login.headers.getSetCookie()[0]?.split(';')[0];
  if (!cookie) {
    throw new Error('Missing Identity session cookie');
  }
  return { cookie, 'x-csrf-token': profile.csrf_token };
}

async function personalInventory(headers = auth) {
  const { items } = await read<{ items: LibraryItem[] }>('/me/equipment', headers);
  return items.filter(item => item.scope === 'personal');
}

beforeAll(async () => {
  if (!notificationDatabaseUrl || Object.values(databases).some(value => !value)) {
    throw new Error('Use pnpm db:test:demo');
  }
  fixtureDirectory = await mkdtemp(join(tmpdir(), 'tropio-demo-test-'));
  await copyFile(new URL('../../fixtures/demo/0001-travel.json', import.meta.url), join(fixtureDirectory, '0001-travel.json'));
  vi.stubEnv('TROPIO_AI_PREVIEW_ENABLED', '1');
  vi.stubEnv('TROPIO_AI_PROVIDER', 'groq');
  vi.stubEnv('GROQ_API_KEY', undefined);
  try {
    expect(await Promise.all([
      applyLocalDemoData(databases, fixtureDirectory), applyLocalDemoData(databases, fixtureDirectory),
    ])).toEqual([true, true]);
  }
  finally {
    vi.unstubAllEnvs();
  }
  app = await createApplication({ logger: false }, { databaseUrl: databases.identityUrl, browserOrigin: origin }, {
    databaseUrl: databases.travelUrl,
    publicationWorker: false,
    tripLifecycleWorker: false,
  }, { databaseUrl: databases.geoUrl }, databases.socialUrl, {
    databaseUrl: notificationDatabaseUrl,
    worker: false,
    pushSender,
    chatEmailSender,
  }, { databaseUrl: databases.messagingUrl, tripConversationIntakeWorker: false });
  await app.listen(0, '127.0.0.1');
  base = (await app.getUrl()) + '/api/v1';
  auth = await session(account);
}, 120_000);

afterAll(async () => {
  await app?.close();
  if (fixtureDirectory) {
    await rm(fixtureDirectory, { recursive: true, force: true });
  }
});

it('serves all eleven published trips with their organizer and day routes', async () => {
  const expected = versionOne.trips.filter(trip => trip.status === 'published');
  expect(expected.filter(trip => trip.owner === 'company')).toHaveLength(10);
  expect(expected).toHaveLength(11);
  const catalog = await read<{ items: Card[]; next_cursor: string | null }>('/catalog/trips?limit=30');
  expect(catalog.next_cursor).toBeNull();
  expect(catalog.items.map(card => card.trip_id).sort()).toEqual(expected.map(trip => trip.id).sort());

  for (const trip of expected) {
    const organizer = trip.owner === 'company' ? versionOne.organizer : account;
    const card = await read<Card>('/catalog/trips/' + trip.id);
    expect(card).toMatchObject({ title: trip.title, organizer: { id: organizer.id, display_name: organizer.displayName } });
    expect(card.days).toHaveLength(trip.days.length);
    for (const day of card.days) {
      expect(day.lines.length).toBeGreaterThan(0);
      expect(day.lines[0]?.coordinates.length).toBeGreaterThanOrEqual(2);
    }
  }
}, 30_000);

it('keeps both personal trips and preserves a private draft edit when run again', async () => {
  const list = await read<{ items: Trip[] }>('/trips', auth);
  const personal = versionOne.trips.filter(trip => trip.owner === 'traveler');
  expect(list.items).toHaveLength(2);
  expect(list.items.map(trip => trip.trip_id).sort()).toEqual(personal.map(trip => trip.id).sort());
  const drafts = list.items.filter(trip => trip.publication_id === null);
  expect(drafts).toHaveLength(1);
  const draft = drafts[0]!;
  expect(draft.trip_id).toBe(personal.find(trip => trip.status === 'draft')?.id);
  expect((await fetch(base + '/catalog/trips/' + draft.trip_id)).status).toBe(404);
  expect((await fetch(base + '/trips/' + draft.trip_id + '/draft')).status).toBe(401);

  const title = 'Мой план после первого входа';
  const patch = await fetch(base + '/trips/' + draft.trip_id, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ trip_revision_id: draft.trip_revision_id, title }),
  });
  expect(patch.status).toBe(200);
  const changed = await patch.json() as Trip;
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read<Trip>('/trips/' + draft.trip_id + '/draft', auth))
    .toMatchObject({ title, trip_revision_id: changed.trip_revision_id, publication_id: null });
  expect((await read<{ items: Trip[] }>('/trips', auth)).items).toHaveLength(2);
}, 30_000);

it('preserves the previous draft on upgrade and publishes the equipment snapshot', async () => {
  await copyFile(new URL('../../fixtures/demo/0002-equipment.json', import.meta.url), join(fixtureDirectory, '0002-equipment.json'));
  const existing = versionOne.trips.find(trip => trip.owner === 'traveler' && trip.status === 'draft')!;
  const previousDraft = await read<Trip>(`/trips/${existing.id}/draft`, auth);
  await applyLocalDemoData(databases, fixtureDirectory);
  expect(await read<Trip>(`/trips/${existing.id}/draft`, auth)).toEqual(previousDraft);
  const equipped = equipmentVersion.trips[0]!;
  expect(await read<Card>('/catalog/trips/' + equipped.id)).toMatchObject({ equipment: equipped.equipment, cover_id: null });
}, 120_000);

it('adds six private equipment variants without changing existing inventory, trips or publications', async () => {
  const original = await personalInventory();
  expect(original).toEqual([]);
  const tripList = await read('/trips', auth);
  const catalog = await read('/catalog/trips?limit=30');
  const collision = personalVersion.personalEquipment.find(item => item.group && !item.subgroup && !item.icon)!;
  const manualResponse = await fetch(base + '/me/equipment', {
    method: 'POST',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ label: collision.label }),
  });
  expect(manualResponse.status).toBe(201);
  const manual = await manualResponse.json() as LibraryItem;
  await copyFile(new URL('../../fixtures/demo/0003-personal-equipment.json', import.meta.url), join(fixtureDirectory, '0003-personal-equipment.json'));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const items = await personalInventory();
  expect(items).toHaveLength(7);
  expect(items.find(item => item.id === manual.id)).toEqual(manual);
  const examples = items.filter(item => item.id !== manual.id);
  const groups = new Set<string>();
  const subgroups = new Set<string>();
  for (const expected of personalVersion.personalEquipment) {
    const label = expected.label === collision.label ? expected.label + ' (пример)' : expected.label;
    const item = examples.find(entry => entry.label === label);
    expect(item, label).toBeDefined();
    expect(item?.icon).toBe(expected.icon);
    expect(item?.group?.label).toBe(expected.group?.label);
    expect(item?.subgroup?.label).toBe(expected.subgroup?.label);
    if (item?.group) {
      groups.add(item.group.id);
    }
    if (item?.subgroup) {
      subgroups.add(item.subgroup.id);
    }
  }
  expect(groups.size).toBe(1);
  expect(subgroups.size).toBe(1);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await personalInventory()).toEqual(items);
  expect(await read('/trips', auth)).toEqual(tripList);
  expect(await read('/catalog/trips?limit=30')).toEqual(catalog);
  const visitor = {
    id: randomUUID(),
    email: 'second-traveler@example.test',
    displayName: 'Путешественник',
    password: 'visitor-demo-test-password',
  };
  expect(await ensureLocalDemoAccount(databases.identityUrl, visitor)).toBe(true);
  expect(await personalInventory(await session(visitor))).toEqual([]);
}, 120_000);

it('adds a private archive, visible favorites and eligible participation once on upgrade', async () => {
  const { archive, favorites, participation } = collectionsVersion.accountTrips;
  const catalogIds = async () => (await read<{ items: Card[] }>('/catalog/trips?limit=30')).items.map(item => item.trip_id).sort();
  const before = await catalogIds();
  const current = await read('/trips', auth);
  const eligible = [];
  for (const entry of participation) {
    const trip = await read<{ applications_open: boolean }>(`/catalog/trips/${entry.tripId}`);
    if (trip.applications_open) {
      eligible.push({ trip_id: entry.tripId, participation_status: entry.mode === 'open' ? 'joined' : 'pending' });
    }
  }
  await copyFile(new URL('../../fixtures/demo/0004-personal-trips.json', import.meta.url), join(fixtureDirectory, '0004-personal-trips.json'));
  await applyLocalDemoData(databases, fixtureDirectory);
  const archived = await read<{ items: Trip[] }>('/me/trips?collection=created&status=archived', auth);
  expect(archived.items).toHaveLength(1);
  expect(archived.items[0]).toMatchObject({ trip_id: archive.id, title: archive.title, archived: true });
  expect((await fetch(base + '/catalog/trips/' + archive.id)).status).toBe(404);
  expect(await read('/trips', auth)).toEqual(current);
  expect(await catalogIds()).toEqual(before);
  const membership = await read<{ items: Trip[] }>('/me/trips?collection=participation', auth);
  expect(membership.items).toHaveLength(eligible.length);
  for (const item of eligible) {
    expect(membership.items.find(trip => trip.trip_id === item.trip_id)).toMatchObject(item);
  }
  const saved = await read<{ items: Trip[] }>('/me/trips?collection=favorites', auth);
  expect(saved.items.map(item => item.trip_id).sort()).toEqual([...favorites].sort());
  const remove = await fetch(base + '/me/favorites/' + favorites[0], {
    method: 'PUT',
    headers: { ...auth, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ saved: false }),
  });
  expect(remove.status).toBe(200);
  await applyLocalDemoData(databases, fixtureDirectory);
  expect(await read('/me/trips?collection=favorites', auth)).toMatchObject({ items: [] });
  expect(await read('/me/trips?collection=created&status=archived', auth)).toEqual(archived);
  expect(await read('/me/trips?collection=participation', auth)).toMatchObject({
    items: membership.items.map(trip => ({ trip_id: trip.trip_id })),
  });
}, 120_000);

it('creates the demo profiles before seeding all personal trip states and an editable group', async () => {
  async function install(filename: string) {
    await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  }
  async function cards(collection: string, status = 'all') {
    const { items } = await read<{ items: (Trip & { saved: boolean; participation_status: string | null })[] }>(
      `/me/trips?collection=${collection}&status=${status}&limit=100`, auth,
    );
    return items;
  }
  const originalCatalog = await read<{ items: Card[] }>('/catalog/trips?limit=100');
  const personalDraft = versionOne.trips.find(item => item.owner === 'traveler' && item.status === 'draft')!;
  const previousDraft = await read('/trips/' + personalDraft.id + '/draft', auth);
  await install('0005-personal-travelers.json');
  for (const user of travelersVersion.travelers) {
    expect(await read('/users/' + user.id)).toMatchObject({ id: user.id, display_name: user.displayName });
  }
  expect(await read('/catalog/trips?limit=100')).toEqual(originalCatalog);
  await install('0006-personal-journeys.json');
  const all = await cards('all');
  expect(new Set(all.map(item => item.trip_id)).size).toBe(all.length);
  const expected = journeysVersion.journeys;
  const catalog = await read<{ items: Card[] }>('/catalog/trips?limit=100');
  expect(catalog.items.map(item => item.trip_id).sort()).toEqual([
    ...originalCatalog.items.map(item => item.trip_id), ...expected.filter(item => item.lifecycle === 'planned').map(item => item.id),
  ].sort());
  for (const trip of expected) {
    const membership = trip.confirmed?.includes(account.id) ? 'joined' : trip.pending?.includes(account.id) ? 'pending' : null;
    expect(all.find(item => item.trip_id === trip.id)).toMatchObject({
      title: trip.title,
      lifecycle: trip.lifecycle,
      saved: trip.favorite ?? false,
      participation_status: trip.lifecycle === 'cancelled' ? null : membership,
    });
    expect(await read('/catalog/trips/' + trip.id)).toMatchObject({ lifecycle: trip.lifecycle });
  }
  for (const collection of ['created', 'joined']) {
    for (const status of ['published', 'starting_soon', 'in_progress', 'completed', 'cancelled']) {
      expect(await cards(collection, status), collection + '/' + status).not.toHaveLength(0);
    }
  }
  expect(await cards('created', 'draft')).toEqual(expect.arrayContaining([expect.objectContaining({ trip_id: personalDraft.id })]));
  expect(await cards('created', 'archived')).toEqual(expect.arrayContaining([
    expect.objectContaining({ trip_id: collectionsVersion.accountTrips.archive.id }),
  ]));
  const group = expected.find(trip => trip.ownerId === account.id && trip.confirmed?.length && trip.pending?.length)!;
  type Roster = { items: { id: string; user_id: string; status: string; profile: { display_name: string } }[] };
  const rosterPath = '/trips/' + group.id + '/roster';
  const roster = await read<Roster>(rosterPath, auth);
  expect(roster.items).toHaveLength(4);
  for (const user of travelersVersion.travelers) {
    expect(roster.items.find(entry => entry.user_id === user.id)).toMatchObject({
      status: group.confirmed!.includes(user.id) ? 'joined' : 'pending',
      profile: { display_name: user.displayName },
    });
  }
  const removed = roster.items.find(entry => entry.status === 'joined')!;
  const headers = { ...auth, origin, 'content-type': 'application/json' };
  expect((await fetch(base + rosterPath + '/' + removed.id, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ action: 'remove' }),
  })).status).toBe(204);
  const saved = expected.find(trip => trip.favorite)!;
  expect((await fetch(base + '/me/favorites/' + saved.id, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ saved: false }),
  })).status).toBe(200);
  const interrupted = new pg.Client({ connectionString: databases.travelUrl });
  await interrupted.connect();
  try {
    await interrupted.query('SET ROLE tropio_travel_runtime');
    const audit = await interrupted.query(
      'SELECT trip_id FROM travel.trip_audit_events WHERE action LIKE \'trip.lifecycle.%\' ORDER BY trip_id',
    );
    expect(audit.rows.map(row => row.trip_id)).toEqual(expected.filter(item => item.lifecycle !== 'planned').map(item => item.id).sort());
    await interrupted.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = 6');
  }
  finally {
    await interrupted.end();
  }
  await applyLocalDemoData(databases, fixtureDirectory);
  expect((await read<Roster>(rosterPath, auth)).items.map(entry => entry.user_id)).not.toContain(removed.user_id);
  expect((await cards('all')).map(item => item.trip_id)).not.toContain(saved.id);
  expect(await read('/trips/' + personalDraft.id + '/draft', auth)).toEqual(previousDraft);
}, 120_000);

it('updates only untouched demo avatars and preserves choices across an interrupted upgrade', async () => {
  type Avatar = { id: string; url: string };
  async function choose(headers: typeof auth, id: string) {
    expect((await fetch(base + '/me/avatar', {
      method: 'PATCH',
      headers: { ...headers, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ avatar_id: id }),
    })).status).toBe(200);
  }
  const { items } = await read<{ items: Avatar[] }>('/avatar-assets');
  const readAvatar = async (id: string) => (await read<{ avatar: Avatar }>('/users/' + id)).avatar;
  const traveler = travelersVersion.travelers[0]!;
  const manualUser = { ...traveler, password: 'test-custom-avatar-password' };
  expect(await ensureLocalDemoAccount(databases.identityUrl, manualUser)).toBe(true);
  const manualAuth = await session(manualUser);
  const selected = items.find(item => item.url === '/avatars/avatar_12.png')!;
  const original = items.find(item => item.id === avatarsVersion.initialAvatarId)!;
  await choose(manualAuth, selected.id);
  await choose(auth, selected.id);
  const filename = '0007-personal-avatars.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  for (const { userId, avatarId } of avatarsVersion.avatars) {
    expect(await readAvatar(userId)).toEqual(userId === traveler.id ? selected : items.find(item => item.id === avatarId));
  }
  expect(await readAvatar(account.id)).toEqual(selected);
  await choose(manualAuth, original.id);
  const interrupted = new pg.Client({ connectionString: databases.travelUrl });
  await interrupted.connect();
  try {
    await interrupted.query('SET ROLE tropio_travel_runtime');
    await interrupted.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = 7');
  }
  finally {
    await interrupted.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await readAvatar(traveler.id)).toEqual(original);
  expect(await readAvatar(account.id)).toEqual(selected);
}, 120_000);

it('adds confirmed profile facts and two organizer ratings without duplicating them on replay', async () => {
  const list = async (path: string) => (await read<{ items: Trip[] }>(path, auth)).items.map(row => row.trip_id).sort();
  const catalog = '/catalog/trips?limit=100';
  const personal = '/me/trips?limit=100';
  const [catalogBefore, personalBefore] = await Promise.all([list(catalog), list(personal)]);
  const filename = '0008-personal-profile.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const journey = profileVersion.journeys[0]!;
  expect(await list(catalog)).toEqual(catalogBefore);
  expect(await read('/catalog/trips/' + journey.id)).toMatchObject({ lifecycle: 'completed' });
  expect(await list(personal)).toEqual([...personalBefore, journey.id].sort());

  const overview = await read('/me/overview', auth);
  expect(overview).toMatchObject({
    viewer_id: account.id,
    rating: { average: 4.5, count: 2 },
    level: { completed: 1 },
    achievements: expect.arrayContaining([
      expect.objectContaining({ group: 'travel', progress: 1, earned: [{ code: expect.any(String), threshold: 1 }] }),
      expect.objectContaining({ group: 'organizing', progress: 1, earned: [{ code: expect.any(String), threshold: 1 }] }),
    ]),
  });
  await applyTravelDemoVersion({ ...databases, travelerId: account.id, startedAt: new Date() }, {
    version: profileVersion.version,
    journeys: [],
    completions: profileVersion.completions.map(fact => fact.stars ? { ...fact, stars: 1 } : fact),
  });
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read('/me/overview', auth)).toEqual(overview);
}, 120_000);

it('adds two owned invitation examples on upgrade and preserves a manual draft edit', async () => {
  const list = async (path: string) => (await read<{ items: Trip[] }>(path, auth)).items.map(trip => trip.trip_id).sort();
  const catalog = '/catalog/trips?limit=100';
  const personal = '/me/trips?limit=100';
  const [catalogBefore, personalBefore] = await Promise.all([list(catalog), list(personal)]);
  const filename = '0009-personal-journeys.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const ids = invitationsVersion.journeys.map(journey => journey.id);
  expect(await list(catalog)).toEqual([...catalogBefore, ...ids].sort());
  expect(await list(personal)).toEqual([...personalBefore, ...ids].sort());

  for (const { id, admissionMode, freeCapacity } of invitationsVersion.journeys) {
    expect(await read(`/catalog/trips/${id}`)).toMatchObject({ admission_mode: admissionMode, free_capacity: freeCapacity });
    expect(await read(`/trips/${id}/invitation`, auth)).toEqual({ viewer_id: account.id, invitation_id: null, can_create: true });
  }
  const example = invitationsVersion.journeys[0]!;
  const path = '/trips/' + example.id;
  const draft = await read<Trip>(path + '/draft', auth);
  const title = 'Прогулка по роще после моих правок';
  const update = await fetch(base + path, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ trip_revision_id: draft.trip_revision_id, title }),
  });
  expect(update.status).toBe(200);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(path + '/draft', auth)).toMatchObject({ title });
  expect(await read('/catalog/trips/' + example.id)).toMatchObject({ title: example.title });
}, 120_000);

it('adds friends and pending requests on upgrade and preserves manual decisions on resume', async () => {
  const list = async (path: string) => (await read<{ items: Trip[] }>(path, auth)).items.map(trip => trip.trip_id).sort();
  const catalog = '/catalog/trips?limit=100';
  const personal = '/me/trips?limit=100';
  const draft = '/trips/' + invitationsVersion.journeys[0]!.id + '/draft';
  const [catalogBefore, personalBefore, draftBefore] = await Promise.all([list(catalog), list(personal), read(draft, auth)]);
  const initialFriend = friendsVersion.friendRequests[0]!;
  const toDecline = friendsVersion.friendRequests[1]!;
  const toAccept = friendsVersion.friendRequests[2]!;
  const target = travelersVersion.travelers[3]!;
  const headers = { ...auth, origin };
  const relationPath = '/me/friend-requests/with/' + target.id;
  const update = await fetch(base + relationPath, { method: 'PUT', headers: { ...headers, 'idempotency-key': randomUUID() } });
  expect(update.status).toBe(200);
  type Row = { user: { id: string }; request_id: string | null };
  const friends = async (kind: 'friends' | 'incoming' | 'sent') =>
    (await read<{ items: Row[] }>('/me/friends?kind=' + kind, auth)).items.map(({ user, request_id }) => [user.id, request_id]);
  const originalSent = await friends('sent');
  expect(originalSent).toEqual([[target.id, expect.any(String)]]);
  const filename = '0010-personal-friends.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  expect(await friends('friends')).toEqual([[initialFriend.recipientId, null]]);
  expect(await friends('incoming')).toEqual([[toAccept.senderId, toAccept.id], [toDecline.senderId, toDecline.id]]);
  expect(await friends('sent')).toEqual(originalSent);
  expect(await read('/me/friends/incoming-count', auth)).toEqual({ viewer_id: account.id, count: 2 });
  expect(await read('/me/overview', auth)).toMatchObject({
    achievements: expect.arrayContaining([expect.objectContaining({ group: 'friends', progress: 1 })]),
  });
  expect(await list(catalog)).toEqual(catalogBefore);
  expect(await list(personal)).toEqual(personalBefore);
  expect(await read(draft, auth)).toEqual(draftBefore);

  for (const [id, action] of [[toDecline.id, 'decline'], [toAccept.id, 'accept']]) {
    expect((await fetch(base + '/me/friend-requests/' + id + '/' + action, { method: 'POST', headers })).status).toBe(204);
  }
  const interrupted = new pg.Client({ connectionString: databases.travelUrl });
  await interrupted.connect();
  try {
    await interrupted.query('SET ROLE tropio_travel_runtime');
    await interrupted.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [friendsVersion.version]);
  }
  finally {
    await interrupted.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await friends('incoming')).toEqual([]);
  expect(await friends('friends')).toEqual([[toAccept.senderId, null], [initialFriend.recipientId, null]]);
  expect(await friends('sent')).toEqual(originalSent);

  const context = { ...databases, travelerId: account.id, startedAt: new Date() };
  const asAccepted = (senderId: string, recipientId: string, id: string = randomUUID()) => ({
    id,
    senderId,
    recipientId,
    status: 'accepted' as const,
  });
  await applyTravelDemoVersion(context, {
    version: friendsVersion.version,
    friendRequests: [
      asAccepted(account.id, target.id),
      asAccepted(toDecline.senderId, account.id, toDecline.id),
    ],
  });
  expect(await friends('incoming')).toEqual([]);
  expect(await friends('friends')).toEqual([[toAccept.senderId, null], [initialFriend.recipientId, null]]);
  expect(await friends('sent')).toEqual(originalSent);

  const withdrawnId = originalSent[0]![1]!;
  expect((await fetch(base + '/me/friend-requests/' + withdrawnId + '/revoke', { method: 'POST', headers })).status).toBe(204);
  await applyTravelDemoVersion(context, {
    version: friendsVersion.version,
    friendRequests: [{ ...asAccepted(account.id, target.id, withdrawnId), status: 'pending' }],
  });
  expect(await friends('sent')).toEqual([]);
}, 120_000);

it('upgrades the demo account with three large private routes and preserves manual edits on resume', async () => {
  const fixture = largeRoutesVersion.trips.find(trip => trip.id === '5b1f97a6-e90c-4cbf-bd4d-aab59fe55759')!;
  const draftPath = '/trips/' + fixture.id + '/draft';
  const personalPath = '/me/trips?collection=created&status=draft&limit=100';
  const catalogPath = '/catalog/trips?limit=100';
  const publicPath = '/catalog/trips/' + fixture.id;
  const beforePersonal = await read<{ items: Trip[] }>(personalPath, auth);
  const beforeCatalog = await read(catalogPath);
  expect(beforePersonal.items.some(trip => trip.trip_id === fixture.id)).toBe(false);
  expect((await fetch(base + draftPath, { headers: auth })).status).toBe(404);

  const filename = '0011-large-routes.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const afterPersonal = await read<{ items: Trip[] }>(personalPath, auth);
  expect(afterPersonal.items.map(trip => trip.trip_id).sort()).toEqual(
    [...beforePersonal.items.map(trip => trip.trip_id), fixture.id].sort(),
  );
  expect(afterPersonal.items.find(trip => trip.trip_id === fixture.id)).toMatchObject({
    title: 'Большие маршруты по Томску',
    publication_id: null,
    is_owner: true,
  });
  expect(await read(catalogPath)).toEqual(beforeCatalog);
  expect((await fetch(base + publicPath)).status).toBe(404);
  expect((await fetch(base + draftPath)).status).toBe(401);

  type DraftDay = { day_id: string; route_id: string; position: number; description: string };
  type Position = { lon: number; lat: number };
  type Route = {
    route_id: string;
    route_revision_id: string;
    availability: string;
    points: { point_id: string; position: Position; name: string }[];
    tracks: {
      track_id: string;
      start_point_id: string;
      end_point_id: string;
      geometry: { type: string; coordinates: number[][] };
      build_mode: string;
      transport_mode: string;
      status: string;
      distance_m: number;
    }[];
  };
  const draft = await read<Trip & { visibility: string; days: DraftDay[] }>(draftPath, auth);
  expect(draft).toMatchObject({ visibility: 'private', publication_id: null });
  expect(draft.days.map(({ position, description }) => [position, description])).toEqual(
    fixture.days.map((day, index) => [index + 1, day.description]),
  );
  expect(draft.days.map(day => day.position)).toEqual([1, 2, 3]);
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const ids = draft.days.flatMap(day => [day.day_id, day.route_id]);
  expect(ids.every(id => uuid.test(id))).toBe(true);
  expect(new Set(ids).size).toBe(6);

  const routes = await Promise.all(draft.days.map(day => read<Route>('/routes/' + day.route_id, auth)));
  for (const [index, route] of routes.entries()) {
    const { stops } = fixture.days[index]!;
    expect(route).toMatchObject({
      route_id: draft.days[index]!.route_id,
      route_revision_id: expect.stringMatching(uuid),
      availability: 'available',
    });
    expect(route.points).toHaveLength(1001);
    expect(route.tracks).toHaveLength(1000);
    expect(new Set(route.points.map(point => point.point_id)).size).toBe(1001);
    expect(new Set(route.tracks.map(track => track.track_id)).size).toBe(1000);
    expect(route.points.map(({ name, position }) => ({ name, ...position }))).toEqual(stops);
    const expectedTracks = stops.slice(1).map(({ lon, lat }, position) => [
      route.points[position]!.point_id,
      route.points[position + 1]!.point_id,
      [[stops[position]!.lon, stops[position]!.lat], [lon, lat]],
    ]);
    expect(route.tracks.map(track => [track.start_point_id, track.end_point_id, track.geometry.coordinates])).toEqual(expectedTracks);
    expect(route.tracks.every(track => track.geometry.type === 'LineString' && track.build_mode === 'straight'
      && track.transport_mode === fixture.transportMode && track.status === 'ready' && track.distance_m > 0)).toBe(true);
  }
  const [embankment, loop, forest] = routes.map(route => route.points.map(point => point.position));
  expect(embankment!.slice(1).every((point, index) => point.lat > embankment![index]!.lat)).toBe(true);
  expect(loop!.every(point => point.lon > 84.975)).toBe(true);
  expect(Math.hypot(loop![0]!.lon - loop!.at(-1)!.lon, loop![0]!.lat - loop!.at(-1)!.lat)).toBeLessThan(0.002);
  expect(forest!.every(point => point.lon < 84.89)).toBe(true);
  expect(forest!.slice(1).every((point, index) => point.lon < forest![index]!.lon)).toBe(true);
  expect(forest!.slice(1).some((point, index) => point.lat > forest![index]!.lat)).toBe(true);
  expect(forest!.slice(1).some((point, index) => point.lat < forest![index]!.lat)).toBe(true);

  const title = 'Мой большой маршрут по Томску';
  const titlePatch = await fetch(base + '/trips/' + fixture.id, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ trip_revision_id: draft.trip_revision_id, title }),
  });
  expect(titlePatch.status).toBe(200);
  const revisedDraft = await titlePatch.json() as Trip;

  const first = routes[0]!;
  const name = 'Моя первая точка';
  const routePath = '/routes/' + first.route_id;
  const routeEdit = await fetch(base + routePath, {
    method: 'PUT',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({
      route_revision_id: first.route_revision_id,
      points: first.points.map(({ point_id, position, name: previousName }, index) => ({
        point_id,
        position,
        name: index === 0 ? name : previousName,
      })),
      tracks: first.tracks.map(({ track_id, build_mode, transport_mode }) => ({ track_id, build_mode, transport_mode })),
    }),
  });
  expect(routeEdit.status).toBe(200);
  const revisedRoute = await routeEdit.json() as Route;
  expect(revisedRoute.route_revision_id).not.toBe(first.route_revision_id);
  expect(revisedRoute.points[0]!.name).toBe(name);

  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [largeRoutesVersion.version]);
  }
  finally {
    await travel.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const replayed = await read<typeof draft>(draftPath, auth);
  expect(replayed).toMatchObject({ title, trip_revision_id: revisedDraft.trip_revision_id, publication_id: null });
  expect(replayed.days).toEqual(draft.days);
  expect(await Promise.all(draft.days.map(day => read<Route>('/routes/' + day.route_id, auth))))
    .toEqual([revisedRoute, ...routes.slice(1)]);
  expect(await read(catalogPath)).toEqual(beforeCatalog);
  expect((await read<{ items: Trip[] }>(personalPath, auth)).items.filter(trip => trip.trip_id === fixture.id))
    .toEqual([expect.objectContaining({ title, publication_id: null })]);
}, 120_000);

it('adds matching private Mongolia routes by day and as a single route', async () => {
  const tripIds = ['a90af30d-c1a1-4ac9-b203-018e5283d324', '9ba461a9-63d9-45e3-a564-43bb7ae7f1aa'];
  const personalPath = '/me/trips?collection=created&status=draft&limit=100';
  const catalogPath = '/catalog/trips?limit=100';
  const beforeCatalog = await read(catalogPath);
  const beforePersonal = await read<{ items: Trip[] }>(personalPath, auth);
  expect(beforePersonal.items.some(trip => tripIds.includes(trip.trip_id))).toBe(false);

  const filename = '0012-tomsk-mongolia.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  type Day = { route_id: string; local_date: string; description: string };
  type Position = { lon: number; lat: number };
  type Route = {
    availability: string;
    points: { name: string; position: Position }[];
    tracks: { geometry: { coordinates: number[][] }; description?: string; transport_mode: string }[];
  };
  type Poi = {
    poi_id: string;
    poi_revision_id: string;
    name: string;
    description: string;
    position: Position;
    visibility: string;
    scope_trip_id: string;
  };
  const drafts = await Promise.all(tripIds.map(id => read<Trip & { visibility: string; start_date: string; end_date: string; days: Day[] }>(
    `/trips/${id}/draft`, auth,
  )));
  const [daily, continuous] = drafts;
  expect(daily?.days).toHaveLength(7);
  expect(continuous?.days).toHaveLength(1);
  expect(daily!.days.map(day => day.local_date)).toEqual(Array.from({ length: 7 }, (_, index) => `2027-07-${10 + index}`));
  expect(continuous!.days[0]!.local_date).toBe('2027-07-10');
  for (const day of daily!.days) {
    expect(continuous!.days[0]!.description).toContain(day.description);
  }
  const routes = await Promise.all(daily!.days.map(day => read<Route>('/routes/' + day.route_id, auth)));
  const loop = await read<Route>('/routes/' + continuous!.days[0]!.route_id, auth);
  const geometry = (route: Route) => route.tracks.map(track => track.geometry.coordinates);
  const descriptions = (route: Route) => route.tracks.flatMap(track => track.description ?? []);
  expect([loop, ...routes].every(route => route.availability === 'available'
    && route.tracks.length > 1 && route.tracks.every(track => track.transport_mode === 'car'))).toBe(true);
  expect(loop.tracks).toHaveLength(88);
  expect(geometry(loop)).toEqual(routes.flatMap(geometry));
  expect(descriptions(loop)).toEqual(daily!.days.map(day => day.description));
  expect(descriptions(loop)).toEqual(routes.flatMap(descriptions));
  expect(loop.points[0]).toMatchObject({ name: 'Томск' });
  expect(loop.points.at(-1)).toMatchObject({ name: 'Томск', position: loop.points[0]!.position });
  expect(loop.points.some(point => point.name === 'Улгий')).toBe(true);
  for (const [index, route] of routes.slice(1).entries()) {
    const { name, position } = routes[index]!.points.at(-1)!;
    expect(route.points[0]).toMatchObject({ name, position });
  }
  for (const draft of drafts) {
    expect(draft).toMatchObject({
      visibility: 'private',
      publication_id: null,
      start_date: '2027-07-10',
      end_date: '2027-07-16',
    });
    expect((await fetch(base + '/catalog/trips/' + draft.trip_id)).status).toBe(404);
  }

  const listPois = async (id: string) => (await read<{ items: Poi[] }>(`/pois?scope=trip&trip_id=${id}&limit=100`, auth)).items;
  const [dailyPois, loopPois] = await Promise.all(tripIds.map(listPois));
  const places = (pois: Poi[]) => pois.map(({ name, description, position }) => ({ name, description, position }))
    .sort((left, right) => left.name.localeCompare(right.name));
  expect(dailyPois).toHaveLength(10);
  expect(places(loopPois!)).toEqual(places(dailyPois!));
  expect(dailyPois!.map(poi => poi.name)).toContain('Озеро Толбо-Нуур');
  expect(dailyPois!.every(poi => poi.visibility === 'trip' && poi.scope_trip_id === daily!.trip_id && poi.description)).toBe(true);
  expect(loopPois!.every(poi => poi.visibility === 'trip' && poi.scope_trip_id === continuous!.trip_id && poi.description)).toBe(true);
  expect((await fetch(base + '/pois/' + dailyPois![0]!.poi_id)).status).toBe(404);

  const title = 'Мой вариант поездки в Монголию';
  const patch = await fetch(base + '/trips/' + daily!.trip_id, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ trip_revision_id: daily!.trip_revision_id, title }),
  });
  expect(patch.status).toBe(200);
  const removedPoi = dailyPois![0]!;
  const remove = await fetch(base + '/pois/' + removedPoi.poi_id, {
    method: 'DELETE',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ poi_revision_id: removedPoi.poi_revision_id }),
  });
  expect(remove.status).toBe(204);
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = 12');
  }
  finally {
    await travel.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(`/trips/${daily!.trip_id}/draft`, auth)).toMatchObject({ title, days: daily!.days });
  expect(await read(catalogPath)).toEqual(beforeCatalog);
  const afterPersonal = await read<{ items: Trip[] }>(personalPath, auth);
  expect(afterPersonal.items.map(trip => trip.trip_id).sort()).toEqual([...beforePersonal.items.map(trip => trip.trip_id), ...tripIds].sort());
  expect(await Promise.all(tripIds.map(listPois))).toEqual([dailyPois!.slice(1), loopPois]);
}, 120_000);

it('adds friend and public feed examples while keeping existing personal trips', async () => {
  const friendTrip = '9fb65e01-14c7-4787-ab9c-fa3d563e17e4';
  const otherTrip = '0a29de6d-3ed1-4263-a250-9eb64081ddea';
  const personalPath = '/me/trips?collection=created&limit=100';
  const catalogPath = '/catalog/trips?limit=100';
  const beforePersonal = await read(personalPath, auth);
  const beforeCatalog = (await read<{ items: Card[] }>(catalogPath)).items.map(item => item.trip_id);
  const filename = '0013-personal-journeys.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const afterCatalog = (await read<{ items: Card[] }>(catalogPath)).items.map(item => item.trip_id);
  expect(afterCatalog.sort()).toEqual([...beforeCatalog, friendTrip, otherTrip].sort());
  expect(await read(personalPath, auth)).toEqual(beforePersonal);

  const friends = () => read<{ items: { trip?: Trip }[] }>('/feed?audience=friends&limit=50', auth);
  const world = () => read<{ items: { trip?: Trip }[] }>('/feed?audience=world&limit=50', auth);
  const friendPage = await friends();
  const worldPage = await world();
  expect(friendPage.items.map(item => item.trip?.trip_id)).toContain(friendTrip);
  expect(friendPage.items.map(item => item.trip?.trip_id)).not.toContain(otherTrip);
  expect(worldPage.items.map(item => item.trip?.trip_id)).toEqual(expect.arrayContaining([friendTrip, otherTrip]));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await friends()).toEqual(friendPage);
  expect(await world()).toEqual(worldPage);
}, 120_000);

it('adds feed posts, an original completed journey gallery and grouped stories when upgrading and replaying demo data', async () => {
  const journey = feedVersion.journeys[0]!;
  const personalPath = '/me/trips?collection=created&limit=100';
  const catalogPath = '/catalog/trips?limit=100';
  const beforePersonal = await read(personalPath, auth);
  const beforeCatalog = (await read<{ items: Card[] }>(catalogPath)).items.map(item => item.trip_id);
  const mutationHeaders = { ...auth, origin, 'content-type': 'application/json' };
  const manual = await fetch(base + '/feed/posts', {
    method: 'POST',
    headers: mutationHeaders,
    body: JSON.stringify({ text: 'Моя ручная запись до обновления', audience: 'friends', photos: [] }),
  });
  expect(manual.status).toBe(201);
  const manualEntry = await manual.json() as { id: string };

  const filename = '0014-feed.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const catalog = (await read<{ items: Card[] }>(catalogPath)).items.map(item => item.trip_id);
  expect(catalog.sort()).toEqual(beforeCatalog.sort());
  expect(await read('/catalog/trips/' + journey.id)).toMatchObject({ lifecycle: 'completed' });
  expect(await read(personalPath, auth)).toEqual(beforePersonal);

  type Photo = { id: string; url: string };
  type Entry = {
    id: string;
    kind: 'trip' | 'post';
    text: string;
    photos: Photo[];
    trip?: Trip & { completed: boolean; cover_id: string; confirmed_participants: number };
    organizer: { id: string };
    metrics: { comments: number };
  };
  type StoryPage = { items: { organizer: { id: string }; frames: { id: string; media: Photo }[] }[] };
  const feed = async (audience: string) => (await read<{ items: Entry[] }>(
    '/feed?audience=' + audience + '&limit=50', auth,
  )).items;
  const stories = async (audience: string) => read<StoryPage>('/feed/stories?audience=' + audience, auth);
  const friend = feedVersion.feed.posts[0]!;
  const global = feedVersion.feed.posts[1]!;
  const friends = await feed('friends');
  const world = await feed('world');
  expect(friends).toContainEqual(expect.objectContaining({ id: manualEntry.id, text: 'Моя ручная запись до обновления' }));
  const privatePost = friends.find(entry => entry.text === friend.text)!;
  expect(privatePost).toMatchObject({ kind: 'post', organizer: { id: friend.authorId } });
  expect(privatePost.photos).toHaveLength(friend.photos.length);
  expect(world.some(entry => entry.id === privatePost.id || entry.id === manualEntry.id)).toBe(false);
  const worldPost = world[0]!;
  expect(worldPost).toMatchObject({
    kind: 'post',
    text: global.text,
    organizer: { id: global.authorId },
    metrics: { comments: 2 },
  });
  expect(worldPost.photos).toHaveLength(global.photos.length);
  expect(friends.some(entry => entry.id === worldPost.id)).toBe(false);
  const completed = friends.find(entry => entry.trip?.trip_id === journey.id && entry.trip.completed)!;
  expect(completed).toMatchObject({ kind: 'trip', organizer: { id: journey.ownerId }, trip: { title: journey.title, confirmed_participants: 1 } });
  expect(completed.photos).toHaveLength(3);
  expect(completed.photos[0]!.id).toBe(completed.trip?.cover_id);
  for (const [index, asset] of [journey.cover, ...journey.routePhotos.map(photo => photo.asset)].entries()) {
    const image = await fetch(new URL(completed.photos[index]!.url, base), { headers: auth });
    expect(image.status).toBe(200);
    expect(image.headers.get('cache-control')).toBe('private, no-store');
    expect(Buffer.from(await image.arrayBuffer())).toEqual(await readFile(new URL('../../frontend/public/landing/' + asset, import.meta.url)));
  }

  const friendStories = await stories('friends');
  const worldStories = await stories('world');
  expect(friendStories.items.map(item => [item.organizer.id, item.frames.length])).toEqual([[friend.authorId, 2]]);
  expect(worldStories.items.map(item => [item.organizer.id, item.frames.length])).toEqual([[friend.authorId, 2], [global.authorId, 1]]);
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [feedVersion.version]);
  }
  finally {
    await travel.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await feed('friends')).toEqual(friends);
  expect(await feed('world')).toEqual(world);
  expect(await stories('friends')).toEqual(friendStories);
  expect(await stories('world')).toEqual(worldStories);
}, 120_000);

it('adds a real level advancement and preserves milestone IDs on demo replay', async () => {
  const filename = '0015-personal-profile.json';
  const catalog = async () => (await read<{ items: Card[] }>('/catalog/trips?limit=100')).items.map(item => item.trip_id).sort();
  const beforeCatalog = await catalog();
  const feed = async () => (await read<{
    items: { id: string; kind: string; published_at: string; organizer: { id: string }; progress?: { completed?: number } }[];
  }>('/feed?audience=world&limit=50&author=' + account.id, auth)).items.filter(item => item.kind === 'progress' && item.progress?.completed !== undefined);
  const before = await feed();
  expect(before.map(item => item.progress)).toEqual([{ achievement: 'first_trip', level: null, completed: 1 }]);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const after = await feed();
  expect(after.map(item => item.progress)).toEqual([
    { achievement: null, level: 'seeker', completed: 3 },
    { achievement: 'first_trip', level: null, completed: 1 },
  ]);
  expect(after[1]?.id).toBe(before[0]?.id);
  expect(await catalog()).toEqual(beforeCatalog);
  expect(await read('/me/overview', auth)).toMatchObject({ level: { code: 'seeker', completed: 3 } });
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = 15');
  }
  finally {
    await travel.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await feed()).toEqual(after);
}, 120_000);

it('upgrades the demo with one confirmed friendship and keeps the feed cards stable when reapplied', async () => {
  const traveler = travelersVersion.travelers.find(user => user.displayName === 'Тимур Осипов')!;
  const path = '/feed?audience=world&limit=50&author=' + traveler.id;
  const feed = () => read<{ items: { id: string; progress?: { group: string; achievement: string; threshold: number } }[] }>(path, auth);
  const catalog = () => read('/catalog/trips?limit=30');
  const personalTrips = () => read('/trips', auth);
  const before = await Promise.all([catalog(), personalTrips()]);
  expect((await feed()).items.some(item => item.progress?.group === 'friends')).toBe(false);
  const filename = '0016-personal-friends.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const after = await feed();
  expect(after.items.filter(item => item.progress?.group === 'friends')).toMatchObject([
    { progress: { group: 'friends', achievement: 'first_friend', threshold: 1 } },
  ]);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect((await feed()).items.map(item => item.id)).toEqual(after.items.map(item => item.id));
  expect(await Promise.all([catalog(), personalTrips()])).toEqual(before);
}, 120_000);

it('adds one organizer achievement when a demo participant confirms the existing journey', async () => {
  const journey = feedVersion.journeys[0]!;
  const feed = async () => (await read<{
    items: { id: string; audience: string; progress?: { group?: string; achievement?: string } }[];
  }>('/feed?audience=world&limit=50&author=' + journey.ownerId, auth)).items.filter(item => item.progress?.group === 'organizing');
  const catalog = () => read('/catalog/trips?limit=30');
  const personal = () => read('/trips', auth);
  const before = await Promise.all([catalog(), personal()]);
  expect(await feed()).toEqual([]);
  const filename = '0017-personal-profile.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const earned = await feed();
  expect(earned).toMatchObject([{ audience: 'world', progress: { group: 'organizing', achievement: 'guide_1', threshold: 1 } }]);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await feed()).toEqual(earned);
  expect(await Promise.all([catalog(), personal()])).toEqual(before);
}, 120_000);

it('publishes an offline demo journey with readable public POI and retains draft edits when the version resumes', async () => {
  const { id, title, stops, publicPois } = offlineTripVersion.journeys[0]!;
  const filename = '0018-personal-journeys.json';
  const path = '/catalog/trips/' + id;
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect((await fetch(base + path)).status).toBe(404);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const trip = await read<Card & { title: string; publication_id: string; pois: { poi_id: string; name: string; position: { lon: number; lat: number } }[] }>(path);
  expect(trip.title).toBe(title);
  expect(trip.publication_id).toEqual(expect.any(String));
  expect(trip.days.flatMap(day => day.lines.flatMap(line => line.coordinates))).toEqual(
    expect.arrayContaining(stops.map(({ lon, lat }) => [lon, lat])),
  );
  expect(trip.pois).toHaveLength(publicPois.length);
  for (const { name, description, lon, lat } of publicPois) {
    const point = trip.pois.find(item => item.name === name);
    expect(point).toMatchObject({ position: { lon, lat } });
    expect(await read('/pois/' + point!.poi_id)).toMatchObject({ name, description });
    expect(await read('/pois/' + point!.poi_id, auth)).toMatchObject({ visibility: 'global', moderation_status: 'approved' });
  }

  const draftPath = '/trips/' + id + '/draft';
  const before = await read<Trip>(draftPath, auth);
  const patch = await fetch(base + '/trips/' + id, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ trip_revision_id: before.trip_revision_id, title: 'Офлайн-прогулка с правками' }),
  });
  expect(patch.status).toBe(200);
  const edited = await patch.json() as Trip;
  const database = new pg.Client({ connectionString: databases.travelUrl });
  await database.connect();
  try {
    await database.query('SET ROLE tropio_travel_runtime');
    await database.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [offlineTripVersion.version]);
  }
  finally {
    await database.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read<Trip>(draftPath, auth)).toMatchObject({ trip_revision_id: edited.trip_revision_id, title: edited.title });
  expect(await read(path)).toEqual(trip);
}, 120_000);

it('adds a scheduled Tomsk journey and preserves its publication and draft edits when reapplied', async () => {
  const { id, title, timezone, startsInDays } = lifecycleTripVersion.journeys[0]!;
  const filename = '0019-personal-journeys.json';
  const publicPath = '/catalog/trips/' + id;
  const draftPath = '/trips/' + id + '/draft';
  const existingDraftPath = '/trips/' + offlineTripVersion.journeys[0]!.id + '/draft';
  const catalogIds = async () => (await read<{ items: Card[] }>('/catalog/trips?limit=100')).items.map(item => item.trip_id).sort();
  const personalIds = async () => (await read<{ items: Trip[] }>('/me/trips?collection=created&limit=100', auth)).items.map(item => item.trip_id).sort();
  const [catalogBefore, personalBefore, existingDraft] = await Promise.all([
    catalogIds(), personalIds(), read<Trip>(existingDraftPath, auth),
  ]);
  expect((await fetch(base + publicPath)).status).toBe(404);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const trip = await read<Trip & { lifecycle: string; start_date: string; end_date: string }>(publicPath);
  expect(trip).toMatchObject({ title, lifecycle: 'planned', publication_id: expect.any(String) });
  expect(trip.end_date).toBe(trip.start_date);
  const before = await read<Trip & { timezone: string }>(draftPath, auth);
  expect(before.timezone).toBe(timezone);
  const patch = await fetch(base + '/trips/' + id, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ trip_revision_id: before.trip_revision_id, title: 'Уточнил название томской прогулки' }),
  });
  expect(patch.status).toBe(200);
  const edited = await patch.json() as Trip;

  const database = new pg.Client({ connectionString: databases.travelUrl });
  await database.connect();
  try {
    await database.query('SET ROLE tropio_travel_runtime');
    const { rows: [installation] } = await database.query<{ started_at: Date }>(
      'SELECT started_at FROM travel.local_demo_versions WHERE version = $1', [lifecycleTripVersion.version],
    );
    const schedule = async () => (await database.query(
      'SELECT publication_id, starts_at, ends_at FROM travel.automatic_trip_schedule WHERE trip_id = $1', [id],
    )).rows;
    const installedDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(installation!.started_at);
    const millisecondsPerDay = 86_400_000;
    const start = new Date(trip.start_date + 'T00:00:00+07:00');
    expect(start.getTime()).toBe(Date.parse(installedDate + 'T00:00:00+07:00') + startsInDays * millisecondsPerDay);
    const expected = [{ publication_id: trip.publication_id, starts_at: start, ends_at: new Date(start.getTime() + millisecondsPerDay) }];
    expect(await schedule()).toEqual(expected);
    await database.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [lifecycleTripVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await schedule()).toEqual(expected);
  }
  finally {
    await database.end();
  }
  expect(await catalogIds()).toEqual([...catalogBefore, id].sort());
  expect(await personalIds()).toEqual([...personalBefore, id].sort());
  expect(await read(publicPath)).toMatchObject({
    trip_id: id,
    title: trip.title,
    publication_id: trip.publication_id,
    lifecycle: 'planned',
    start_date: trip.start_date,
    end_date: trip.end_date,
  });
  expect(await read<Trip>(draftPath, auth)).toMatchObject({ trip_revision_id: edited.trip_revision_id, title: edited.title });
  expect(await read<Trip>(existingDraftPath, auth)).toEqual(existingDraft);
}, 120_000);

it('publishes the meeting from a new demo journey without replacing earlier trips', async () => {
  const journey = meetingTripVersion.journeys[0]!;
  const filename = '0020-personal-journeys.json';
  const path = '/catalog/trips/' + journey.id;
  const catalog = async () => (await read<{ items: Card[] }>('/catalog/trips?limit=100')).items.map(item => item.trip_id).sort();
  const personal = async () => (await read<{ items: Trip[] }>('/me/trips?collection=created&limit=100', auth)).items.map(item => item.trip_id).sort();
  const [beforeCatalog, beforePersonal] = await Promise.all([catalog(), personal()]);
  expect((await fetch(base + path)).status).toBe(404);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const trip = await read<Trip & { start_date: string; meeting: { at: string; timezone: string } }>(path);
  expect(trip.meeting).toEqual({
    at: new Date(trip.start_date + 'T23:30:00+07:00').toISOString(),
    timezone: journey.timezone,
  });
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(path)).toEqual(trip);
  expect(await catalog()).toEqual([...beforeCatalog, journey.id].sort());
  expect(await personal()).toEqual([...beforePersonal, journey.id].sort());
}, 120_000);

it('adds a published meeting for a confirmed demo traveler and preserves existing data on replay', async () => {
  const journey = reminderTripVersion.journeys[0]!;
  const existingId = meetingTripVersion.journeys[0]!.id;
  const path = '/catalog/trips/' + journey.id;
  const existingPath = '/trips/' + existingId + '/draft';
  const tripList = async (url: string, headers?: Record<string, string>) => (
    await read<{ items: Trip[] }>(url, headers)
  ).items.map(item => item.trip_id).sort();
  const catalog = '/catalog/trips?limit=100';
  const joined = '/me/trips?collection=joined&limit=100';
  const [beforeCatalog, beforeJoined, existingDraft] = await Promise.all([
    tripList(catalog), tripList(joined, auth), read(existingPath, auth),
  ]);
  expect((await fetch(base + path)).status).toBe(404);
  const filename = '0021-personal-journeys.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const trip = await read<Trip & { start_date: string; meeting: { at: string; timezone: string } }>(path);
  expect(trip).toMatchObject({
    trip_id: journey.id,
    meeting: { at: new Date(trip.start_date + 'T08:30:00+07:00').toISOString(), timezone: journey.timezone },
  });
  expect(await read('/catalog/participation?trip_ids=' + journey.id, auth)).toMatchObject({
    viewer_id: account.id,
    joined_trip_ids: [journey.id],
  });
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(path)).toEqual(trip);
  expect(await read(existingPath, auth)).toEqual(existingDraft);
  expect(await tripList(catalog)).toEqual([...beforeCatalog, journey.id].sort());
  expect(await tripList(joined, auth)).toEqual([...beforeJoined, journey.id].sort());
}, 120_000);

it('adds an empty request-based trip for the application email scenario', async () => {
  const trip = applicationEmailTripVersion.journeys[0]!;
  const path = '/catalog/trips/' + trip.id;
  const rosterPath = '/trips/' + trip.id + '/roster';
  const catalog = '/catalog/trips?limit=100';
  const personal = '/me/trips?collection=created&limit=100';
  const existingPath = '/trips/' + meetingTripVersion.journeys[0]!.id + '/draft';
  const tripIds = async (url: string, headers?: Record<string, string>) => (
    await read<{ items: Trip[] }>(url, headers)
  ).items.map(item => item.trip_id).sort();
  const [beforeCatalog, beforePersonal, existingDraft] = await Promise.all([
    tripIds(catalog), tripIds(personal, auth), read(existingPath, auth),
  ]);
  expect((await fetch(base + path)).status).toBe(404);
  const filename = '0022-personal-journeys.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(path)).toMatchObject({ trip_id: trip.id, admission_mode: 'request', organizer: { id: account.id } });
  expect(await read(rosterPath, auth)).toMatchObject({ items: [], can_manage: true, can_accept: true });
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(existingPath, auth)).toEqual(existingDraft);
  expect(await tripIds(catalog)).toEqual([...beforeCatalog, trip.id].sort());
  expect(await tripIds(personal, auth)).toEqual([...beforePersonal, trip.id].sort());
}, 120_000);

it('adds a pending application to the demo inbox and preserves a decision made in the app', async () => {
  const trip = applicationNotificationTripVersion.journeys[0]!;
  const path = '/catalog/trips/' + trip.id;
  const rosterPath = '/trips/' + trip.id + '/roster';
  const catalog = '/catalog/trips?limit=100';
  const personal = '/me/trips?collection=created&limit=100';
  const existingPath = '/trips/' + applicationEmailTripVersion.journeys[0]!.id + '/draft';
  const tripIds = async (url: string, headers?: Record<string, string>) => (
    await read<{ items: Trip[] }>(url, headers)
  ).items.map(item => item.trip_id).sort();
  const [beforeCatalog, beforePersonal, existingDraft] = await Promise.all([
    tripIds(catalog), tripIds(personal, auth), read(existingPath, auth),
  ]);
  expect((await fetch(base + path)).status).toBe(404);
  const filename = '0023-personal-journeys.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(path)).toMatchObject({ trip_id: trip.id, admission_mode: 'request', organizer: { id: account.id } });
  const roster = await read<{ items: { id: string; user_id: string; status: string }[] }>(rosterPath, auth);
  expect(roster.items).toMatchObject([{ user_id: trip.pending[0], status: 'pending' }]);

  const intake = app.get(ApplicationNotificationIntake);
  await intake.run();
  const tripNotifications = async () => (await read<{ items: { trip_id: string; kind: string; read_at: string | null }[] }>(
    '/notifications?include_applications=true&limit=50', auth,
  )).items.filter(item => item.trip_id === trip.id);
  expect(await tripNotifications()).toMatchObject([{ kind: 'trip_application_created', read_at: null }]);
  const decision = await fetch(base + rosterPath + '/' + roster.items[0]!.id, {
    method: 'PUT',
    headers: { ...auth, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'decline' }),
  });
  expect(decision.status).toBe(204);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  await intake.run();
  expect(await read(rosterPath, auth)).toMatchObject({ items: [] });
  expect(await tripNotifications()).toEqual([]);
  expect(await read(existingPath, auth)).toEqual(existingDraft);
  expect(await tripIds(catalog)).toEqual([...beforeCatalog, trip.id].sort());
  expect(await tripIds(personal, auth)).toEqual([...beforePersonal, trip.id].sort());
}, 120_000);

it('adds a confirmed trip and its notification when upgrading demo data', async () => {
  const trip = confirmationNotificationTripVersion.journeys[0]!;
  const path = '/catalog/trips/' + trip.id;
  const existingPath = '/trips/' + applicationNotificationTripVersion.journeys[0]!.id + '/draft';
  const catalog = '/catalog/trips?limit=100';
  const joined = '/me/trips?collection=joined&limit=100';
  const tripIds = async (url: string, headers?: Record<string, string>) => (
    await read<{ items: Trip[] }>(url, headers)
  ).items.map(item => item.trip_id).sort();
  const [beforeCatalog, beforeJoined, existingDraft] = await Promise.all([
    tripIds(catalog), tripIds(joined, auth), read(existingPath, auth),
  ]);
  expect((await fetch(base + path)).status).toBe(404);
  const filename = '0024-personal-journeys.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(path)).toMatchObject({ trip_id: trip.id, admission_mode: 'request', organizer: { id: trip.ownerId } });
  expect(await read('/catalog/participation?trip_ids=' + trip.id, auth)).toMatchObject({
    viewer_id: account.id,
    joined_trip_ids: [trip.id],
  });

  const intake = app.get(ApplicationNotificationIntake);
  type Notification = { id: string; trip_id: string; trip_title: string; kind: string; read_at: string | null };
  const tripNotifications = async () => (await read<{ items: Notification[] }>(
    '/notifications?include_confirmations=true&limit=50', auth,
  )).items.filter(item => item.trip_id === trip.id);
  await intake.run();
  const notifications = await tripNotifications();
  expect(notifications).toMatchObject([{ kind: 'trip_participant_confirmed', trip_title: trip.title, read_at: null }]);
  const notificationId = notifications[0]!.id;
  expect((await fetch(base + '/notifications/' + notificationId + '/read?include_confirmations=true', {
    method: 'PATCH',
    headers: { ...auth, origin, 'content-type': 'application/json' },
    body: '{}',
  })).status).toBe(204);
  const readNotifications = await tripNotifications();
  expect(readNotifications).toMatchObject([{ id: notificationId, read_at: expect.any(String) }]);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  await intake.run();
  expect(await tripNotifications()).toEqual(readNotifications);
  expect(await read(existingPath, auth)).toEqual(existingDraft);
  expect(await tripIds(catalog)).toEqual([...beforeCatalog, trip.id].sort());
  expect(await tripIds(joined, auth)).toEqual([...beforeJoined, trip.id].sort());
}, 120_000);

it('adds a declined application and preserves a later manual application on demo replay', async () => {
  const trip = declineNotificationTripVersion.journeys[0]!;
  const path = '/catalog/trips/' + trip.id;
  const participation = '/catalog/participation?trip_ids=' + trip.id;
  const catalog = '/catalog/trips?limit=100';
  const joined = '/me/trips?collection=joined&limit=100';
  const catalogIds = async () => (await read<{ items: Trip[] }>(catalog)).items.map(item => item.trip_id).sort();
  const [beforeCatalog, beforeJoined] = await Promise.all([catalogIds(), read(joined, auth)]);
  expect((await fetch(base + path)).status).toBe(404);
  const filename = '0025-personal-journeys.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(path)).toMatchObject({ trip_id: trip.id, admission_mode: 'request', organizer: { id: trip.ownerId } });
  expect(await read(participation, auth)).toMatchObject({ viewer_id: account.id, trip_ids: [], joined_trip_ids: [] });

  const intake = app.get(ApplicationNotificationIntake);
  type Notification = { id: string; trip_id: string; trip_title: string; kind: string; read_at: string | null };
  const tripNotifications = async () => (await read<{ items: Notification[] }>(
    '/notifications?include_declines=true&limit=50', auth,
  )).items.filter(item => item.trip_id === trip.id);
  await intake.run();
  const notices = await tripNotifications();
  expect(notices).toMatchObject([{ kind: 'trip_application_declined', trip_title: trip.title, read_at: null }]);

  const request = await fetch(base + '/trips/' + trip.id + '/applications', {
    method: 'POST',
    headers: { ...auth, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ admission_mode: 'request' }),
  });
  expect(request.status).toBe(200);
  expect(await request.json()).toMatchObject({ status: 'pending' });
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  await intake.run();
  expect(await read(participation, auth)).toMatchObject({ trip_ids: [trip.id], joined_trip_ids: [] });
  expect(await tripNotifications()).toEqual(notices);
  expect(await catalogIds()).toEqual([...beforeCatalog, trip.id].sort());
  expect(await read(joined, auth)).toEqual(beforeJoined);
}, 120_000);

it('adds a participant removal and preserves a later manual rejoin on demo replay', async () => {
  const trip = removalNotificationTripVersion.journeys[0]!;
  const path = '/catalog/trips/' + trip.id;
  const participation = '/catalog/participation?trip_ids=' + trip.id;
  const catalogIds = async () => (await read<{ items: Trip[] }>('/catalog/trips?limit=100')).items.map(item => item.trip_id).sort();
  const joinedIds = async () => (await read<{ items: Trip[] }>('/me/trips?collection=joined&limit=100', auth)).items.map(item => item.trip_id).sort();
  const [beforeCatalog, beforeJoined] = await Promise.all([catalogIds(), joinedIds()]);
  expect((await fetch(base + path)).status).toBe(404);
  const filename = '0026-personal-journeys.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(path)).toMatchObject({ trip_id: trip.id, admission_mode: 'open', organizer: { id: trip.ownerId } });
  expect(await read(participation, auth)).toMatchObject({ viewer_id: account.id, trip_ids: [], joined_trip_ids: [] });
  expect(await joinedIds()).toEqual(beforeJoined);

  const intake = app.get(ApplicationNotificationIntake);
  type Notification = { id: string; trip_id: string; trip_title: string; kind: string; read_at: string | null };
  const tripNotifications = async () => (await read<{ items: Notification[] }>(
    '/notifications?include_removals=true&limit=50', auth,
  )).items.filter(item => item.trip_id === trip.id);
  await intake.run();
  const notices = await tripNotifications();
  expect(notices).toMatchObject([{ kind: 'trip_participant_removed', trip_title: trip.title, read_at: null }]);

  const request = await fetch(base + '/trips/' + trip.id + '/applications', {
    method: 'POST',
    headers: { ...auth, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ admission_mode: 'open' }),
  });
  expect(request.status).toBe(200);
  expect(await request.json()).toMatchObject({ status: 'joined' });
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  await intake.run();
  expect(await read(participation, auth)).toMatchObject({ trip_ids: [], joined_trip_ids: [trip.id] });
  expect(await tripNotifications()).toEqual(notices);
  expect(await catalogIds()).toEqual([...beforeCatalog, trip.id].sort());
  expect(await joinedIds()).toEqual([...beforeJoined, trip.id].sort());
}, 120_000);

it('upgrades to addressed invitations with two friendship periods and preserves manual changes on resume', async () => {
  const { journeys, friendInvitations } = friendInvitationVersion;
  const [original, renewed] = friendInvitations.periods;
  const request = journeys.find(trip => trip.ownerId === account.id)!;
  const open = journeys.find(trip => trip.id === original!.tripIds[0])!;
  const full = journeys.find(trip => trip.id !== open.id && renewed!.tripIds.includes(trip.id))!;
  const organizer = friendInvitations.travelers.find(user => user.id === friendInvitations.senderId)!;
  const oldDraft = '/trips/' + invitationsVersion.journeys[0]!.id + '/draft';
  const listIds = async (path: string, headers?: typeof auth) => (await read<{ items: Trip[] }>(path, headers)).items.map(item => item.trip_id).sort();
  const catalogIds = () => listIds('/catalog/trips?limit=100');
  const personalIds = () => listIds('/me/trips?limit=100', auth);
  const [beforeCatalog, beforePersonal, unchangedDraft] = await Promise.all([catalogIds(), personalIds(), read(oldDraft, auth)]);
  const ids = journeys.map(trip => trip.id);
  for (const id of ids) {
    expect((await fetch(`${base}/catalog/trips/${id}`)).status).toBe(404);
  }

  const filename = '0027-friend-invitations.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await catalogIds()).toEqual([...beforeCatalog, ...ids].sort());
  expect(await personalIds()).toEqual([...beforePersonal, request.id].sort());
  expect(await read(oldDraft, auth)).toEqual(unchangedDraft);
  for (const trip of journeys) {
    expect(await read(`/catalog/trips/${trip.id}`)).toMatchObject({
      admission_mode: trip.admissionMode,
      organizer: { id: trip.ownerId },
      free_capacity: trip.freeCapacity,
      confirmed_participants: trip.confirmed?.length ?? 0,
    });
  }
  const organizerAuth = await session({ ...organizer, password: account.password });
  expect(await listIds('/me/trips?collection=created&limit=100', organizerAuth)).toEqual([full.id, open.id].sort());

  const social = app.get(SocialDatabase);
  const periods = () => social.transaction(async client => (await client.query<{ id: string; ended_at: Date | null }>(
    `SELECT id, ended_at FROM social.friendships WHERE (first_user_id, second_user_id) =
      (least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid)) ORDER BY confirmed_at, id`,
    [organizer.id, account.id],
  )).rows);
  expect(await periods()).toEqual([
    { id: original!.friendshipId, ended_at: expect.any(Date) },
    { id: renewed!.friendshipId, ended_at: null },
  ]);
  const travel = app.get(TripFriendInvitations);
  const facts = (await travel.pendingFacts()).filter(fact => ids.includes(fact.trip_id));
  expect(facts).toHaveLength(3);
  expect(facts.map(fact => fact.trip_id).sort()).toEqual([open.id, open.id, full.id].sort());

  type Notice = { id: string; kind: string; trip_id: string; invitation_id: string; read_at: string | null };
  const notices = async () => (await read<{ items: Notice[] }>('/notifications?include_friend_invitations=true&limit=50', auth))
    .items.filter(item => ids.includes(item.trip_id));
  const intake = app.get(ApplicationNotificationIntake);
  await intake.run();
  const delivered = await notices();
  expect(delivered).toHaveLength(2);
  const openNotice = delivered.find(item => item.trip_id === open.id)!;
  const fullNotice = delivered.find(item => item.trip_id === full.id)!;
  expect(delivered).toEqual(expect.arrayContaining([
    expect.objectContaining({ kind: 'trip_friend_invitation', trip_id: open.id, read_at: null }),
    expect.objectContaining({ kind: 'trip_friend_invitation', trip_id: full.id, read_at: null }),
  ]));
  const closed = facts.find(fact => fact.trip_id === open.id && fact.invitation_id !== openNotice.invitation_id)!;
  const invitationPath = (id: string) => '/trip-friend-invitations/' + id;
  expect((await fetch(base + invitationPath(closed.invitation_id), { headers: auth })).status).toBe(404);
  expect(await read(invitationPath(openNotice.invitation_id), auth)).toMatchObject({
    admission_mode: 'open',
    available_seats: open.freeCapacity,
    allowed_actions: ['accept', 'decline'],
  });
  expect(await read(invitationPath(fullNotice.invitation_id), auth)).toMatchObject({
    admission_mode: 'open',
    available_seats: 0,
    allowed_actions: ['decline'],
  });

  const command = (method: 'POST' | 'PATCH', path: string, headers: typeof auth, body: object) => fetch(base + path, {
    method,
    headers: {
      ...headers,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify(body),
  });
  const markRead = '/notifications/' + openNotice.id + '/read?' + new URLSearchParams({
    include_friend_invitations: 'true',
    expected_invitation_id: openNotice.invitation_id,
  });
  expect((await command('PATCH', markRead, auth, {})).status).toBe(204);
  const recorded = await notices();
  expect(recorded).toContainEqual({ ...openNotice, read_at: expect.any(String) });
  const retryFacts = vi.spyOn(travel, 'pendingFacts').mockResolvedValueOnce(facts);
  try {
    await intake.run();
  }
  finally {
    retryFacts.mockRestore();
  }
  expect(await notices()).toEqual(recorded);

  const requestPath = '/trips/' + request.id;
  const candidates = await read<{ items: { user: { id: string }; candidate_version: string; status: string }[] }>(
    requestPath + '/friend-invitation-candidates', auth,
  );
  const candidate = candidates.items.find(item => item.user.id === organizer.id)!;
  expect(candidate.status).toBe('available');
  const created = await command('POST', requestPath + '/friend-invitations', auth, {
    recipient_user_id: organizer.id,
    candidate_version: candidate.candidate_version,
  });
  expect(created.status).toBe(200);
  const { invitation_id } = await created.json() as { invitation_id: string };
  expect(await read(invitationPath(invitation_id), organizerAuth)).toMatchObject({
    admission_mode: 'request',
    allowed_actions: ['apply', 'decline'],
  });
  const applied = await command('POST', invitationPath(invitation_id) + '/response', organizerAuth, { action: 'apply' });
  expect(applied.status).toBe(200);
  expect(await applied.json()).toMatchObject({ status: 'accepted', result_status: 'pending' });
  const joined = await command('POST', invitationPath(openNotice.invitation_id) + '/response', auth, { action: 'accept' });
  expect(joined.status).toBe(200);
  expect(await joined.json()).toMatchObject({ status: 'accepted', result_status: 'joined' });
  expect((await command('POST', invitationPath(fullNotice.invitation_id) + '/response', auth, { action: 'accept' })).status).toBe(409);
  expect(await personalIds()).toEqual([...beforePersonal, request.id, open.id].sort());

  const draft = await read<Trip>(requestPath + '/draft', auth);
  const title = 'Уточнённая вручную поездка';
  const edited = await command('PATCH', requestPath, auth, { trip_revision_id: draft.trip_revision_id, title });
  expect(edited.status).toBe(200);
  const name = 'Уточнённое имя организатора';
  expect((await command('PATCH', '/me', organizerAuth, { display_name: name })).status).toBe(200);
  await app.get(SocialFriendships).endFriendship(account.id, renewed!.friendshipId);
  const interrupted = new pg.Client({ connectionString: databases.travelUrl });
  await interrupted.connect();
  try {
    await interrupted.query('SET ROLE tropio_travel_runtime');
    await interrupted.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [friendInvitationVersion.version]);
  }
  finally {
    await interrupted.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await periods()).toEqual([
    { id: original!.friendshipId, ended_at: expect.any(Date) },
    { id: renewed!.friendshipId, ended_at: expect.any(Date) },
  ]);
  expect(await read(requestPath + '/draft', auth)).toMatchObject({ title });
  expect(await read('/users/' + organizer.id)).toMatchObject({ display_name: name });
  expect(await read(oldDraft, auth)).toEqual(unchangedDraft);
  expect(await catalogIds()).toEqual([...beforeCatalog, ...ids].sort());
  expect(await personalIds()).toEqual([...beforePersonal, request.id, open.id].sort());
  expect((await travel.pendingFacts()).filter(fact => ids.includes(fact.trip_id))).toMatchObject([{ invitation_id }]);
  await intake.run();
  expect(await notices()).toEqual([]);
}, 120_000);

it('adds a public completion example without changing existing demo trips or recreating its progress on resume', async () => {
  const { journeys: [journey], completions: [completion] } = completionVisibilityVersion;
  const organizer = friendInvitationVersion.friendInvitations.travelers.find(user => user.id === journey!.ownerId)!;
  const participant = friendInvitationVersion.friendInvitations.travelers.find(user => user.id === completion!.participantId)!;
  const ownerAuth = await session({ ...organizer, password: account.password });
  const participantAuth = await session({ ...participant, password: account.password });
  const list = async (path: string, headers?: typeof auth) => (await read<{ items: Trip[] }>(path, headers)).items.map(item => item.trip_id).sort();
  const catalog = () => list('/catalog/trips?limit=100');
  const personal = () => list('/me/trips?limit=100', auth);
  const created = () => list('/me/trips?collection=created&limit=100', ownerAuth);
  const joined = () => list('/me/trips?collection=participation&limit=100', participantAuth);
  const before = await Promise.all([catalog(), personal(), created(), joined()]);
  const filename = '0028-personal-profile.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const id = journey!.id;
  const expectedLists = [before[0], before[1], [...before[2]!, id].sort(), [...before[3]!, id].sort()];
  expect(await Promise.all([catalog(), personal(), created(), joined()])).toEqual(expectedLists);
  expect(await read('/catalog/trips/' + id)).toMatchObject({ lifecycle: 'completed' });
  type Progress = { id: string; published_at: string; audience: string; progress?: { achievement: string } };
  const cards = async (author: string, achievement: string) => (await read<{ items: Progress[] }>(
    `/feed?audience=world&limit=50&author=${author}`, auth,
  )).items.filter(item => item.progress?.achievement === achievement);
  const earned = () => Promise.all([cards(organizer.id, 'guide_1'), cards(participant.id, 'first_trip')]);
  const visible = await earned();
  expect(visible).toMatchObject([
    [{ id: expect.any(String), audience: 'world', progress: { achievement: 'guide_1' } }],
    [{ id: expect.any(String), audience: 'world', progress: { achievement: 'first_trip' } }],
  ]);

  const path = '/trips/' + id;
  const draft = await read<Trip>(path + '/draft', ownerAuth);
  const title = 'Лесной маршрут с личной пометкой';
  expect((await fetch(base + path, {
    method: 'PATCH',
    headers: {
      ...ownerAuth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ trip_revision_id: draft.trip_revision_id, title }),
  })).status).toBe(200);

  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    const facts = async () => (await travel.query(`SELECT id, confirmed_at::text, source_scope, source_publication_id
      FROM travel.trip_completions WHERE trip_id = $1`, [id])).rows;
    const recorded = await facts();
    expect(recorded).toMatchObject([{ id: visible[1]![0]!.id, source_scope: 'published', source_publication_id: draft.publication_id }]);
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [completionVisibilityVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await facts()).toEqual(recorded);
  }
  finally {
    await travel.end();
  }
  expect(await read<Trip>(path + '/draft', ownerAuth)).toMatchObject({ title });
  expect(await earned()).toEqual(visible);
  expect(await Promise.all([catalog(), personal(), created(), joined()])).toEqual(expectedLists);
}, 120_000);

it('adds a public bio and a full album without changing the viewer’s personal trips', async () => {
  const { userId, bio } = populatedProfileVersion.bios[0]!;
  const publicProfile = () => read('/me/visiting/' + userId, auth);
  const catalog = async () => (await read<{ items: Trip[] }>('/catalog/trips?limit=100')).items.map(trip => trip.trip_id).sort();
  const personal = () => read('/me/trips?limit=100', auth);
  const [beforeCatalog, beforePersonal] = await Promise.all([catalog(), personal()]);
  const filename = '0029-personal-profile.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await catalog()).toEqual(beforeCatalog);
  expect(await read('/catalog/trips/' + populatedProfileVersion.journeys[0]!.id)).toMatchObject({ lifecycle: 'completed' });
  expect(await personal()).toEqual(beforePersonal);
  expect(await publicProfile()).toMatchObject({
    profile: { id: userId, bio },
    overview: {
      level: { code: 'pro', completed: 50, next_at: 100 },
      achievements: expect.arrayContaining([{
        group: 'travel',
        progress: 50,
        earned: [
          { code: 'first_trip', threshold: 1 }, { code: 'on_the_road_1', threshold: 10 },
          { code: 'on_the_road_2', threshold: 25 }, { code: 'on_the_road_3', threshold: 50 },
        ],
        next: { code: 'on_the_road_4', threshold: 100 },
      }]),
    },
  });

  const identity = new pg.Client({ connectionString: databases.identityUrl });
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await Promise.all([identity.connect(), travel.connect()]);
  try {
    const changedBio = 'Добавила описание своего любимого маршрута';
    await identity.query('UPDATE identity.users SET bio = $2, updated_at = clock_timestamp() WHERE id = $1', [userId, changedBio]);
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [populatedProfileVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await publicProfile()).toMatchObject({ profile: { bio: changedBio }, overview: { level: { completed: 50 } } });
    expect(await catalog()).toEqual(beforeCatalog);

    await identity.query('UPDATE identity.users SET bio = $2, updated_at = clock_timestamp() WHERE id = $1', [userId, bio]);
    await identity.query(`UPDATE identity.user_preferences SET privacy_settings = privacy_settings - 'bio' WHERE user_id = $1`, [userId]);
    const profiles = app!.get(IdentityService);
    await profiles.setInitialPublicBio(userId, bio, new Date());
    expect(await publicProfile()).toMatchObject({ profile: { bio: null } });
    expect((await profiles.getVisitingProfile(userId, 'owner')).profile.bio).toBe(bio);
  }
  finally {
    await Promise.all([identity.end(), travel.end()]);
  }
}, 120_000);

it('seeds three chat scenarios through Travel and Messaging while preserving manual activity on replay', async () => {
  const [activeTrip, completedTrip] = chatScenariosVersion.journeys;
  const [activeExample, completedExample, directExample] = chatScenariosVersion.chats.conversations;
  const [organizer, peer] = chatScenariosVersion.chats.travelers;
  const outsider = friendInvitationVersion.friendInvitations.travelers[1]!;
  const before = await read<{ items: unknown[] }>('/conversations', auth);
  expect(before.items).toEqual([]);
  const filename = '0030-chat-scenarios.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  const unavailableMessaging = new URL(databases.messagingUrl);
  unavailableMessaging.pathname = '/unavailable_demo_' + randomUUID().replaceAll('-', '');
  await expect(applyLocalDemoData({ ...databases, messagingUrl: unavailableMessaging.href }, fixtureDirectory)).rejects.toThrow();
  expect(await read('/catalog/trips/' + activeTrip!.id)).toMatchObject({
    title: activeTrip!.title,
    confirmed_participants: 2,
    start_date: null,
    lifecycle: 'planned',
  });
  expect(await read<{ items: unknown[] }>('/conversations', auth)).toMatchObject({ items: [] });
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  type Chat = {
    id: string;
    trip_id: string | null;
    peer_id: string | null;
    trip_cover_id: string | null;
    can_send: boolean;
    read_position: string | null;
  };
  type History = { items: { id: string; text: string; position: string; sender_id: string }[]; read_position: string | null };
  const list = async (headers = auth) => (await read<{ items: Chat[] }>('/conversations', headers)).items;
  const chats = await list();
  expect(chats).toHaveLength(3);
  const active = chats.find(chat => chat.trip_id === activeTrip!.id)!;
  const completed = chats.find(chat => chat.trip_id === completedTrip!.id)!;
  const direct = chats.find(chat => chat.peer_id === peer!.id)!;
  expect(active).toMatchObject({
    kind: 'trip',
    trip_title: activeTrip!.title,
    trip_cover_id: expect.any(String),
    can_send: true,
  });
  expect(completed).toMatchObject({
    kind: 'trip',
    trip_title: completedTrip!.title,
    trip_cover_id: expect.any(String),
    can_send: false,
  });
  expect(direct).toMatchObject({
    kind: 'direct',
    peer: { display_name: peer!.displayName },
    trip_cover_id: null,
    can_send: false,
  });
  const history = (chat: Chat, headers = auth) => read<History>('/conversations/' + chat.id + '/messages', headers);
  for (const [chat, example] of [[active, activeExample!], [completed, completedExample!], [direct, directExample!]] as const) {
    expect((await history(chat)).items.map(item => ({ authorId: item.sender_id, text: item.text }))).toEqual(example.messages.toReversed());
  }
  const count = (headers = auth) => read<{ unread_count: number }>('/conversations/unread-count', headers);
  expect(await count()).toEqual({ unread_count: 5 });
  expect(await read('/catalog/trips/' + activeTrip!.id)).toMatchObject({ confirmed_participants: 2, organizer: { id: organizer!.id } });
  expect(await read('/catalog/trips/' + completedTrip!.id)).toMatchObject({ lifecycle: 'completed', confirmed_participants: 1 });
  const cover = await fetch(base + '/conversations/' + active.id + '/cover/' + active.trip_cover_id, { headers: auth });
  expect(cover.status).toBe(200);
  expect(cover.headers.get('content-type')).toBe('image/webp');
  await cover.arrayBuffer();

  const outsiderAuth = await session({ ...outsider, password: account.password });
  expect(await list(outsiderAuth)).toEqual([]);
  expect(await count(outsiderAuth)).toEqual({ unread_count: 0 });
  for (const chat of chats) {
    const inaccessible = await fetch(base + '/conversations/' + chat.id + '/messages', { headers: outsiderAuth });
    expect(inaccessible.status).toBe(404);
  }
  const write = (chat: Chat, method: 'PUT' | 'POST', suffix: 'read' | 'messages', body: object) => fetch(
    base + '/conversations/' + chat.id + '/' + suffix, {
      method,
      headers: { ...auth, origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  const manual = { client_message_id: randomUUID(), text: 'Уточню место встречи накануне.' };
  for (const readOnly of [completed, direct]) {
    expect((await write(readOnly, 'POST', 'messages', manual)).status).toBe(403);
  }
  const first = (await history(active)).items.at(-1)!;
  expect((await write(active, 'PUT', 'read', { through_message_id: first.id })).status).toBe(200);
  const sent = await write(active, 'POST', 'messages', manual);
  expect(sent.status).toBe(200);
  const beforeReplay = await Promise.all(chats.map(chat => history(chat)));
  expect(beforeReplay.find(result => result.items[0]?.text === manual.text)).toMatchObject({ read_position: first.position });

  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [chatScenariosVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  }
  finally {
    await travel.end();
  }
  expect((await list()).map(chat => chat.id).sort()).toEqual(chats.map(chat => chat.id).sort());
  expect(await Promise.all(chats.map(chat => history(chat)))).toEqual(beforeReplay);
  expect(await count()).toEqual({ unread_count: 4 });
  expect(pushSender).not.toHaveBeenCalled();
  expect(chatEmailSender).not.toHaveBeenCalled();
}, 120_000);

it('adds a searchable message beyond the first history page and preserves history on replay', async () => {
  type Chat = { id: string; trip_id: string | null };
  type Message = { id: string; sender_id: string; text: string; position: string };
  type History = { items: Message[]; next_cursor: string | null; read_position: string | null };
  const [trip] = chatSearchScenariosVersion.journeys;
  const [example] = chatSearchScenariosVersion.chats.conversations;
  const list = async () => (await read<{ items: Chat[] }>('/conversations', auth)).items;
  const previous = await list();
  const filename = '0031-chat-search-scenarios.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const current = await list();
  const active = current.find(chat => chat.trip_id === trip!.id)!;
  expect(current.filter(chat => chat.trip_id !== trip!.id).map(chat => chat.id)).toEqual(previous.map(chat => chat.id));
  expect(active).toMatchObject({ kind: 'trip', trip_title: trip!.title, can_send: true });
  const path = `/conversations/${active.id}/messages`;
  const loadPages = async () => {
    const first = await read<History>(path, auth);
    expect(first.items).toHaveLength(50);
    expect(first.next_cursor).toEqual(expect.any(String));
    const older = await read<History>(`${path}?cursor=${encodeURIComponent(first.next_cursor!)}`, auth);
    expect(older.next_cursor).toBeNull();
    return { latest: first.items, older: older.items, readPosition: older.read_position };
  };
  const seeded = await loadPages();
  const oldest = seeded.older.at(-1)!;
  expect(oldest).toMatchObject({ text: expect.stringContaining('ориентир %_') });
  expect(seeded.latest.some(message => message.text.includes('ориентир %_'))).toBe(false);
  expect([...seeded.latest, ...seeded.older].map(item => ({ authorId: item.sender_id, text: item.text }))).toEqual(example!.messages.toReversed());

  const headers = { ...auth, origin, 'content-type': 'application/json' };
  expect((await fetch(base + `/conversations/${active.id}/read`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ through_message_id: oldest.id }),
  })).status).toBe(200);
  const manual = { client_message_id: randomUUID(), text: 'Увидимся на следующей прогулке.' };
  expect((await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(manual) })).status).toBe(200);
  const beforeReplay = await loadPages();
  expect(beforeReplay.readPosition).toBe(oldest.position);
  expect(beforeReplay.latest[0]?.text).toBe(manual.text);

  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [chatSearchScenariosVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  }
  finally {
    await travel.end();
  }
  expect(await loadPages()).toEqual(beforeReplay);
  expect(await list()).toHaveLength(previous.length + 1);
}, 120_000);

it('adds quotes and reactions without resetting newer choices or adding duplicate messages', async () => {
  const [trip] = chatInteractionsVersion.journeys;
  const filename = '0032-chat-interactions-scenarios.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const { items: chats } = await read<{ items: { id: string; trip_id: string | null }[] }>('/conversations', auth);
  const chat = chats.find(item => item.trip_id === trip!.id)!;
  const path = '/conversations/' + chat.id;
  type DemoMessage = { id: string; sender_id: string; text: string; reply_to?: { message_id: string; sender_id: string; text: string } };
  const history = () => read<{ items: DemoMessage[] }>(path + '/messages', auth);
  const before = await history();
  const first = before.items.at(-1)!;
  expect(before.items).toHaveLength(4);
  expect(before.items[1]?.reply_to).toEqual({ message_id: first.id, sender_id: first.sender_id, text: first.text });
  const reactions = () => read(path + '/reactions?message_ids=' + first.id, auth);
  expect(await reactions()).toEqual({ items: [{ message_id: first.id, own_emoji: '👍', items: [{ emoji: '👍', count: 2 }] }] });

  expect((await fetch(base + path + '/messages/' + first.id + '/reaction', {
    method: 'PUT',
    headers: { ...auth, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ emoji: '❤️' }),
  })).status).toBe(200);
  const manual = await reactions();
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [chatInteractionsVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  }
  finally {
    await travel.end();
  }
  expect(await history()).toEqual(before);
  expect(await reactions()).toEqual(manual);
}, 120_000);

it('adds playable recordings over an existing demo and preserves playback state on replay', async () => {
  const [trip] = chatRecordingVersion.journeys;
  const filename = '0033-chat-recording-scenarios.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const { items: chats } = await read<{ items: { id: string; trip_id: string | null }[] }>('/conversations', auth);
  const chat = chats.find(item => item.trip_id === trip!.id)!;
  const path = '/conversations/' + chat.id + '/messages';
  type Recording = { id: string; media?: { id: string; kind: string; listened?: boolean }; reply_to?: { text: string } };
  const history = async () => (await read<{ items: Recording[] }>(path, auth)).items;
  const first = await history();
  const [reply, video, voice] = first;
  expect(first).toHaveLength(4);
  expect(reply?.reply_to?.text).toBe('Голосовое сообщение');
  for (const [message, kind, mime] of [[video, 'video', 'video/mp4'], [voice, 'voice', 'audio/mp4']] as const) {
    expect(message?.media?.kind).toBe(kind);
    const response = await fetch(base + path + '/' + message!.id + '/media/' + message!.media!.id, {
      headers: { ...auth, range: 'bytes=0-31' },
    });
    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe(mime);
    expect(await response.arrayBuffer()).toHaveProperty('byteLength', 32);
  }
  const listened = await fetch(base + path + '/' + voice!.id + '/listened', {
    method: 'PUT',
    headers: { ...auth, origin, 'content-type': 'application/json' },
    body: '{}',
  });
  expect(listened.status).toBe(200);
  const before = await history();
  expect(before[2]?.media?.listened).toBe(true);

  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [chatRecordingVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  }
  finally {
    await travel.end();
  }
  expect(await history()).toEqual(before);
}, 120_000);

it('adds ordered downloadable attachments, a point and filename search to an existing demo', async () => {
  const [trip] = chatAttachmentVersion.journeys;
  const filename = '0034-chat-attachment-scenarios.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const { items: chats } = await read<{ items: { id: string; trip_id: string | null }[] }>('/conversations', auth);
  const chat = chats.find(item => item.trip_id === trip!.id)!;
  const path = '/conversations/' + chat.id + '/messages';
  type AttachmentMessage = {
    id: string;
    location?: { latitude: number; longitude: number };
    attachments?: { id: string; kind: string; name: string }[];
  };
  const history = () => read<{ items: AttachmentMessage[] }>(path, auth);
  const before = await history();
  const [reply, point, mixed] = before.items;
  expect(reply).toBeDefined();
  expect(point?.location).toEqual({ latitude: 56.46904, longitude: 84.94927 });
  expect(mixed?.attachments?.map(file => file.kind)).toEqual(['photo', 'pdf', 'video']);
  const pdf = mixed!.attachments![1]!;
  const download = await fetch(base + path + '/' + mixed!.id + '/attachments/' + pdf.id, { headers: auth });
  expect(download.status).toBe(200);
  expect(download.headers.get('content-disposition')).toContain('attachment;');
  expect(download.headers.get('cache-control')).toContain('private');
  expect((await download.text()).startsWith('%PDF-')).toBe(true);

  async function search(q: string, attachment_kind: string) {
    const response = await fetch(base + path + '/search', {
      method: 'POST',
      headers: { ...auth, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ q, attachment_kind }),
    });
    expect(response.status).toBe(200);
    return response.json();
  }
  expect(await search('план', 'pdf')).toMatchObject({ total_count: 1, items: [{ id: mixed!.id }] });
  expect(await search('роще', 'pdf')).toMatchObject({ total_count: 0, items: [] });
  expect(await search('', 'location')).toMatchObject({ total_count: 1, items: [{ id: point!.id }] });

  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [chatAttachmentVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  }
  finally {
    await travel.end();
  }
  expect(await history()).toEqual(before);
}, 120_000);

it('adds distinct message receipts to an existing demo and preserves later reads on replay', async () => {
  const [trip] = chatReceiptVersion.journeys;
  const [organizer] = chatInteractionsVersion.chats.travelers;
  const [reader] = chatScenariosVersion.chats.travelers;
  const ids = async (path: string) => (await read<{ items: { trip_id: string }[] }>(path, auth)).items.map(item => item.trip_id).sort();
  const catalog = '/catalog/trips?limit=100';
  const joined = '/me/trips?collection=joined&limit=100';
  const created = '/me/trips?collection=created&limit=100';
  const [catalogBefore, joinedBefore, createdBefore] = await Promise.all([ids(catalog), ids(joined), ids(created)]);
  const filename = '0035-chat-receipt-scenarios.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await Promise.all([ids(catalog), ids(joined), ids(created)])).toEqual([
    [...catalogBefore, trip!.id].sort(), [...joinedBefore, trip!.id].sort(), createdBefore,
  ]);

  const { items: chats } = await read<{ items: { id: string; trip_id: string | null }[] }>('/conversations', auth);
  const chat = chats.find(item => item.trip_id === trip!.id)!;
  const path = '/conversations/' + chat.id;
  type Reader = { user_id: string; identity: { display_name: string } | null; read_at: string | null };
  type History = { items: { id: string; receipt_status?: string }[] };
  const history = (headers = auth) => read<History>(path + '/messages', headers);
  const before = await history();
  expect(before.items.map(item => item.receipt_status)).toEqual(['sent', 'delivered', 'read', undefined]);
  const firstRead = before.items[2]!;
  const readersPath = path + '/messages/' + firstRead.id + '/readers';
  const readers = () => read<{ recipient_count: number; read_count: number; items: Reader[]; next_cursor: string | null }>(readersPath, auth);
  const initial = await readers();
  expect(initial).toMatchObject({
    recipient_count: 2,
    read_count: 1,
    items: [{ user_id: organizer!.id, identity: { display_name: organizer!.displayName }, read_at: expect.any(String) }],
    next_cursor: null,
  });

  const readerAuth = await session({ ...reader!, password: account.password });
  expect((await history(readerAuth)).items.find(item => item.id === firstRead.id)).not.toHaveProperty('receipt_status');
  const readThrough = await fetch(base + path + '/read', {
    method: 'PUT',
    headers: { ...readerAuth, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ through_message_id: firstRead.id }),
  });
  expect(readThrough.status).toBe(200);
  const advanced = await readers();
  expect(advanced).toMatchObject({
    recipient_count: 2,
    read_count: 2,
    items: [initial.items[0]!, { user_id: reader!.id, identity: { display_name: reader!.displayName }, read_at: expect.any(String) }],
    next_cursor: null,
  });

  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [chatReceiptVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  }
  finally {
    await travel.end();
  }
  expect(await history()).toEqual(before);
  expect(await readers()).toEqual(advanced);
}, 120_000);

it('adds a comment report to local demo data and preserves the snapshot and manual edits on retry', async () => {
  const [demoPost] = moderationVersion.feed.posts;
  const [demoComment] = demoPost!.comments;
  const catalog = () => read('/catalog/trips?limit=100');
  const personal = () => read('/me/trips?collection=joined&limit=100', auth);
  const before = await Promise.all([catalog(), personal()]);
  const filename = '0036-feed.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await Promise.all([catalog(), personal()])).toEqual(before);
  const author = [versionOne.organizer, ...travelersVersion.travelers].find(user => user.id === demoComment!.authorId)!;
  await ensureLocalDemoAccount(databases.identityUrl, { ...author, password: account.password });
  const authorAuth = await session({ ...author, password: account.password });
  const client = new pg.Client({ connectionString: databases.socialUrl });
  const report = async () => (await client.query<{ id: string; entry_id: string; comment_id: string }>(
    `SELECT r.id, c.entry_id, r.comment_id, r.comment_text, r.reason FROM social.feed_comment_reports r
     JOIN social.feed_comments c ON c.id = r.comment_id WHERE r.reason = $1`, [demoComment!.report!.reason],
  )).rows;
  await client.connect();
  try {
    await client.query('SET ROLE tropio_social_runtime');
    const records = await report();
    expect(records).toEqual([expect.objectContaining({ comment_text: demoComment!.text, reason: demoComment!.report!.reason })]);
    const comment = records[0]!;
    const edit = 'Уточню: встречаемся у остановки.';
    const path = `/feed/entries/post/${comment.entry_id}/comments`;
    const response = await fetch(`${base}${path}/${comment.comment_id}`, {
      method: 'PATCH',
      headers: { ...authorAuth, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ text: edit }),
    });
    expect(response.status).toBe(200);
    const travel = new pg.Client({ connectionString: databases.travelUrl });
    await travel.connect();
    try {
      await travel.query('SET ROLE tropio_travel_runtime');
      await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [moderationVersion.version]);
      expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    }
    finally {
      await travel.end();
    }
    expect(await report()).toEqual(records);
    const { items } = await read<{ items: { id: string; text: string }[] }>(path, auth);
    expect(items).toContainEqual(expect.objectContaining({ id: comment.comment_id, text: edit }));
  }
  finally {
    await client.end();
  }
}, 120_000);

it('adds entry reports to local demo data while preserving catalog, personal trips and later edits', async () => {
  const [photo, text] = entryModerationVersion.feed.posts;
  const readers = () => Promise.all([
    read('/catalog/trips?limit=100'),
    read('/me/trips?collection=joined&limit=100', auth),
  ]);
  const before = await readers();
  const filename = '0037-feed.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await readers()).toEqual(before);
  const author = [versionOne.organizer, ...travelersVersion.travelers].find(user => user.id === photo!.authorId)!;
  await ensureLocalDemoAccount(databases.identityUrl, { ...author, password: account.password });
  const authorAuth = await session({ ...author, password: account.password });
  const social = new pg.Client({ connectionString: databases.socialUrl });
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await Promise.all([social.connect(), travel.connect()]);
  try {
    await social.query('SET ROLE tropio_social_runtime');
    await travel.query('SET ROLE tropio_travel_runtime');
    const records = async () => (await social.query<{
      id: string;
      entry_id: string;
      reason: string;
      snapshot: { text: string | null; caption: string | null };
    }>(
      'SELECT id, entry_id, reason, snapshot FROM social.feed_reports WHERE reason = ANY($1) ORDER BY id',
      [[photo!.report.reason, text!.report.reason]],
    )).rows;
    const saved = await records();
    expect(saved).toHaveLength(2);
    expect(saved).toEqual(expect.arrayContaining([
      expect.objectContaining({ reason: photo!.report.reason, snapshot: { text: null, caption: photo!.text } }),
      expect.objectContaining({ reason: text!.report.reason, snapshot: { text: text!.text, caption: null } }),
    ]));
    const { entry_id: entryId } = saved.find(report => report.reason === photo!.report.reason)!;
    const edit = 'Уточнили время сбора у входа.';
    const response = await fetch(`${base}/feed/posts/${entryId}`, {
      method: 'PATCH',
      headers: { ...authorAuth, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ audience: 'world', text: edit, photos: [] }),
    });
    expect(response.status).toBe(200);
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [entryModerationVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await records()).toEqual(saved);
    const feed = await read<{ items: { id: string; text: string }[] }>('/feed?audience=world&author=' + author.id, auth);
    expect(feed.items).toContainEqual(expect.objectContaining({ id: entryId, text: edit }));
  }
  finally {
    await Promise.all([social.end(), travel.end()]);
  }
}, 120_000);

it('adds trip reviews to existing demo journeys and preserves later edits on replay', async () => {
  const [own, publicReview] = tripReviewsVersion.reviews;
  const readers = () => Promise.all([
    read('/catalog/trips?limit=100'),
    read('/me/trips?collection=joined&limit=100', auth),
  ]);
  const before = await readers();
  const filename = '0038-trip-reviews.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await readers()).toEqual(before);
  const list = '/catalog/trips/' + own!.tripId + '/reviews';
  const reviews = () => read<{ own: { id: string; stars: number; text: string }; rating: { count: number } }>(list, auth);
  const initial = await reviews();
  expect(initial).toMatchObject({ own: { stars: own!.stars, text: own!.text }, rating: { count: 1 } });
  expect(await read('/catalog/trips/' + publicReview!.tripId + '/reviews')).toMatchObject({
    own: null,
    rating: { average: 4.5, count: 2 },
  });
  const edits = { stars: 3, text: 'Уточнённая оценка прогулки.' };
  const response = await fetch(`${base}/trips/${own!.tripId}/review`, {
    method: 'PUT',
    headers: { ...auth, origin, 'content-type': 'application/json' },
    body: JSON.stringify(edits),
  });
  expect(response.status).toBe(200);
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [tripReviewsVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  }
  finally {
    await travel.end();
  }
  expect(await reviews()).toMatchObject({ own: { id: initial.own.id, ...edits }, rating: { count: 1 } });
}, 120_000);

it('adds review reports to an existing demo and preserves the original copies on replay', async () => {
  const [publicReport, ownReport] = tripReviewReportsVersion.reviewReports;
  const readers = () => Promise.all([
    read('/catalog/trips?limit=100'),
    read('/me/trips?collection=joined&limit=100', auth),
  ]);
  const before = await readers();
  const path = '/catalog/trips/' + ownReport!.tripId + '/reviews';
  const initial = await read<{ own: { text: string; stars: number } }>(path, auth);
  const filename = '0039-trip-review-reports.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await readers()).toEqual(before);
  const social = new pg.Client({ connectionString: databases.socialUrl });
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await social.connect();
  await travel.connect();
  try {
    await social.query('SET ROLE tropio_social_runtime');
    await travel.query('SET ROLE tropio_travel_runtime');
    const records = async () => (await social.query(
      `SELECT r.id, r.reason, r.reporter_id, r.snapshot_text FROM social.trip_review_reports r
       JOIN social.trip_reviews t ON t.id = r.review_id WHERE t.trip_id = ANY($1::uuid[]) ORDER BY r.reason`,
      [tripReviewReportsVersion.reviewReports.map(report => report.tripId)],
    )).rows;
    const original = await records();
    expect(original).toHaveLength(2);
    expect(original).toEqual(expect.arrayContaining([
      expect.objectContaining({ reason: ownReport!.reason, reporter_id: ownReport!.reporterId, snapshot_text: initial.own.text }),
      expect.objectContaining({ reason: publicReport!.reason, reporter_id: publicReport!.reporterId, snapshot_text: tripReviewsVersion.reviews[1]!.text }),
    ]));
    const text = 'Уточнение после жалобы.';
    expect((await fetch(`${base}/trips/${ownReport!.tripId}/review`, {
      method: 'PUT',
      headers: { ...auth, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ text, stars: initial.own.stars }),
    })).status).toBe(200);
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [tripReviewReportsVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await records()).toEqual(original);
    expect(await read(path, auth)).toMatchObject({ own: { text, stars: initial.own.stars } });
  }
  finally {
    await travel.end();
    await social.end();
  }
}, 120_000);

it('adds review replies and a report to existing demo journeys and preserves later replies on replay', async () => {
  const [discussion] = tripReviewDiscussionsVersion.reviewDiscussions;
  const [organizer, author] = discussion!.replies;
  const catalog = () => read('/catalog/trips?limit=100');
  const personal = () => read('/me/trips?collection=joined&limit=100', auth);
  const before = await Promise.all([catalog(), personal()]);
  const filename = '0040-trip-review-discussions.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await Promise.all([catalog(), personal()])).toEqual(before);
  const reviewsPath = '/catalog/trips/' + discussion!.tripId + '/reviews';
  const { items, rating } = await read<{ items: { id: string; author: { id: string }; discussion: { reply_count: number } }[]; rating: unknown }>(reviewsPath);
  const review = items.find(item => item.author.id === discussion!.authorId)!;
  expect(review.discussion.reply_count).toBe(2);
  const repliesPath = reviewsPath + '/' + review.id + '/replies';
  const replies = () => read<{ items: { id: string; text: string }[]; reply_count: number }>(repliesPath);
  const original = await replies();
  expect(original.items.map(item => item.text)).toEqual([organizer!.text, author!.text]);
  const manual = await fetch(`${base}/trips/${discussion!.tripId}/reviews/${review.id}/replies`, {
    method: 'POST',
    headers: { ...auth, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Уточнение организатора после обновления.', client_request_id: randomUUID() }),
  });
  expect(manual.status).toBe(200);
  const manualReply = await manual.json();
  const social = new pg.Client({ connectionString: databases.socialUrl });
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await social.connect();
  await travel.connect();
  try {
    await social.query('SET ROLE tropio_social_runtime');
    await travel.query('SET ROLE tropio_travel_runtime');
    const records = async () => (await social.query(
      'SELECT id, snapshot_text, reason FROM social.trip_review_reports WHERE reply_id = $1',
      [original.items[0]!.id],
    )).rows;
    const initialReport = await records();
    expect(initialReport).toEqual([expect.objectContaining({ snapshot_text: organizer!.text, reason: organizer!.report!.reason })]);
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [tripReviewDiscussionsVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await records()).toEqual(initialReport);
    expect(await replies()).toMatchObject({ items: [...original.items, manualReply], reply_count: 3 });
    expect(await read(reviewsPath)).toMatchObject({ rating });
  }
  finally {
    await travel.end();
    await social.end();
  }
}, 120_000);

it('adds organizer ratings on upgrade and preserves trip edits and ratings on replay', async () => {
  const [anna, maria] = organizerRatingsVersion.journeys;
  const publicCatalog = () => read('/catalog/trips?limit=100');
  const personalTrips = () => read('/me/trips?limit=100', auth);
  const lists = await Promise.all([publicCatalog(), personalTrips()]);
  type Rating = { average: number | null; count: number };
  const rating = async (id: string) => {
    const name = travelersVersion.travelers.find(user => user.id === id)!.displayName;
    const path = '/feed/people?' + new URLSearchParams({ q: name });
    const { items } = await read<{ items: { user: { id: string }; rating: Rating }[] }>(path, auth);
    const item = items.find(row => row.user.id === id);
    expect(item).toBeDefined();
    return item!.rating;
  };
  const ratings = () => Promise.all([rating(anna!.ownerId), rating(maria!.ownerId)]);
  expect(await ratings()).toEqual([{ average: null, count: 0 }, { average: null, count: 0 }]);
  const filename = '0041-personal-profile.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await Promise.all([publicCatalog(), personalTrips()])).toEqual(lists);
  const expected = [{ average: 5, count: 1 }, { average: 14 / 3, count: 3 }];
  expect(await ratings()).toEqual(expected);

  const travel = app.get(TravelService);
  const { ownerId, id } = anna!;
  const draft = await travel.readDraft(ownerId, id);
  const title = 'Прогулка по Михайловской роще после дождя';
  await travel.updateTrip({
    userId: ownerId,
    confirmSession: async () => {
      await app.get(IdentityService).getPublicProfile(ownerId);
    },
  }, id, randomUUID(), updateTripInput({ trip_revision_id: draft.trip_revision_id, title }));

  const client = new pg.Client({ connectionString: databases.travelUrl });
  await client.connect();
  try {
    await client.query('SET ROLE tropio_travel_runtime');
    await client.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [organizerRatingsVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await travel.readDraft(ownerId, id)).toMatchObject({ title });
    expect(await ratings()).toEqual(expected);
    expect(await Promise.all([publicCatalog(), personalTrips()])).toEqual(lists);
  }
  finally {
    await client.end();
  }
}, 120_000);

it('adds organizations and independent template drafts without changing personal and public trips', async () => {
  const [pilot, employeeContext] = organizationsVersion.organizations;
  const catalogIds = async () => (await read<{ items: Trip[] }>('/catalog/trips?limit=100')).items.map(item => item.trip_id);
  const personalIds = async () => (await read<{ items: Trip[] }>('/me/trips?limit=100', auth)).items.map(item => item.trip_id);
  const [catalog, personal] = await Promise.all([catalogIds(), personalIds()]);
  expect(await read('/organizations', auth)).toEqual({ items: [] });
  const filename = '0042-organizations.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read('/organizations', auth)).toMatchObject({
    items: expect.arrayContaining([
      { id: pilot!.id, name: pilot!.name, role: 'owner' },
      { id: employeeContext!.id, name: employeeContext!.name, role: 'departure_editor' },
    ]),
  });
  const path = '/organizations/' + pilot!.id + '/templates';
  const { items: [template] } = await read<{ items: { id: string; template_revision_id: string }[] }>(path, auth);
  const departuresPath = path + '/' + template!.id + '/departures';
  const { items: [departure] } = await read<{ items: { id: string }[] }>(departuresPath, auth);
  const draftPath = '/trips/' + departure!.id;
  const draft = await read<Trip & { organization_id: string; visibility: string }>(draftPath + '/draft', auth);
  expect(draft).toMatchObject({ organization_id: pilot!.id, visibility: 'private', title: pilot!.template.title });
  const title = 'Изменение демовыезда организатором';
  const response = await fetch(base + draftPath, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ title, trip_revision_id: draft.trip_revision_id }),
  });
  expect(response.status).toBe(200);
  const travel = new pg.Pool({ connectionString: databases.travelUrl });
  try {
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [organizationsVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  }
  finally {
    await travel.end();
  }
  expect(await read<Trip>(draftPath + '/draft', auth)).toMatchObject({ title });
  expect((await read<{ items: unknown[] }>(departuresPath, auth)).items).toHaveLength(1);
  expect(await catalogIds()).toEqual(catalog);
  expect(await personalIds()).toEqual(personal);
}, 120_000);

it('upgrades the organization demo with an occupied series date and preserves existing and new draft edits', async () => {
  type DemoDeparture = { id: string; start_date: string; end_date: string; status: string; price_minor: number };
  const { organizationId, ...expectedDeparture } = departureSeriesVersion.organizationDepartures;
  const templates = '/organizations/' + organizationId + '/templates';
  const { items: [template] } = await read<{ items: { id: string }[] }>(templates, auth);
  const departuresPath = templates + '/' + template!.id + '/departures';
  const list = async () => (await read<{ items: DemoDeparture[] }>(departuresPath, auth)).items;
  const publicAndPersonal = () => Promise.all([
    read<{ items: Card[] }>('/catalog/trips?limit=100').then(page => page.items.map(card => card.trip_id)),
    read<{ items: Trip[] }>('/me/trips?limit=100', auth).then(page => page.items.map(trip => trip.trip_id)),
  ]);
  const original = await list();
  const lists = await publicAndPersonal();
  expect(original).toHaveLength(1);
  const sourceDraft = '/trips/' + original[0]!.id;
  const source = await read<Trip>(sourceDraft + '/draft', auth);
  expect(source.title).toBe('Изменение демовыезда организатором');

  const filename = '0043-departure-series.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const [retained, added] = await list();
  expect(retained).toEqual(original[0]);
  expect(added).toMatchObject({ ...expectedDeparture, status: 'draft' });
  expect(added?.id).not.toBe(retained?.id);
  expect(await read<Trip>(sourceDraft + '/draft', auth)).toMatchObject(source);
  const preview = await fetch(base + departuresPath + '/' + retained!.id + '/series/preview', {
    method: 'POST',
    headers: { ...auth, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ interval_days: 14, count: 3, excluded_offsets: [] }),
  });
  expect(preview.status).toBe(200);
  expect(await preview.json()).toMatchObject({ items: [
    { start_date: '2027-06-19', status: 'available' },
    { start_date: expectedDeparture.start_date, status: 'skipped' },
    { start_date: '2027-07-17', status: 'available' },
  ] });

  const addedPath = '/trips/' + added!.id;
  const addedDraft = await read<Trip>(addedPath + '/draft', auth);
  const title = 'Изменённый второй демовыезд';
  const patch = await fetch(base + addedPath, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ title, trip_revision_id: addedDraft.trip_revision_id }),
  });
  expect(patch.status).toBe(200);
  const snapshots = await list();
  const travel = new pg.Pool({ connectionString: databases.travelUrl });
  try {
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [departureSeriesVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  }
  finally {
    await travel.end();
  }
  expect(await list()).toEqual(snapshots);
  expect(await read<Trip>(sourceDraft + '/draft', auth)).toMatchObject(source);
  expect(await read<Trip>(addedPath + '/draft', auth)).toMatchObject({ title });
  expect(await publicAndPersonal()).toEqual(lists);
}, 120_000);

it('adds the checkout demo draft while preserving the previous catalog and traveler trips', async () => {
  const org = checkoutDemoVersion.organizations[0]!;
  const publicAndPersonal = () => Promise.all([
    read<{ items: Card[] }>('/catalog/trips?limit=100').then(page => page.items.map(card => card.trip_id)),
    read<{ items: Trip[] }>('/me/trips?limit=100', auth).then(page => page.items.map(trip => trip.trip_id)),
  ]);
  const before = await publicAndPersonal();
  const filename = '0044-organizations.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const travel = new pg.Pool({ connectionString: databases.travelUrl });
  try {
    const draft = () => travel.query(
      `SELECT id, title, visibility, departure_price_minor::int AS price_minor, free_capacity AS capacity
       FROM travel.trips WHERE organization_id = $1`, [org.id],
    ).then(result => result.rows);
    const added = await draft();
    expect(added).toEqual([{
      id: expect.any(String),
      title: org.template.title,
      visibility: 'private',
      price_minor: 890000,
      capacity: 4,
    }]);
    expect(await publicAndPersonal()).toEqual(before);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await draft()).toEqual(added);
  }
  finally {
    await travel.end();
  }
}, 120_000);

it('seeds the partner decision once and preserves a manual revoke when the demo resumes', async () => {
  const { organizationId } = partnerDemoVersion.partnerVerification;
  const publicAndPersonal = () => Promise.all([
    read<{ items: Card[] }>('/catalog/trips?limit=100').then(page => page.items.map(card => card.trip_id)),
    read<{ items: Trip[] }>('/me/trips?limit=100', auth).then(page => page.items.map(trip => trip.trip_id)),
  ]);
  const before = await publicAndPersonal();
  const filename = '0045-partner-verification.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const verifications = app.get(PartnerVerifications);
  expect(await verifications.isVerified(organizationId)).toBe(true);
  const actor = { userId: account.id, confirmSession: async () => {} };
  await verifications.setVerifier(actor.userId, randomUUID(), true, actor);
  await verifications.record(organizationId, randomUUID(), { status: 'revoked', valid_until: null }, actor);
  const travel = new pg.Pool({ connectionString: databases.travelUrl });
  try {
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [partnerDemoVersion.version]);
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await verifications.isVerified(organizationId)).toBe(false);
    expect(await publicAndPersonal()).toEqual(before);
  }
  finally {
    await travel.end();
  }
}, 120_000);

it('adds a private merge practice route with two transports and keeps manual changes on repeat', async () => {
  const fixture = mergeTracksVersion.trips[0]!;
  const draftPath = `/trips/${fixture.id}/draft`;
  const catalogPath = '/catalog/trips?limit=100';
  const personalPath = '/me/trips?collection=created&status=draft&limit=100';
  const catalogBefore = await read(catalogPath);
  const personalBefore = await read<{ items: Trip[] }>(personalPath, auth);
  const filename = '0046-route-track-merge.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const draft = await read<Trip & { days: { route_id: string }[] }>(draftPath, auth);
  expect(draft).toMatchObject({ title: fixture.title, publication_id: null });
  const routePath = `/routes/${draft.days[0]!.route_id}`;
  const route = await read<{
    route_revision_id: string;
    points: { name?: string }[];
    tracks: { track_id: string; transport_mode: string; status: string }[];
  }>(routePath, auth);
  expect(route.points.map(point => point.name)).toEqual(['Лагерный сад', undefined, 'Остановка у берега', 'Набережная']);
  expect(route.tracks.map(track => track.transport_mode)).toEqual(['foot', 'bicycle', 'foot']);
  expect(route.tracks.every(track => track.status === 'ready')).toBe(true);
  const { items } = await read<{ items: { object_id: string }[] }>(
    routePath + `/media?route_revision_id=${route.route_revision_id}`, auth,
  );
  expect(items.map(item => item.object_id)).toEqual(route.tracks.slice(0, 2).map(track => track.track_id));
  expect(await read(catalogPath)).toEqual(catalogBefore);
  expect((await read<{ items: Trip[] }>(personalPath, auth)).items.map(item => item.trip_id).sort())
    .toEqual([...personalBefore.items.map(item => item.trip_id), fixture.id].sort());

  const title = 'Моя прогулка вдоль Томи';
  const patch = await fetch(base + `/trips/${fixture.id}`, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ trip_revision_id: draft.trip_revision_id, title }),
  });
  expect(patch.status).toBe(200);
  const edited = await patch.json() as Trip;
  expect(await read(draftPath, auth)).toMatchObject({ title, trip_revision_id: edited.trip_revision_id });
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(draftPath, auth)).toMatchObject({ title, trip_revision_id: edited.trip_revision_id });
  expect(await read(routePath, auth)).toEqual(route);
}, 120_000);

it('adds a draft for POI search and comparison while preserving the catalog and manual changes', async () => {
  const fixture = poiSearchVersion.trips[0]!;
  const draftPath = `/trips/${fixture.id}/draft`;
  const catalogPath = '/catalog/trips?limit=100';
  const personalPath = '/me/trips?collection=created&status=draft&limit=100';
  const catalogBefore = await read(catalogPath);
  const personalBefore = await read<{ items: Trip[] }>(personalPath, auth);
  const filename = '0047-poi-search-route.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const draft = await read<Trip>(draftPath, auth);
  expect(draft).toMatchObject({ title: fixture.title, publication_id: null });
  const query = new URLSearchParams({
    q: 'Лагерный сад',
    scope: 'global',
    trip_id: fixture.id,
    bbox: '84.945,56.447,84.953,56.45',
  });
  const search = await read<{ items: { poi: { name: string; category_id: string; position: { lon: number; lat: number } }; in_trip: boolean }[] }>(`/pois/search?${query}`, auth);
  const [match] = search.items;
  expect(match).toMatchObject({ poi: { name: 'Лагерный сад', position: { lon: 84.948, lat: 56.448 } }, in_trip: false });
  const { name, category_id, position } = match!.poi;
  const checked = await fetch(base + '/pois/duplicate-check', {
    method: 'POST',
    headers: { ...auth, origin, 'content-type': 'application/json' },
    body: JSON.stringify({
      name,
      category_id,
      position,
      visibility: 'trip',
      scope_trip_id: fixture.id,
    }),
  });
  expect(checked.status).toBe(200);
  expect(await checked.json()).toMatchObject({ items: [expect.objectContaining({ kind: 'likely', distance_m: 0 })] });
  expect(await read(catalogPath)).toEqual(catalogBefore);
  expect((await read<{ items: Trip[] }>(personalPath, auth)).items.map(item => item.trip_id).sort())
    .toEqual([...personalBefore.items.map(item => item.trip_id), fixture.id].sort());

  const title = 'Моя прогулка по саду';
  const patch = await fetch(base + `/trips/${fixture.id}`, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ trip_revision_id: draft.trip_revision_id, title }),
  });
  expect(patch.status).toBe(200);
  const edited = await patch.json() as Trip;
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(draftPath, auth)).toMatchObject({ title, trip_revision_id: edited.trip_revision_id });
}, 120_000);

it('adds a draft with the same POI used in two days and preserves edits when rerun', async () => {
  const fixture = poiReplacementVersion.trips[0]!;
  const draftPath = `/trips/${fixture.id}/draft`;
  const catalogPath = '/catalog/trips?limit=100';
  const personalPath = '/me/trips?collection=created&status=draft&limit=100';
  const catalogBefore = await read(catalogPath);
  const personalBefore = await read<{ items: Trip[] }>(personalPath, auth);
  const filename = '0048-poi-replacement.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const draft = await read<Trip & { days: { route_id: string }[] }>(draftPath, auth);
  const { items } = await read<{ items: { poi_id: string; name: string }[] }>(`/pois?scope=trip&trip_id=${fixture.id}`, auth);
  const source = items.find(item => item.name === fixture.pois[0]!.name)!;
  const target = items.find(item => item.name === fixture.pois[1]!.name)!;
  const prefix = base + `/trips/${fixture.id}/poi-replacements`;
  const pair = { source_poi_id: source.poi_id, target_poi_id: target.poi_id };
  const headers = { ...auth, origin, 'content-type': 'application/json' };
  const previewResponse = await fetch(prefix + '/preview', { method: 'POST', headers, body: JSON.stringify(pair) });
  expect(previewResponse.status).toBe(200);
  const preview = await previewResponse.json() as { preview_token: string; days: { route_id: string }[] };
  expect(preview.days.map(day => day.route_id)).toEqual(draft.days.map(day => day.route_id));
  const replaced = await fetch(prefix, {
    method: 'POST',
    headers: { ...headers, 'idempotency-key': randomUUID() },
    body: JSON.stringify({ ...pair, preview_token: preview.preview_token }),
  });
  expect(replaced.status).toBe(200);
  expect(await replaced.json()).toMatchObject({ poi_id: target.poi_id, replaced_stops: 2 });
  const editedRoutes = await Promise.all(draft.days.map(day => read(`/routes/${day.route_id}`, auth)));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await Promise.all(draft.days.map(day => read(`/routes/${day.route_id}`, auth)))).toEqual(editedRoutes);
  expect(await read(catalogPath)).toEqual(catalogBefore);
  expect((await read<{ items: Trip[] }>(personalPath, auth)).items.map(item => item.trip_id).sort())
    .toEqual([...personalBefore.items.map(item => item.trip_id), fixture.id].sort());
}, 120_000);

it('adds hand-entered difficulty and surface in a draft and preserves manual route changes on rerun', async () => {
  const fixture = trackAttributesVersion.trips[0]!;
  const catalogPath = '/catalog/trips?limit=100';
  const personalPath = '/me/trips?collection=created&status=draft&limit=100';
  const catalogBefore = await read(catalogPath);
  const personalBefore = await read<{ items: Trip[] }>(personalPath, auth);
  const filename = '0049-route-track-attributes.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const draft = await read<Trip & { days: { route_id: string }[] }>(`/trips/${fixture.id}/draft`, auth);
  const routePath = `/routes/${draft.days[0]!.route_id}`;
  const route = await read<{ route_revision_id: string; tracks: { track_id: string; geometry: unknown }[] }>(routePath, auth);
  expect(route.tracks).toMatchObject(fixture.days[0]!.stops.slice(1).map(stop => stop.incomingTrackAttributes));
  const first = route.tracks[0]!;
  const change = await fetch(base + routePath, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({
      route_revision_id: route.route_revision_id,
      target: { kind: 'track', id: first.track_id },
      changes: { difficulty: 'hard', surface_override: null },
    }),
  });
  expect(change.status).toBe(200);
  const edited = await read<typeof route>(routePath, auth);
  expect(edited.tracks[0]).toMatchObject({ track_id: first.track_id, geometry: first.geometry, difficulty: 'hard' });
  expect(edited.tracks[1]).toEqual(route.tracks[1]);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(routePath, auth)).toEqual(edited);
  expect(await read(catalogPath)).toEqual(catalogBefore);
  expect((await read<{ items: Trip[] }>(personalPath, auth)).items.map(item => item.trip_id).sort())
    .toEqual([...personalBefore.items.map(item => item.trip_id), fixture.id].sort());
}, 120_000);

it('adds saved tracks for elevation coverage and preserves edited tracks on rerun', async () => {
  const fixture = routeElevationVersion.trips[0]!;
  const catalogPath = '/catalog/trips?limit=100';
  const personalPath = '/me/trips?collection=created&status=draft&limit=100';
  const catalogBefore = await read(catalogPath);
  const personalBefore = await read<{ items: Trip[] }>(personalPath, auth);
  const filename = '0050-route-elevation.json';
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const draft = await read<Trip & { days: { route_id: string }[] }>(`/trips/${fixture.id}/draft`, auth);
  const routePaths = draft.days.map(day => `/routes/${day.route_id}`);
  const uncalculated = () => Promise.all(routePaths.map(path => read<{
    route_revision_id: string;
    tracks: { track_id: string; status: string; geometry: unknown; elevation_profile?: { profile: unknown[] } }[];
  }>(path, auth)));
  const initial = await uncalculated();
  expect(initial.map(route => route.tracks.length)).toEqual([2, 1]);
  expect(initial.flatMap(route => route.tracks).every(track => track.status === 'ready' && !track.elevation_profile?.profile.length)).toBe(true);
  const patch = await fetch(base + routePaths[0], {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({
      route_revision_id: initial[0]!.route_revision_id,
      target: { kind: 'track', id: initial[0]!.tracks[0]!.track_id },
      changes: { name: 'Моя правка трека' },
    }),
  });
  expect(patch.status).toBe(200);
  const edited = await uncalculated();
  expect(edited[0]!.tracks[0]).toMatchObject({ name: 'Моя правка трека', geometry: initial[0]!.tracks[0]!.geometry });
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await uncalculated()).toEqual(edited);
  expect(await read(catalogPath)).toEqual(catalogBefore);
  expect((await read<{ items: Trip[] }>(personalPath, auth)).items.map(item => item.trip_id).sort())
    .toEqual([...personalBefore.items.map(item => item.trip_id), fixture.id].sort());
}, 120_000);

it('adds a dated two-day route copy example and preserves the copied draft on demo replay', async () => {
  const fixture = routeDayCopyVersion.trips[0]!;
  const filename = '0051-route-day-copy.json';
  const personalPath = '/me/trips?collection=created&status=draft&limit=100';
  const catalogPath = '/catalog/trips?limit=100';
  const before = await read<{ items: Trip[] }>(personalPath, auth);
  const catalog = await read(catalogPath);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const source = await read<Trip & { days: { route_id: string }[] }>(`/trips/${fixture.id}/draft`, auth);
  expect(source.days).toHaveLength(2);
  const routePath = `/routes/${source.days[0]!.route_id}`;
  const route = await read<{ route_revision_id: string; points: { point_id: string }[] }>(routePath, auth);
  const request = await fetch(`${base}${routePath}/copy`, {
    method: 'POST',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({
      trip_revision_id: source.trip_revision_id,
      route_revision_id: route.route_revision_id,
      include_photos: true,
    }),
  });
  expect(request.status).toBe(201);
  const copied = await request.json() as { trip_id: string; route_id: string; copied_photo_count: number };
  expect(copied.copied_photo_count).toBe(2);
  const copiedRoute = await read<typeof route>(`/routes/${copied.route_id}`, auth);
  const edit = await fetch(`${base}/routes/${copied.route_id}`, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({
      route_revision_id: copiedRoute.route_revision_id,
      target: { kind: 'point', id: copiedRoute.points[0]!.point_id },
      changes: { name: 'Моя правка копии' },
    }),
  });
  expect(edit.status).toBe(200);
  const edited = await read<typeof route>(`/routes/${copied.route_id}`, auth);
  expect(edited.points[0]).toMatchObject({ name: 'Моя правка копии' });
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(`/routes/${copied.route_id}`, auth)).toEqual(edited);
  expect(await read(routePath, auth)).toEqual(route);
  expect(await read(catalogPath)).toEqual(catalog);
  expect((await read<{ items: Trip[] }>(personalPath, auth)).items.map(item => item.trip_id).sort())
    .toEqual([...before.items.map(item => item.trip_id), fixture.id, copied.trip_id].sort());
}, 120_000);

it('adds a whole-trip copy example and preserves manual changes after replaying demo data', async () => {
  const fixture = tripCopyVersion.trips[0]!;
  const filename = '0052-trip-copy.json';
  const personalPath = '/me/trips?collection=created&status=draft&limit=100';
  const catalogPath = '/catalog/trips?limit=100';
  const before = await read<{ items: Trip[] }>(personalPath, auth);
  const catalog = await read(catalogPath);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const sourcePath = `/trips/${fixture.id}/draft`;
  const source = await read<Trip & { days: { route_id: string; local_date: string | null }[] }>(sourcePath, auth);
  expect(source.days).toHaveLength(2);
  const response = await fetch(`${base}/trips/${fixture.id}/copy`, {
    method: 'POST',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ trip_revision_id: source.trip_revision_id, include_photos: true }),
  });
  expect(response.status).toBe(201);
  const result = await response.json() as { trip_id: string; cover_copied: boolean; copied_photo_count: number };
  expect(result).toMatchObject({ cover_copied: true, copied_photo_count: 2 });
  const copyPath = `/trips/${result.trip_id}/draft`;
  const copy = await read<typeof source>(copyPath, auth);
  expect(copy.days.map(day => day.local_date)).toEqual([null, null]);
  expect(copy.days.map(day => day.route_id)).not.toEqual(source.days.map(day => day.route_id));
  const updated = await fetch(`${base}/trips/${result.trip_id}`, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ trip_revision_id: copy.trip_revision_id, title: 'Мои зимние выходные' }),
  });
  expect(updated.status).toBe(200);
  const edited = await read<typeof source>(copyPath, auth);
  expect(edited.title).toBe('Мои зимние выходные');
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(copyPath, auth)).toEqual(edited);
  expect(await read(sourcePath, auth)).toEqual(source);
  expect(await read(catalogPath)).toEqual(catalog);
  expect((await read<{ items: Trip[] }>(personalPath, auth)).items.map(item => item.trip_id).sort())
    .toEqual([...before.items.map(item => item.trip_id), fixture.id, result.trip_id].sort());
}, 120_000);

it('keeps both published trip markers and shows only the primary POI in global search', async () => {
  const filename = '0053-global-poi-duplicates.json';
  const { duplicateTripId, primaryTripId } = poiDuplicatesVersion.globalPoiDuplicate;
  const paths = [duplicateTripId, primaryTripId].map(id => `/catalog/trips/${id}`);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  type PublicPoi = { poi_id: string; name: string; primary_poi_id?: string };
  const cards = await Promise.all(paths.map(path => read<Card & { publication_id: string; pois: PublicPoi[] }>(path)));
  const duplicate = cards[0]!.pois[0]!;
  const primary = cards[1]!.pois[0]!;
  expect(duplicate.poi_id).not.toBe(primary.poi_id);
  expect(cards.map(card => card.pois.map(poi => poi.name))).toEqual(poiDuplicatesVersion.trips.map(trip => trip.publicPois.map(poi => poi.name)));
  const detailPath = `/pois/${duplicate.poi_id}`;
  const displayed = await read<PublicPoi>(detailPath);
  expect(displayed).toMatchObject({ ...duplicate, primary_poi_id: primary.poi_id });
  const query = new URLSearchParams({ scope: 'global', q: primary.name });
  const searchPath = `/pois/search?${query}`;
  const search = await read<{ items: { poi: PublicPoi }[] }>(searchPath);
  expect(search.items.map(({ poi }) => poi.poi_id)).toEqual([primary.poi_id]);

  const readDecision = () => app.get(GeoDatabase).transaction(async (client) => {
    const { rows } = await client.query(
      'SELECT case_id, decision_id FROM geo.poi_duplicate_links WHERE duplicate_poi_id = $1 AND primary_poi_id = $2',
      [duplicate.poi_id, primary.poi_id],
    );
    return rows;
  });
  const decision = await readDecision();
  expect(decision).toHaveLength(1);
  const draftPath = `/trips/${duplicateTripId}/draft`;
  const draft = await read<Trip>(draftPath, auth);
  const manual = await fetch(`${base}/trips/${duplicateTripId}`, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ trip_revision_id: draft.trip_revision_id, title: 'Моя прогулка у Белого озера' }),
  });
  expect(manual.status).toBe(200);
  const edited = await read<Trip>(draftPath, auth);
  expect(edited.title).toBe('Моя прогулка у Белого озера');

  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await readDecision()).toEqual(decision);
  expect(await read(draftPath, auth)).toEqual(edited);
  expect(await read(detailPath)).toEqual(displayed);
  expect(await read(searchPath)).toEqual(search);
  expect(await Promise.all(paths.map(path => read(path)))).toEqual(cards);
  expect(await app.get(IdentityService).canModeratePois(poiDuplicatesVersion.poiModerator.id)).toBe(false);
}, 120_000);

it.each([
  { edit: 'archiving a published trip', archive: true, offset: 0.1 },
  { edit: 'editing an unpublished trip', archive: false, offset: 0.2 },
])('resumes global duplicate demo after $edit', async ({ archive, offset }) => {
  const [duplicateTripId, primaryTripId, moderatorId] = [randomUUID(), randomUUID(), randomUUID()] as const;
  const poiModerator = { id: moderatorId, email: `demo-moderator-${moderatorId}@tropio.test`, displayName: 'Дежурный модератор POI' };
  const fixture = {
    ...poiDuplicatesVersion,
    poiModerator,
    globalPoiDuplicate: { duplicateTripId, primaryTripId },
    trips: poiDuplicatesVersion.trips.map((trip, index) => ({
      ...trip,
      id: index === 0 ? duplicateTripId : primaryTripId,
      publicPois: trip.publicPois.map(poi => ({ ...poi, name: `Тест возобновления ${poi.name}`, lon: poi.lon + offset })),
    })),
  };
  const context = { ...databases, travelerId: account.id, startedAt: new Date() };
  await ensureLocalDemoAccount(databases.identityUrl, poiModerator);
  const identity = app.get(IdentityDatabase);
  await identity.transaction(client => client.query(`INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, 'poi_moderator')`, [moderatorId]));
  try {
    const create = TravelService.prototype.createTrip;
    const message = 'Interrupted while preparing the duplicate demo';
    const interruption = archive
      ? vi.spyOn(TravelService.prototype, 'createTrip').mockImplementation(function (this: TravelService, ...args) {
          if (args[3] === primaryTripId) {
            throw new Error(message);
          }
          return create.apply(this, args);
        })
      : vi.spyOn(TravelService.prototype, 'updateDay').mockRejectedValueOnce(new Error(message));
    try {
      await expect(applyTravelDemoVersion(context, fixture)).rejects.toThrow(message);
    }
    finally {
      interruption.mockRestore();
    }
    const draftPath = `/trips/${duplicateTripId}/draft`;
    const draft = await read<Trip>(draftPath, auth);
    const publicPath = `/catalog/trips/${duplicateTripId}`;
    const publication = archive ? await read<Card & { pois: { poi_id: string }[] }>(publicPath) : undefined;
    expect(await app.get(IdentityService).canModeratePois(moderatorId)).toBe(true);
    const title = 'Мои изменения незавершённой демопоездки';
    const response = await fetch(`${base}/trips/${duplicateTripId}${archive ? '/archive' : ''}`, {
      method: archive ? 'POST' : 'PATCH',
      headers: {
        ...auth,
        origin,
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({ trip_revision_id: draft.trip_revision_id, ...(!archive && { title }) }),
    });
    expect(response.status).toBe(200);

    await applyTravelDemoVersion(context, fixture);
    expect((await fetch(`${base}${publicPath}`)).status).toBe(404);
    expect(await read(`/catalog/trips/${primaryTripId}`)).toMatchObject({ trip_id: primaryTripId, pois: [expect.any(Object)] });
    if (publication) {
      expect(await read(`/pois/${publication.pois[0]!.poi_id}`)).not.toHaveProperty('primary_poi_id');
    }
    else {
      expect(await read<Trip>(draftPath, auth)).toMatchObject({ title, publication_id: null });
    }
    expect(await app.get(IdentityService).canModeratePois(moderatorId)).toBe(true);
  }
  finally {
    await identity.transaction(client => client.query(`DELETE FROM identity.user_roles WHERE (user_id, role_code) = ($1, 'poi_moderator')`, [moderatorId]));
  }
}, 120_000);

it('adds a pending global duplicate case and preserves a manual decision when replaying the demo', async () => {
  const filename = '0054-global-poi-duplicates.json';
  const fixture = poiModerationQueueVersion;
  const { duplicateTripId, primaryTripId, reportReason } = fixture.globalPoiDuplicate;
  const former = await read(`/catalog/trips/${poiDuplicatesVersion.globalPoiDuplicate.duplicateTripId}`);
  const tripPaths = [duplicateTripId, primaryTripId].map(id => `/catalog/trips/${id}`);
  expect((await fetch(base + tripPaths[0])).status).toBe(404);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await app.get(IdentityService).canModeratePois(fixture.poiModerator.id)).toBe(false);

  type PublicPoi = { poi_id: string; name: string; position: { lon: number; lat: number } };
  const cards = await Promise.all(tripPaths.map(path => read<Card & { pois: PublicPoi[] }>(path)));
  const poiIds = cards.map(card => card.pois[0]!.poi_id);
  expect(new Set(poiIds).size).toBe(2);
  const query = new URLSearchParams({ q: 'Вход в музей истории Томска', scope: 'global' });
  const searchPath = `/pois/search?${query}`;
  expect((await read<{ items: { poi: PublicPoi }[] }>(searchPath)).items.map(item => item.poi.poi_id).sort())
    .toEqual([...poiIds].sort());

  const queuePath = '/poi-duplicate-cases?state=pending';
  expect((await fetch(base + queuePath, { headers: auth })).status).toBe(404);
  const reviewer = {
    id: randomUUID(),
    email: 'demo-queue-reviewer@tropio.test',
    displayName: 'Дежурный модератор POI',
    password: account.password,
  };
  await ensureLocalDemoAccount(databases.identityUrl, reviewer);
  const identity = app.get(IdentityDatabase);
  await identity.transaction(client => client.query(`INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, 'poi_moderator')`, [reviewer.id]));
  try {
    const reviewerAuth = await session(reviewer);
    const queue = await read<{ items: { case_id: string; state: string }[] }>(queuePath, reviewerAuth);
    expect(queue.items).toHaveLength(1);
    expect(queue.items[0]?.state).toBe('pending');
    const casePath = `/poi-duplicate-cases/${queue.items[0]!.case_id}`;
    const pending = await read<{
      case_revision_id: string;
      pois: (PublicPoi & { poi_revision_id: string })[];
      reports: { report_id: string; reason: string }[];
    }>(casePath, reviewerAuth);
    expect(pending.pois.map(poi => poi.poi_id).sort()).toEqual([...poiIds].sort());
    expect(pending.pois[0]?.position).not.toEqual(pending.pois[1]?.position);
    expect(pending.reports).toEqual([expect.objectContaining({ reason: reportReason })]);
    const statusPath = `/poi-duplicate-reports/${pending.reports[0]!.report_id}`;
    expect(await read(statusPath, auth)).toMatchObject({ state: 'pending' });
    const decision = await fetch(`${base}${casePath}/decisions`, {
      method: 'POST',
      headers: {
        ...reviewerAuth,
        origin,
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
      },
      body: JSON.stringify({
        action: 'confirm',
        case_revision_id: pending.case_revision_id,
        poi_revisions: pending.pois.map(({ poi_id, poi_revision_id }) => ({ poi_id, poi_revision_id })),
        primary_poi_id: poiIds[0],
        reason: 'Основная карточка находится со стороны входа по результатам проверки на месте.',
      }),
    });
    expect(decision.status).toBe(201);
    const confirmed = await read(casePath, reviewerAuth);
    expect(confirmed).toMatchObject({ state: 'confirmed', current_decision: { primary_poi_id: poiIds[0] } });

    await applyTravelDemoVersion({ ...databases, travelerId: account.id, startedAt: new Date() }, {
      ...fixture,
      globalPoiDuplicate: { ...fixture.globalPoiDuplicate, state: 'pending' },
    });
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await read(casePath, reviewerAuth)).toEqual(confirmed);
    expect(await read(statusPath, auth)).toMatchObject({ state: 'confirmed' });
    expect(await read(`/pois/${poiIds[1]}`)).toMatchObject({ poi_id: poiIds[1], primary_poi_id: poiIds[0] });
    expect(await Promise.all(tripPaths.map(path => read(path)))).toEqual(cards);
    expect(await read(`/catalog/trips/${poiDuplicatesVersion.globalPoiDuplicate.duplicateTripId}`)).toEqual(former);
    expect(await app.get(IdentityService).canModeratePois(fixture.poiModerator.id)).toBe(false);
  }
  finally {
    await identity.transaction(client => client.query(`DELETE FROM identity.user_roles WHERE (user_id, role_code) = ($1, 'poi_moderator')`, [reviewer.id]));
  }
}, 120_000);

it('adds standalone places to the author and public listings without replacing manual changes on resume', async () => {
  const filename = '0055-standalone-poi-publications.json';
  const catalogBefore = await read('/catalog/trips?limit=100');
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const [approved, pending] = standalonePoisVersion.standalonePoiPublications;
  const service = app.get(PoiPublicationsService);
  const own = await service.list(account.id, { scope: 'mine', cursor: undefined, limit: 100 });
  const publicPlace = own.items.find(item => item.draft.name === approved!.name);
  const pendingPlace = own.items.find(item => item.draft.name === pending!.name);
  expect(publicPlace).toMatchObject({ state: 'published', has_publication: true });
  expect(pendingPlace).toMatchObject({ state: 'pending', has_publication: false });
  const publicPlaces = await read<{ items: { poi_id: string; author_user_id?: string }[] }>(`/poi-publications/author/${account.id}?limit=100`);
  expect(publicPlaces.items).toContainEqual(expect.objectContaining({ poi_id: publicPlace!.poi_id, author_user_id: account.id }));
  expect(publicPlaces.items.some(item => item.poi_id === pendingPlace!.poi_id)).toBe(false);
  expect(await app.get(IdentityService).canModeratePois(standalonePoisVersion.poiModerator.id)).toBe(false);

  const opened = await service.cancel(account.id, pendingPlace!.poi_id, randomUUID(), {
    workflow_revision_id: pendingPlace!.workflow_revision_id!,
  });
  const edited = await service.save(account.id, pendingPlace!.poi_id, randomUUID(), {
    workflow_revision_id: opened.workflow_revision_id,
    category_id: opened.draft.category_id,
    name: 'Моя правка точки встречи',
    description: opened.draft.description,
    position: opened.draft.position,
    media_ids: [],
  });
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [standalonePoisVersion.version]);
  }
  finally {
    await travel.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await service.get(account.id, pendingPlace!.poi_id)).toEqual(edited);
  expect(await read('/catalog/trips?limit=100')).toEqual(catalogBefore);
}, 120_000);

it('adds a private trip with an independent stop and a linked place for POI proposals', async () => {
  const filename = '0056-poi-route-proposal.json';
  const [fixture] = poiRouteProposalVersion.trips;
  const catalogBefore = await read('/catalog/trips?limit=100');
  const personalPath = '/me/trips?collection=created&status=draft&limit=100';
  const personalBefore = await read<{ items: Trip[] }>(personalPath, auth);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const draftPath = `/trips/${fixture!.id}/draft`;
  const draft = await read<Trip & { days: { route_id: string }[] }>(draftPath, auth);
  const routePath = `/routes/${draft.days[0]!.route_id}`;
  const route = await read<{ points: { name: string; poi_id?: string }[] }>(routePath, auth);
  expect(route.points.map(point => point.name)).toEqual(fixture!.days[0]!.stops.map(stop => stop.name));
  expect(route.points[0]?.poi_id).toBeUndefined();
  const linkedId = route.points[1]?.poi_id;
  expect(linkedId).toBeTruthy();
  expect(await read(`/pois/${linkedId}`, auth)).toMatchObject({ name: fixture!.pois[0]!.name, visibility: 'trip' });
  expect((await fetch(`${base}/pois/${linkedId}`)).status).toBe(404);

  const updated = await fetch(`${base}/trips/${fixture!.id}`, {
    method: 'PATCH',
    headers: {
      ...auth,
      origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ trip_revision_id: draft.trip_revision_id, title: 'Вечерняя прогулка вдоль Томи' }),
  });
  expect(updated.status).toBe(200);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(draftPath, auth)).toMatchObject({ title: 'Вечерняя прогулка вдоль Томи' });
  expect(await read(routePath, auth)).toEqual(route);
  expect(await read('/catalog/trips?limit=100')).toEqual(catalogBefore);
  expect((await read<{ items: Trip[] }>(personalPath, auth)).items.map(item => item.trip_id).sort())
    .toEqual([...personalBefore.items.map(item => item.trip_id), fixture!.id].sort());
}, 120_000);

it('adds an approved place for discussion and preserves its new activity on demo replay', async () => {
  const filename = '0057-standalone-poi-publications.json';
  const catalogBefore = await read('/catalog/trips?limit=100');
  const personalBefore = await read('/me/trips?collection=created&limit=100', auth);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const [fixture] = poiDiscussionVersion.standalonePoiPublications;
  const places = await read<{ items: { name: string; poi_id: string }[] }>(`/poi-publications/author/${account.id}?limit=100`);
  const place = places.items.find(item => item.name === fixture!.name);
  expect(place).toBeDefined();
  const path = `/pois/${place!.poi_id}`;
  expect(await read(path)).toMatchObject({ name: fixture!.name });
  const initial = await read<{ position_revision_id: string }>(`${path}/discussion`);
  expect(initial).toMatchObject({ items: [], metrics: { likes: 0, comments: 0, liked: false } });
  const mutation = `?position_revision_id=${initial.position_revision_id}`;
  const headers = {
    ...auth,
    origin,
    'content-type': 'application/json',
    'idempotency-key': randomUUID(),
  };
  const created = await fetch(`${base}${path}/comments${mutation}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ text: 'Удобное место встречи перед прогулкой.' }),
  });
  expect(created.status).toBe(201);
  const { id } = await created.json() as { id: string };
  expect((await fetch(`${base}${path}/like${mutation}`, { method: 'PUT', headers })).status).toBe(200);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(`${path}/discussion`)).toMatchObject({
    items: [{ id, text: 'Удобное место встречи перед прогулкой.' }],
    metrics: { likes: 1, comments: 1, liked: false },
    position_revision_id: initial.position_revision_id,
  });
  expect(await read('/catalog/trips?limit=100')).toEqual(catalogBefore);
  expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personalBefore);
}, 120_000);

it('adds an approved place to save and preserves a personal bookmark on demo replay', async () => {
  const filename = '0058-standalone-poi-publications.json';
  const catalogBefore = await read('/catalog/trips?limit=100');
  const personalBefore = await read('/me/trips?collection=created&limit=100', auth);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const [fixture] = poiSaveVersion.standalonePoiPublications;
  const places = await read<{ items: { name: string; poi_id: string }[] }>(`/poi-publications/author/${account.id}?limit=100`);
  const place = places.items.find(item => item.name === fixture!.name);
  expect(place).toBeDefined();
  const bookmarkPath = `/me/saved-pois/${place!.poi_id}`;
  expect(await read(bookmarkPath, auth)).toEqual({ saved: false });
  const saved = await fetch(`${base}${bookmarkPath}`, {
    method: 'PUT',
    headers: { ...auth, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ saved: true }),
  });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({ saved: true });

  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(bookmarkPath, auth)).toEqual({ saved: true });
  expect(await read('/me/saved-pois', auth)).toMatchObject({
    items: [{ poi_id: place!.poi_id, name: fixture!.name, position: fixture!.position }],
    next_cursor: null,
  });
  expect(await read('/catalog/trips?limit=100')).toEqual(catalogBefore);
  expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personalBefore);
}, 120_000);

it('adds a public bookmark threshold and preserves a removed bookmark on demo replay', async () => {
  const filename = '0059-standalone-poi-publications.json';
  const catalogBefore = await read('/catalog/trips?limit=100');
  const personalBefore = await read('/me/trips?collection=created&limit=100', auth);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const [fixture] = poiSaveCountVersion.standalonePoiPublications;
  const places = await read<{ items: { name: string; poi_id: string }[] }>(`/poi-publications/author/${account.id}?limit=100`);
  const place = places.items.find(item => item.name === fixture!.name);
  expect(place).toBeDefined();
  const worker = app.get(PoiSaveCountRefreshWorker);
  const date = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const saveCountPath = `/pois/${place!.poi_id}/save-count`;
  expect(await worker.refresh(date(1), 'now')).toBe(true);
  expect(await read(saveCountPath)).toEqual({ saved_count_floor: 10 });

  const [userId] = fixture!.savedBy;
  const saves = app.get(PoiSaves);
  expect(await saves.has(userId!, place!.poi_id)).toBe(true);
  await saves.set({ userId: userId!, confirmSession: async () => {} }, place!.poi_id, false);
  const resume = async () => {
    const travel = new pg.Client({ connectionString: databases.travelUrl });
    await travel.connect();
    try {
      await travel.query('SET ROLE tropio_travel_runtime');
      await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [poiSaveCountVersion.version]);
    }
    finally {
      await travel.end();
    }
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  };
  await resume();
  expect(await saves.has(userId!, place!.poi_id)).toBe(false);
  expect(await read(saveCountPath)).toEqual({ saved_count_floor: 10 });
  expect(await worker.refresh(date(2), 'now')).toBe(true);
  expect(await read(saveCountPath)).toEqual({ saved_count_floor: null });
  const placePath = `/pois/${place!.poi_id}`;
  const ownPlace = await read<{ poi_revision_id: string }>(placePath, auth);
  const deleted = await fetch(`${base}${placePath}`, {
    method: 'DELETE',
    headers: {
      ...auth,
      'origin': origin,
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ poi_revision_id: ownPlace.poi_revision_id }),
  });
  expect(deleted.status).toBe(204);
  await resume();
  expect((await fetch(base + saveCountPath)).status).toBe(404);
  expect(await read('/catalog/trips?limit=100')).toEqual(catalogBefore);
  expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personalBefore);
}, 120_000);

it('adds distinct private trip uses and preserves manual draft edits on demo replay', async () => {
  const filename = '0060-standalone-poi-publications.json';
  const catalogBefore = await read('/catalog/trips?limit=100');
  const personalBefore = await read('/me/trips?collection=created&limit=100', auth);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const [fixture] = poiTripUseCountVersion.standalonePoiPublications;
  const trips = fixture!.usedInTrips;
  const places = await read<{ items: { name: string; poi_id: string }[] }>(`/poi-publications/author/${account.id}?limit=100`);
  const place = places.items.find(item => item.name === fixture!.name);
  expect(place).toBeDefined();
  const counts = await app.get(GeoDatabase).transaction(async (client) => {
    const { rows } = await client.query(
      'SELECT count(*)::int AS links, count(DISTINCT added_by_user_id)::int AS accounts FROM geo.trip_pois WHERE poi_id = $1 AND trip_id = ANY($2::uuid[])',
      [place!.poi_id, trips.map(({ tripId }) => tripId)],
    );
    return rows[0];
  });
  expect(counts).toEqual({ links: 11, accounts: 10 });
  const countPath = `/pois/${place!.poi_id}/trip-use-count`;
  const worker = app.get(PoiTripUseCountRefreshWorker);
  const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  expect(await worker.refresh(day, 'now')).toBe(true);
  expect(await read(countPath)).toEqual({ trip_use_count_floor: 10 });

  const { ownerId, tripId } = trips[0]!;
  const travel = app.get(TravelService);
  const draft = await travel.readDraft(ownerId, tripId);
  const owner = { userId: ownerId, confirmSession: async () => {} };
  const title = 'Прогулка после лекции';
  await travel.updateTrip(owner, tripId, randomUUID(), updateTripInput({ trip_revision_id: draft.trip_revision_id, title }));

  const client = new pg.Client({ connectionString: databases.travelUrl });
  await client.connect();
  try {
    await client.query('SET ROLE tropio_travel_runtime');
    await client.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [poiTripUseCountVersion.version]);
  }
  finally {
    await client.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await travel.readDraft(ownerId, tripId)).toMatchObject({ title });
  expect(await read(countPath)).toEqual({ trip_use_count_floor: 10 });
  expect(await read('/catalog/trips?limit=100')).toEqual(catalogBefore);
  expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personalBefore);
}, 120_000);

it('adds a place for measuring views and preserves the author total on demo replay', async () => {
  const filename = '0061-standalone-poi-publications.json';
  const catalogBefore = await read('/catalog/trips?limit=100');
  const personalBefore = await read('/me/trips?collection=created&limit=100', auth);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const [fixture] = poiViewsVersion.standalonePoiPublications;
  const places = await read<{ items: { name: string; poi_id: string }[] }>(`/poi-publications/author/${account.id}?limit=100`);
  const place = places.items.find(item => item.name === fixture!.name);
  expect(place).toBeDefined();
  const poiId = place!.poi_id;
  const statsPath = `/me/poi-view-counts?poi_ids=${poiId}`;
  expect(await read(statsPath, auth)).toEqual({ items: [{ poi_id: poiId, views: 0 }] });

  const viewer = {
    id: randomUUID(),
    email: 'terrace-viewer@tropio.test',
    displayName: 'Гость террасы',
    password: account.password,
  };
  await ensureLocalDemoAccount(databases.identityUrl, viewer);
  const viewerAuth = await session(viewer);
  const recorded = await fetch(`${base}/pois/${poiId}/views`, {
    method: 'POST',
    headers: { ...viewerAuth, origin },
  });
  expect(recorded.status).toBe(204);
  expect(await read(statsPath, auth)).toEqual({ items: [{ poi_id: poiId, views: 1 }] });

  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(statsPath, auth)).toEqual({ items: [{ poi_id: poiId, views: 1 }] });
  expect(await read('/catalog/trips?limit=100')).toEqual(catalogBefore);
  expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personalBefore);
}, 120_000);

it('adds an approved place for notifications without generating historical notifications', async () => {
  const filename = '0062-standalone-poi-publications.json';
  const catalogBefore = await read('/catalog/trips?limit=100');
  const personalBefore = await read('/me/trips?collection=created&limit=100', auth);
  const notificationsPath = '/notifications?include_poi_activity=true';
  const previous = await read(notificationsPath, auth);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  for (let replay = 0; replay < 2; replay++) {
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    const [fixture] = poiNotificationsVersion.standalonePoiPublications;
    const places = await read<{ items: { name: string; poi_id: string }[] }>(`/poi-publications/author/${account.id}?limit=100`);
    const place = places.items.find(item => item.name === fixture!.name);
    expect(place).toBeDefined();
    expect(await read(`/pois/${place!.poi_id}`)).toMatchObject({ name: fixture!.name });
    expect(await read(notificationsPath, auth)).toEqual(previous);
    expect(await read('/catalog/trips?limit=100')).toEqual(catalogBefore);
    expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personalBefore);
  }
}, 120_000);

it('adds a place for author statistics and keeps a removed bookmark removed on demo replay', async () => {
  const filename = '0063-standalone-poi-publications.json';
  const catalogBefore = await read('/catalog/trips?limit=100');
  const personalBefore = await read('/me/trips?collection=created&limit=100', auth);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const [fixture] = poiStatisticsVersion.standalonePoiPublications;
  const places = await read<{ items: { name: string; poi_id: string }[] }>(`/poi-publications/author/${account.id}?limit=100`);
  const place = places.items.find(item => item.name === fixture!.name);
  expect(place).toBeDefined();
  const poiId = place!.poi_id;
  const bookmarks = app.get(PoiSaveCountRefreshWorker);
  const trips = app.get(PoiTripUseCountRefreshWorker);
  const date = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const statistics = {
    poi_id: poiId,
    views: 0,
    likes: 0,
    comments: 0,
    saves: 7,
    trip_use_count_floor: null,
  };
  const path = `/me/pois/${poiId}/statistics`;
  expect(await bookmarks.refresh(date(3))).toBe(true);
  expect(await trips.refresh(date(2))).toBe(true);
  expect(await read(path, auth)).toEqual(statistics);
  expect(await read(`/pois/${poiId}/save-count`)).toEqual({ saved_count_floor: null });
  expect(await read(`/pois/${poiId}/trip-use-count`)).toEqual({ trip_use_count_floor: null });

  const response = await fetch(`${base}/me/saved-pois/${poiId}`, {
    method: 'PUT',
    headers: { ...auth, 'origin': origin, 'content-type': 'application/json' },
    body: JSON.stringify({ saved: false }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ saved: false });
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [poiStatisticsVersion.version]);
  }
  finally {
    await travel.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(path, auth)).toEqual(statistics);
  expect(await bookmarks.refresh(date(4))).toBe(true);
  expect(await read(path, auth)).toEqual({ ...statistics, saves: 6 });
  expect(await read('/catalog/trips?limit=100')).toEqual(catalogBefore);
  expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personalBefore);
  const restored = await fetch(`${base}/me/saved-pois/${poiId}`, {
    method: 'PUT',
    headers: { ...auth, 'origin': origin, 'content-type': 'application/json' },
    body: JSON.stringify({ saved: true }),
  });
  expect(restored.status).toBe(200);
}, 120_000);

it('keeps fresh demo bookmarks out of the public threshold and preserves a manual removal on replay', async () => {
  const filename = '0064-standalone-poi-publications.json';
  const catalogBefore = await read('/catalog/trips?limit=100');
  const personalBefore = await read('/me/trips?collection=created&limit=100', auth);
  const database = app.get(SocialDatabase);
  const cutoff = () => database.transaction(async (client) => {
    const { rows } = await client.query<{ now: string }>('SELECT clock_timestamp()::text AS now');
    return rows[0]!.now;
  });
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const afterImport = await cutoff();

  const [fixture] = poiSaveIntegrityVersion.standalonePoiPublications;
  const { items } = await read<{ items: { name: string; poi_id: string }[] }>(`/poi-publications/author/${account.id}?limit=100`);
  const place = items.find(item => item.name === fixture!.name);
  expect(place).toBeDefined();
  const poiId = place!.poi_id;
  const bookmarks = app.get(PoiSaveCountRefreshWorker);
  const startedAt = Date.now();
  const date = (offset: number) => new Date(startedAt + offset * 86_400_000).toISOString().slice(0, 10);
  const publicPath = `/pois/${poiId}/save-count`;
  const authorPath = `/me/pois/${poiId}/statistics`;
  const setBookmark = async (saved: boolean) => {
    const response = await fetch(`${base}/me/saved-pois/${poiId}`, {
      method: 'PUT',
      headers: { ...auth, 'origin': origin, 'content-type': 'application/json' },
      body: JSON.stringify({ saved }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ saved });
  };
  expect(await bookmarks.refresh(date(5))).toBe(true);
  expect(await read(authorPath, auth)).toMatchObject({ poi_id: poiId, saves: 10 });
  expect(await read(publicPath)).toEqual({ saved_count_floor: null });
  expect((await fetch(base + authorPath)).status).toBe(401);

  await setBookmark(false);
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [poiSaveIntegrityVersion.version]);
  }
  finally {
    await travel.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await app.get(PoiSaves).has(account.id, poiId)).toBe(false);
  expect(await bookmarks.refresh(date(6), afterImport)).toBe(true);
  expect(await read(authorPath, auth)).toMatchObject({ poi_id: poiId, saves: 9 });

  await setBookmark(true);
  expect(await bookmarks.refresh(date(7), afterImport)).toBe(true);
  expect(await read(authorPath, auth)).toMatchObject({ poi_id: poiId, saves: 10 });
  expect(await read(publicPath)).toEqual({ saved_count_floor: null });
  const afterResave = await cutoff();
  expect(await bookmarks.refresh(date(7), afterResave)).toBe(false);
  expect(await read(publicPath)).toEqual({ saved_count_floor: null });
  expect(await bookmarks.refresh(date(8), afterResave)).toBe(true);
  expect(await read(publicPath)).toEqual({ saved_count_floor: 10 });
  expect(await read(publicPath, auth)).toEqual({ saved_count_floor: 10 });
  expect(await read('/catalog/trips?limit=100')).toEqual(catalogBefore);
  expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personalBefore);
}, 120_000);

it('adds public and private place ratings and preserves a manual edit on replay', async () => {
  const filename = '0065-poi-ratings.json';
  const catalogBefore = await read('/catalog/trips?limit=100');
  const personalBefore = await read('/me/trips?collection=created&limit=100', auth);
  const { items } = await read<{ items: { name: string; poi_id: string }[] }>(`/poi-publications/author/${account.id}?limit=100`);
  const source = poiStatisticsVersion.standalonePoiPublications[0]!;
  const rated = items.find(item => item.name === source.name)!;
  const empty = items.find(item => item.name === poiSaveIntegrityVersion.standalonePoiPublications[0]!.name)!;
  const publicPath = `/pois/${rated.poi_id}/rating`;
  expect(await read(publicPath)).toMatchObject({ summary: { average: null, count: 0 }, my_rating: null });
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(publicPath)).toMatchObject({ summary: { average: 4.5, count: 2 }, my_rating: null });
  expect(await read(`/pois/${empty.poi_id}/rating`)).toMatchObject({ summary: { average: null, count: 0 } });

  const ratings = app.get(PoiRatings);
  const context = { poiId: rated.poi_id };
  const [publicVote, , privateVote] = poiRatingsVersion.poiRatings.votes;
  const personal = await ratings.read({ ...context, tripId: privateVote!.tripId! }, privateVote!.userId);
  expect(personal).toMatchObject({ summary: null, public_epoch: null, my_rating: { score: 2, visibility: 'private' } });
  const current = await ratings.read(context, publicVote!.userId);
  expect(current.my_rating).toMatchObject({ score: 5, visibility: 'public' });
  const edited = await ratings.write(context, publicVote!.userId, {
    score: 3,
    key: randomUUID(),
    positionRevisionId: current.position_revision_id,
    publicEpoch: current.public_epoch!,
    expectedRatingRevisionId: current.my_rating!.revision_id,
  });
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [poiRatingsVersion.version]);
  }
  finally {
    await travel.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await ratings.read(context, publicVote!.userId)).toEqual(edited);
  expect(await read(publicPath)).toMatchObject({ summary: { average: 3.5, count: 2 }, my_rating: null });
  expect(await read('/catalog/trips?limit=100')).toEqual(catalogBefore);
  expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personalBefore);
}, 120_000);

it('organizes existing bookmarks into private collections and preserves manual changes on replay', async () => {
  const filename = '0066-poi-collections.json';
  const catalogBefore = await read('/catalog/trips?limit=100');
  const personalBefore = await read('/me/trips?collection=created&limit=100', auth);
  const savedBefore = await read<{ items: { name: string; poi_id: string }[] }>('/me/saved-pois?limit=100', auth);
  const firstPlace = savedBefore.items.find(item => item.name === poiStatisticsVersion.standalonePoiPublications[0]!.name)!;
  const sharedPlace = savedBefore.items.find(item => item.name === poiSaveIntegrityVersion.standalonePoiPublications[0]!.name)!;
  const [first, second] = poiCollectionsVersion.poiCollections;
  const collectionPath = '/me/poi-collections';
  const listCollections = async () => (await read<{ items: { collection_id: string; name: string }[] }>(collectionPath, auth)).items;
  const placesIn = async (id: string) => {
    const { items } = await read<{ items: { poi_id: string }[] }>(collectionPath + '/' + id + '/places', auth);
    return items.map(place => place.poi_id).sort();
  };
  const listedBefore = await listCollections();
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const listed = await listCollections();
  expect(listed).toHaveLength(listedBefore.length + 2);
  const firstCollection = listed.find(collection => collection.name === first!.name)!;
  const secondCollection = listed.find(collection => collection.name === second!.name)!;
  expect(await placesIn(firstCollection.collection_id)).toEqual([firstPlace.poi_id, sharedPlace.poi_id].sort());
  expect(await placesIn(secondCollection.collection_id)).toEqual([sharedPlace.poi_id]);
  expect(await read('/me/saved-pois?limit=100', auth)).toEqual(savedBefore);

  const renamed = { ...firstCollection, name: 'Мои места в Томске' };
  const rename = await fetch(base + collectionPath + '/' + firstCollection.collection_id, {
    method: 'PATCH',
    headers: { ...auth, 'origin': origin, 'content-type': 'application/json' },
    body: JSON.stringify({ name: renamed.name }),
  });
  expect(rename.status).toBe(200);
  expect(await rename.json()).toEqual(renamed);
  const remove = await fetch(base + collectionPath + '/' + secondCollection.collection_id, {
    method: 'DELETE',
    headers: { ...auth, origin },
  });
  expect(remove.status).toBe(204);
  const removePlace = await fetch(base + collectionPath + '/' + firstCollection.collection_id + '/places/' + sharedPlace.poi_id, {
    method: 'DELETE',
    headers: { ...auth, origin },
  });
  expect(removePlace.status).toBe(204);
  expect(await placesIn(firstCollection.collection_id)).toEqual([firstPlace.poi_id]);
  expect(await read('/me/saved-pois?limit=100', auth)).toEqual(savedBefore);
  const unsave = (confirmation?: string) => fetch(base + '/me/saved-pois/' + firstPlace.poi_id, {
    method: 'PUT',
    headers: { ...auth, 'origin': origin, 'content-type': 'application/json' },
    body: JSON.stringify({ saved: false, ...(confirmation && { removal_confirmation: confirmation }) }),
  });
  const warning = await unsave();
  expect(warning.status).toBe(409);
  const conflict = await warning.json() as { removal_confirmation: string };
  expect(conflict).toMatchObject({ code: 'POI_SAVE_COLLECTIONS_CHANGED', collection_count: 1 });
  expect((await unsave(conflict.removal_confirmation)).status).toBe(200);
  const savedAfterEdit = await read('/me/saved-pois?limit=100', auth);
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [poiCollectionsVersion.version]);
  }
  finally {
    await travel.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await listCollections()).toEqual(
    listed.filter(collection => collection.collection_id !== secondCollection.collection_id)
      .map(collection => collection.collection_id === firstCollection.collection_id ? renamed : collection),
  );
  expect(await placesIn(firstCollection.collection_id)).toEqual([]);
  expect(await read('/me/saved-pois?limit=100', auth)).toEqual(savedAfterEdit);
  expect(await read('/catalog/trips?limit=100')).toEqual(catalogBefore);
  expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personalBefore);
}, 120_000);

it('adds an author subscription and delivers only the new site after it, preserving a manual unsubscribe on replay', async () => {
  const filename = '0067-poi-author-subscription.json';
  const { authorId, previousPlace, newPlace } = poiAuthorSubscriptionVersion.poiAuthorSubscription;
  const catalogBefore = await read('/catalog/trips?limit=100');
  const personalBefore = await read('/me/trips?collection=created&limit=100', auth);
  const savedBefore = await read('/me/saved-pois?limit=100', auth);
  const list = '/me/poi-author-subscriptions';
  const status = `${list}/${authorId}`;
  const inbox = '/notifications?include_poi_author_subscriptions=true';
  expect(await read(status, auth)).toEqual({ subscribed: false });
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await read(status, auth)).toEqual({ subscribed: true });
  expect(await read(list, auth)).toMatchObject({ items: [{ author_id: authorId, author: { display_name: 'Анна Лебедева' } }] });
  expect(await read(`/poi-publications/author/${authorId}?limit=100`)).toMatchObject({
    items: expect.arrayContaining([{ name: previousPlace.name }, { name: newPlace.name }].map(item => expect.objectContaining(item))),
  });
  const intake = app.get(PoiAuthorSubscriptionIntake);
  const notices = async () => (await read<{ items: { kind: string; poi_name?: string }[] }>(inbox, auth)).items
    .filter(item => item.kind === 'poi_author_first_publication');
  for (let attempt = 0; attempt < 16 && !(await notices()).length; attempt++) {
    await intake.run();
  }
  const delivered = await notices();
  expect(delivered).toEqual([expect.objectContaining({ poi_name: newPlace.name, author_name: 'Анна Лебедева' })]);

  expect((await fetch(base + status, {
    method: 'PUT',
    headers: { ...auth, 'origin': origin, 'content-type': 'application/json' },
    body: JSON.stringify({ subscribed: false }),
  })).status).toBe(200);
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [poiAuthorSubscriptionVersion.version]);
  }
  finally {
    await travel.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  await intake.run();
  expect(await read(status, auth)).toEqual({ subscribed: false });
  expect(await notices()).toEqual(delivered);
  expect(await read('/me/saved-pois?limit=100', auth)).toEqual(savedBefore);
  expect(await read('/catalog/trips?limit=100')).toEqual(catalogBefore);
  expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personalBefore);
}, 120_000);

it('adds place moderation examples and keeps a manual photo decision when the version resumes', async () => {
  const filename = '0068-poi-report-moderation.json';
  const { authorId, place, markerTrip, routeTrip } = poiReportModerationVersion.poiReportModeration;
  const { id: moderatorId } = poiReportModerationVersion.poiModerator;
  const readCatalog = async () => (await read<{ items: { trip_id: string }[] }>('/catalog/trips?limit=100')).items;
  const catalogBefore = await readCatalog();
  const personalBefore = await read('/me/trips?collection=created&limit=100', auth);

  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const { items } = await read<{ items: { poi_id: string; name: string }[] }>(`/poi-publications/author/${authorId}?limit=100`);
  const seededPlace = items.find(item => item.name === place.name)!;
  expect(seededPlace).toBeDefined();
  const placePath = `/pois/${seededPlace.poi_id}`;
  const card = await read<{ media: { media_id: string; href: string }[] }>(placePath);
  expect(card.media).toHaveLength(2);
  const [reported, other] = card.media;
  const tripIds = [markerTrip.id, routeTrip.id];
  const catalogAfter = await readCatalog();
  expect(catalogAfter.map(item => item.trip_id)).toEqual(expect.arrayContaining(tripIds));
  expect(catalogAfter.filter(item => !tripIds.includes(item.trip_id))).toEqual(catalogBefore);
  expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personalBefore);
  const markerPath = `/catalog/trips/${markerTrip.id}`;
  const routePath = `/catalog/trips/${routeTrip.id}/route-view`;
  expect(await read(markerPath)).toMatchObject({ pois: [expect.objectContaining({ poi_id: seededPlace.poi_id })] });
  const route = await read(routePath);
  const dependencies = await app.get(GeoDatabase).transaction(client => client.query(
    'SELECT FROM geo.route_poi_dependencies WHERE poi_id = $1', [seededPlace.poi_id],
  ));
  expect(dependencies.rowCount).toBe(1);

  const reports = app.get(PoiReportsService);
  const identity = app.get(IdentityDatabase);
  expect(await app.get(IdentityService).canModeratePois(moderatorId)).toBe(false);
  await identity.transaction(client => client.query(
    `INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, 'poi_moderator')`, [moderatorId],
  ));
  try {
    const queue = await reports.cases(moderatorId, {
      state: 'under_review',
      priority: true,
      limit: 1,
      cursor: undefined,
    });
    const opened = await reports.detail(moderatorId, queue.items[0]!.case_id, { limit: 10, cursor: undefined });
    expect(opened).toMatchObject({
      reason: 'privacy_disclosure',
      materials: { target: { kind: 'photo', media_id: reported!.media_id }, reports: [{ report_id: expect.any(String) }] },
    });
    expect(opened.available_actions).toContain('hide_photo');
    const statusPath = `/poi-reports/${opened.materials!.reports[0]!.report_id}`;
    expect(await read(statusPath, auth)).toMatchObject({ state: 'under_review' });

    await reports.decide(moderatorId, opened.case_id, randomUUID(), decidePoiReportInput({
      action: 'hide_photo',
      case_revision_id: opened.case_revision_id,
      report_revision_id: opened.report_revision_id,
      author_reason: 'privacy_disclosure',
      media_id: reported!.media_id,
      basis: 'Проверили обращение и скрыли выбранное фото.',
    }));
    const publications = app.get(PoiPublicationsService);
    const owner = await publications.get(authorId, seededPlace.poi_id);
    const edited = await publications.save(authorId, seededPlace.poi_id, randomUUID(), {
      workflow_revision_id: owner.workflow_revision_id,
      category_id: owner.draft.category_id,
      name: owner.draft.name,
      description: 'Путь к площадке проходит по верхней тропе.',
      position: owner.draft.position,
      media_ids: [other!.media_id],
    });
    const travel = new pg.Client({ connectionString: databases.travelUrl });
    await travel.connect();
    try {
      await travel.query('SET ROLE tropio_travel_runtime');
      await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [poiReportModerationVersion.version]);
    }
    finally {
      await travel.end();
    }
    expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
    expect(await read(statusPath, auth)).toMatchObject({ state: 'resolved', outcome: 'photo_hidden' });
    expect(await read(placePath)).toMatchObject({ media: [other] });
    expect((await fetch(new URL(reported!.href, base))).status).toBe(404);
    expect(await publications.get(authorId, seededPlace.poi_id)).toMatchObject(edited);
    expect(await read(routePath)).toEqual(route);
    expect(await readCatalog()).toEqual(catalogAfter);
    expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personalBefore);
    expect((await reports.cases(moderatorId, {
      state: 'under_review',
      priority: true,
      limit: 1,
      cursor: undefined,
    })).items).toEqual([]);
  }
  finally {
    await identity.transaction(client => client.query(
      `DELETE FROM identity.user_roles WHERE (user_id, role_code) = ($1, 'poi_moderator')`, [moderatorId],
    ));
  }
}, 120_000);

it('adds a second page to the author showcase and preserves manual changes when the version resumes', async () => {
  const filename = '0069-poi-author-showcase.json';
  const { authorId, places } = poiAuthorShowcaseVersion.poiAuthorShowcase;
  const [covered, uncovered] = places;
  const path = `/poi-publications/author/${authorId}`;
  type Showcase = {
    items: { poi_id: string; name: string; cover?: { media_id: string; href: string } }[];
    next_cursor: string | null;
    total: number;
  };
  const before = await read<Showcase>(path);
  const catalog = await read('/catalog/trips?limit=100');
  const personal = await read('/me/trips?collection=created&limit=100', auth);
  await copyFile(new URL('../../fixtures/demo/' + filename, import.meta.url), join(fixtureDirectory, filename));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);

  const first = await read<Showcase>(path + '?limit=3');
  expect(first).toMatchObject({ total: before.total + places.length, next_cursor: expect.any(String) });
  expect(first.items).toHaveLength(3);
  const second = await read<Showcase>(path + '?limit=3&cursor=' + encodeURIComponent(first.next_cursor!));
  const all = [...first.items, ...second.items];
  expect(new Set(all.map(({ poi_id }) => poi_id)).size).toBe(all.length);
  expect(all.map(({ name }) => name).slice(0, 2)).toEqual(places.map(({ name }) => name).reverse());
  const withCover = all.find(item => item.name === covered!.name)!;
  const withoutCover = all.find(item => item.name === uncovered!.name)!;
  expect(withCover).toMatchObject({ cover: { href: expect.any(String) } });
  expect(withoutCover).not.toHaveProperty('cover');

  const publications = app.get(PoiPublicationsService);
  const owner = await publications.get(authorId, withCover.poi_id);
  const edited = await publications.save(authorId, withCover.poi_id, randomUUID(), {
    workflow_revision_id: owner.workflow_revision_id,
    category_id: owner.draft.category_id,
    name: owner.draft.name,
    description: 'На прогулке держись тропы вдоль опушки.',
    position: owner.draft.position,
    media_ids: owner.draft.media.map(photo => photo.media_id),
  });
  const published = await publications.get(authorId, withoutCover.poi_id);
  await publications.withdraw(authorId, withoutCover.poi_id, randomUUID(), {
    workflow_revision_id: published.workflow_revision_id!,
  });

  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    await travel.query('UPDATE travel.local_demo_versions SET applied_at = NULL WHERE version = $1', [poiAuthorShowcaseVersion.version]);
  }
  finally {
    await travel.end();
  }
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const resumed = await read<Showcase>(path);
  expect(resumed.total).toBe(first.total - 1);
  expect(resumed.items).toEqual(expect.arrayContaining([withCover]));
  expect(resumed.items.map(item => item.poi_id)).not.toContain(withoutCover.poi_id);
  expect(await publications.get(authorId, withCover.poi_id)).toMatchObject(edited);
  expect(await read('/catalog/trips?limit=100')).toEqual(catalog);
  expect(await read('/me/trips?collection=created&limit=100', auth)).toEqual(personal);
}, 120_000);

it('resumes an interrupted new version and rejects changes to its original file', async () => {
  const organizer = { id: randomUUID(), email: 'next-organizer@tropio.test', displayName: 'Следующий организатор' };
  const trip = {
    ...versionOne.trips[0],
    id: randomUUID(),
    slug: 'next-organizer-draft',
    owner: 'company',
    status: 'draft',
  };
  const version = poiAuthorShowcaseVersion.version + 1;
  const content = JSON.stringify({ version, organizer, trips: [trip] });
  const file = join(fixtureDirectory, `${String(version).padStart(4, '0')}-add-trip.json`);
  await writeFile(file, content);
  const missingGeo = new URL(databases.geoUrl);
  missingGeo.pathname = '/unavailable_demo_' + randomUUID().replaceAll('-', '');
  await expect(applyLocalDemoData({ ...databases, geoUrl: missingGeo.href }, fixtureDirectory)).rejects.toThrow();
  const travel = new pg.Client({ connectionString: databases.travelUrl });
  await travel.connect();
  try {
    await travel.query('SET ROLE tropio_travel_runtime');
    const history = () => travel.query('SELECT version, applied_at FROM travel.local_demo_versions ORDER BY version');
    expect((await history()).rows).toEqual([
      ...Array.from({ length: version - 1 }, (_, index) => ({ version: index + 1, applied_at: expect.any(Date) })),
      { version, applied_at: null },
    ]);
    expect((await travel.query('SELECT id FROM travel.trips WHERE owner_user_id = $1', [organizer.id])).rows)
      .toEqual([{ id: trip.id }]);
    await writeFile(file, content + '\n');
    await expect(applyLocalDemoData(databases, fixtureDirectory)).rejects.toThrow(/История локальных демонстрационных данных/);
    await writeFile(file, content);
    await expect(applyLocalDemoData(databases, fixtureDirectory)).resolves.toBe(true);
    expect((await history()).rows[version - 1]).toEqual({ version, applied_at: expect.any(Date) });
    expect((await travel.query('SELECT id FROM travel.trips WHERE owner_user_id = $1', [organizer.id])).rows)
      .toEqual([{ id: trip.id }]);
    expect(await read<{ id: string }>(`/users/${organizer.id}`)).toMatchObject({ id: organizer.id, display_name: organizer.displayName });
  }
  finally {
    await travel.end();
  }
}, 120_000);

it('resumes before scheduling without reviving removed relationships or undoing manual edits and archives', async () => {
  const template = journeysVersion.journeys[0]!;
  const group = {
    ...template,
    id: randomUUID(),
    admissionMode: 'request',
    lifecycle: 'planned',
  } as const;
  const saved = {
    ...group,
    id: randomUUID(),
    ownerId: travelersVersion.travelers[0]!.id,
    confirmed: [],
    declined: [account.id],
    pending: [],
    favorite: true,
  };
  const archived = {
    ...group,
    id: randomUUID(),
    confirmed: [],
    pending: [],
  };
  const removedDemo = {
    ...archived,
    id: randomUUID(),
    ownerId: travelersVersion.travelers[0]!.id,
    admissionMode: 'open' as const,
    removed: [account.id],
  };
  const edited = { ...archived, id: randomUUID() };
  const remaining = { ...archived, id: randomUUID() };
  const version = poiAuthorShowcaseVersion.version + 2;
  const context = { ...databases, travelerId: account.id, startedAt: new Date() };
  const interrupted = [group, saved, removedDemo, archived, edited];
  const original = TravelService.prototype.updateTrip;
  const pause = vi.spyOn(TravelService.prototype, 'updateTrip').mockImplementation(function (this: TravelService, ...args) {
    if (args[3].patch.start_date) {
      throw new Error('Interrupted before scheduling');
    }
    return original.apply(this, args);
  });
  try {
    for (const journey of interrupted) {
      await expect(applyTravelDemoVersion(context, { version, journeys: [journey] })).rejects.toThrow('Interrupted before scheduling');
    }
  }
  finally {
    pause.mockRestore();
  }
  const headers = { ...auth, origin, 'content-type': 'application/json' };
  const rosterPath = '/trips/' + group.id + '/roster';
  type Entry = { id: string; user_id: string; status: string };
  const { items } = await read<{ items: Entry[] }>(rosterPath, auth);
  const removed = items.find(item => item.status === 'joined')!;
  const declined = items.find(item => item.status === 'pending')!;
  for (const [entry, action] of [[removed, 'remove'], [declined, 'decline']] as const) {
    expect((await fetch(base + rosterPath + '/' + entry.id, { method: 'PUT', headers, body: JSON.stringify({ action }) })).status).toBe(204);
  }
  const favoritePath = '/me/favorites/' + saved.id;
  expect(await read(favoritePath, auth)).toMatchObject({ saved: true });
  expect((await fetch(base + favoritePath, { method: 'PUT', headers, body: JSON.stringify({ saved: false }) })).status).toBe(200);
  expect((await fetch(base + '/trips/' + saved.id + '/applications', {
    method: 'POST',
    headers,
    body: JSON.stringify({ admission_mode: 'request' }),
  })).status).toBe(200);
  const removedDemoParticipation = '/catalog/participation?trip_ids=' + removedDemo.id;
  expect(await read(removedDemoParticipation, auth)).toMatchObject({ joined_trip_ids: [] });
  expect((await fetch(base + '/trips/' + removedDemo.id + '/applications', {
    method: 'POST',
    headers,
    body: JSON.stringify({ admission_mode: 'open' }),
  })).status).toBe(200);
  const title = 'Мои изменения до переноса дат';
  for (const trip of [archived, edited]) {
    const path = '/trips/' + trip.id;
    const draft = await read<Trip & { start_date: string | null }>(path + '/draft', auth);
    expect(draft.start_date).toBeNull();
    const archive = trip === archived;
    expect((await fetch(base + path + (archive ? '/archive' : ''), {
      method: archive ? 'POST' : 'PATCH',
      headers: { ...headers, 'idempotency-key': randomUUID() },
      body: JSON.stringify({ trip_revision_id: draft.trip_revision_id, ...(!archive && { title }) }),
    })).status).toBe(200);
  }
  await writeFile(join(fixtureDirectory, `${String(version).padStart(4, '0')}-personal-journeys.json`), JSON.stringify({ version, journeys: [...interrupted, remaining] }));
  expect(await applyLocalDemoData(databases, fixtureDirectory)).toBe(true);
  const after = await read<{ items: Entry[] }>(rosterPath, auth);
  expect(after.items).toEqual(items.filter(entry => entry.id !== removed.id && entry.id !== declined.id));
  expect(await read(favoritePath, auth)).toMatchObject({ saved: false });
  expect(await read('/catalog/participation?trip_ids=' + saved.id, auth)).toMatchObject({ trip_ids: [saved.id], joined_trip_ids: [] });
  expect(await read(removedDemoParticipation, auth)).toMatchObject({ joined_trip_ids: [removedDemo.id] });
  expect(await read('/trips/' + edited.id + '/draft', auth)).toMatchObject({ title, start_date: null });
  expect((await fetch(base + '/catalog/trips/' + archived.id)).status).toBe(404);
  expect(await read('/trips/' + remaining.id + '/draft', auth)).toMatchObject({ start_date: expect.any(String) });
}, 120_000);
