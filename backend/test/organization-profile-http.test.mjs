import {
  createHash,
  randomUUID,
} from 'node:crypto';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import {
  afterAll,
  beforeAll,
  expect,
  it,
  vi,
} from 'vitest';
import { createSocialCompletionStore } from '../events/social-completion-store.mjs';
import { createTravelCompletionSnapshot } from '../events/travel-completion-snapshot.mjs';
import { Organizations } from '../src/commerce/organizations.js';
import { BffProblem } from '../src/http/bff-problem.js';
import { CatalogService } from '../src/publication/catalog.service.js';
import { PublicationWorker } from '../src/publication/publication-worker.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import { runTripLifecycleTick } from '../src/travel/trip-lifecycle.js';
import {
  actor,
  approve,
  configureOrganizationAchievementsFixture,
  createPoi,
  draftBody,
  json,
  organizationAchievementsAdmin,
  owner,
  positions,
  routePath,
  send,
  server,
  visitor,
} from './geo-http-fixture.js';
import { tripCover } from './trip-cover-fixture.js';

configureOrganizationAchievementsFixture();

const firstDepartureGrade = { code: 'organization_departures_1', group: 'departures', threshold: 1 };
const nextDepartureGrade = { code: 'organization_departures_10', group: 'departures', threshold: 10 };
const firstParticipantGrade = { code: 'organization_participants_10', group: 'participants', threshold: 10 };
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
let travelPool;
let socialPool;
let store;
let source;
let admin;

beforeAll(async () => {
  const travelUrl = process.env.TROPIO_TRAVEL_TEST_DATABASE_URL;
  const socialUrl = process.env.TROPIO_SOCIAL_TEST_DATABASE_URL;
  if (!travelUrl || !socialUrl) {
    throw new Error('Use pnpm db:test:organization-profile to provision isolated PostgreSQL roles');
  }
  travelPool = new pg.Pool({ connectionString: travelUrl });
  socialPool = new pg.Pool({ connectionString: socialUrl });
  const { rows: [{ name }] } = await socialPool.query('SELECT current_database() AS name');
  expect(name).toMatch(/^tropio_organization_profile_test_[0-9a-f]{16}$/u);
  store = createSocialCompletionStore(socialPool);
  source = createTravelCompletionSnapshot(travelPool);
  admin = await organizationAchievementsAdmin(false);
});

afterAll(async () => {
  await Promise.all([socialPool?.end(), travelPool?.end()]);
});

function travel() {
  return server.app.get(TravelDatabase);
}

async function createOrganization(organizer, name) {
  const { id } = await json(await send('POST', '/admin/organizations', admin, {
    name,
    owner_user_id: organizer.id,
  }), 201);
  return { id, name };
}

async function publishDeparture(organization, organizer, date, { capacity = 4, poiId } = {}) {
  const templates = '/organizations/' + organization.id + '/templates';
  const template = await json(await send('POST', templates, organizer, {
    title: 'Путешествие вдоль Томи',
    description: 'Публичный выезд турфирмы',
    days: [{ description: 'Маршрут вдоль берега' }],
  }), 201);
  const departure = await json(await send('POST', templates + '/' + template.id + '/departures', organizer, {
    template_revision_id: template.template_revision_id,
    start_date: date,
    end_date: date,
    capacity,
    price_minor: 0,
    currency: 'RUB',
  }), 201);
  const path = '/trips/' + departure.id;
  const draft = await json(await send('PATCH', path, organizer, {
    trip_revision_id: departure.trip_revision_id,
    visibility: 'public',
    admission_mode: 'open',
    difficulty: 'Легко',
    timezone: 'Asia/Tomsk',
    cover: await tripCover('png'),
  }), 200);
  const dayId = draft.days[0].day_id;
  const bound = await json(await send('PUT', '/days/' + dayId + '/route', organizer, {
    trip_revision_id: draft.trip_revision_id,
  }), 200);
  const body = draftBody([positions[0], positions[1]], ['foot']);
  if (poiId) {
    expect((await send('PUT', `${path}/pois/${poiId}`, organizer)).status).toBe(204);
    body.points[0] = { position: positions[0], poi_id: poiId };
  }
  const route = await json(await send('PUT', routePath(bound), organizer, body), 200);
  const routes = [{ day_id: dayId, route_id: route.route_id, route_revision_id: route.route_revision_id }];
  const publicationId = await publish(path, organizer, bound.trip_revision_id, routes);
  return {
    id: departure.id,
    path,
    routes,
    publicationId,
  };
}

async function publish(path, organizer, tripRevision, routes) {
  const publication = await json(await send('POST', path + '/publish', organizer, {
    trip_revision_id: tripRevision,
    routes,
    poi_ids: [],
  }), 202);
  await server.app.get(PublicationWorker).runOnce();
  const operation = await json(await send('GET', path + '/publication-operations/' + publication.operation_id, organizer), 200);
  expect(operation.status).toBe('succeeded');
  return operation.publication_id;
}

async function withdraw(departure, organizer) {
  const draft = await json(await send('GET', departure.path + '/draft', organizer), 200);
  await json(await send('POST', departure.path + '/unpublish', organizer, {
    trip_revision_id: draft.trip_revision_id,
    publication_id: draft.publication_id,
  }), 200);
}

async function join(departure, participant) {
  expect(await json(await send('POST', departure.path + '/applications', participant, { admission_mode: 'open' }), 200))
    .toMatchObject({ status: 'joined' });
}

async function finishDepartures(date, count) {
  expect(await runTripLifecycleTick(travel(), new Date(date + 'T00:00:00Z'))).toBe(count);
  expect(await runTripLifecycleTick(travel(), new Date(date + 'T20:00:00Z'))).toBe(count);
}

async function confirmAndProject(departure, participant) {
  expect(await json(await send('PUT', departure.path + '/completion', participant), 200))
    .toEqual({ viewer_id: participant.id, state: 'confirmed' });
  const { rows: [{ id }] } = await travel().transaction(client => client.query(
    'SELECT id FROM travel.trip_completions WHERE (trip_id, participant_id) = ($1, $2)',
    [departure.id, participant.id],
  ));
  await projectCompletion(id, 1);
  return id;
}

async function projectCompletion(completionId, version) {
  const { rows: [{ envelope }] } = await travel().transaction(client => client.query(
    'SELECT envelope FROM travel.completion_outbox_events WHERE (aggregate_id, aggregate_version) = ($1, $2)',
    [completionId, version],
  ));
  const event = JSON.parse(envelope.toString('utf8'));
  const fact = await source.find(completionId);
  const fingerprint = createHash('sha256').update(envelope).digest('hex');
  await store.applyEvent(event, fingerprint, fact);
}

function publicProfile(organization, viewer) {
  return send('GET', `/organizations/${organization.id}/profile`, viewer);
}

async function progress(organization, viewer, status = 200) {
  const response = await send('GET', `/organizations/${organization.id}/achievement-progress`, viewer);
  const data = await json(response, status);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')?.toLowerCase().split(/\s*,\s*/u)).toContain('cookie');
  return data;
}

it('shows only public grades and preserves the owner’s AT-25 progress after withdrawals', async () => {
  const [editor, otherOwner] = await Promise.all([actor(), actor()]);
  const organization = await createOrganization(owner, 'Томские тропы');
  const otherOrganization = await createOrganization(otherOwner, 'Кузбасские маршруты');
  await json(await send('PUT', `/organizations/${organization.id}/members/${editor.id}`, owner, { enabled: true }), 200);
  const date = '2200-01-05';
  const first = await publishDeparture(organization, owner, date);
  const second = await publishDeparture(organization, owner, date);
  const upcoming = '2200-01-10';
  const extra = await publishDeparture(organization, owner, upcoming);
  await publishDeparture(otherOrganization, otherOwner, upcoming);
  await Promise.all([join(first, visitor), join(second, visitor)]);
  await finishDepartures(date, 2);
  await confirmAndProject(first, visitor);
  await confirmAndProject(second, visitor);

  const publicWithGrade = { ...organization, verified_partner: false, achievements: [firstDepartureGrade] };
  for (const viewer of [undefined, editor, otherOwner, owner]) {
    expect(await json(await publicProfile(organization, viewer), 200)).toEqual(publicWithGrade);
  }
  expect(await progress(organization, undefined, 401)).toMatchObject({ code: 'SESSION_REQUIRED' });
  for (const viewer of [editor, otherOwner]) {
    expect(await progress(organization, viewer, 404)).toMatchObject({ code: 'NOT_FOUND' });
  }
  const ownerProgress = await progress(organization, owner);
  expect(ownerProgress).toEqual({
    viewer_id: owner.id,
    organization,
    counts: { departures: 2, participants: 1 },
    achievements: [{ id: expect.stringMatching(uuid), ...firstDepartureGrade }],
    next: { departures: nextDepartureGrade, participants: firstParticipantGrade },
  });

  const catalog = await json(await send('GET', `/catalog/trips?organization_id=${organization.id}`), 200);
  expect(catalog.items.map(({ trip_id, organization }) => ({ trip_id, organization }))).toEqual(
    expect.arrayContaining([first, second, extra].map(departure => ({ trip_id: departure.id, organization }))),
  );
  expect(catalog.items).toHaveLength(3);
  expect(await json(await send('GET', '/catalog/trips/' + first.id), 200)).toMatchObject({ organization });

  await withdraw(first, owner);
  expect(await json(await publicProfile(organization), 200)).toEqual(publicWithGrade);
  await withdraw(second, owner);
  expect(await json(await publicProfile(organization), 200)).toEqual({ ...organization, verified_partner: false, achievements: [] });
  expect(await progress(organization, owner)).toEqual(ownerProgress);
  await withdraw(extra, owner);
  expect(await json(await publicProfile(organization), 404)).toMatchObject({ code: 'NOT_FOUND' });
  expect(await progress(organization, owner)).toEqual(ownerProgress);
}, 30_000);

it('hides a revoked public grade before Social catches up and restores the original grant after a new completion', async () => {
  const organizer = await actor();
  const organization = await createOrganization(organizer, 'Таёжные путешествия');
  const date = '2200-01-07';
  const departure = await publishDeparture(organization, organizer, date);
  await join(departure, visitor);
  await finishDepartures(date, 1);
  const completionId = await confirmAndProject(departure, visitor);
  const originalProgress = await progress(organization, organizer);
  expect(originalProgress).toMatchObject({
    counts: { departures: 1, participants: 1 },
    achievements: [{ id: expect.stringMatching(uuid), ...firstDepartureGrade }],
  });
  expect(await json(await publicProfile(organization), 200)).toEqual({ ...organization, verified_partner: false, achievements: [firstDepartureGrade] });

  const revoked = await json(await send('POST', `/admin/trip-completions/${completionId}/revoke`, admin, {
    expected_fact_version: 1,
    reason_code: 'incorrect_confirmation',
  }), 200);
  expect(revoked).toEqual({ completion_id: completionId, fact_version: 2, status: 'revoked' });
  expect(await progress(organization, organizer)).toEqual(originalProgress);
  expect(await json(await publicProfile(organization), 200)).toEqual({ ...organization, verified_partner: false, achievements: [] });

  await projectCompletion(completionId, 2);
  expect(await progress(organization, organizer)).toEqual({
    ...originalProgress,
    counts: { departures: 0, participants: 0 },
    achievements: [],
    next: { departures: firstDepartureGrade, participants: firstParticipantGrade },
  });

  const nextDate = '2200-01-08';
  const recovery = await publishDeparture(organization, organizer, nextDate);
  await join(recovery, visitor);
  await finishDepartures(nextDate, 1);
  await confirmAndProject(recovery, visitor);
  expect(await progress(organization, organizer)).toEqual(originalProgress);
  expect(await json(await publicProfile(organization), 200)).toEqual({ ...organization, verified_partner: false, achievements: [firstDepartureGrade] });
}, 30_000);

it('drops evidence when the exact publication changes between visibility and counting', async () => {
  const organizer = await actor();
  const organization = await createOrganization(organizer, 'Путешествия по Сибири');
  const date = '2200-01-06';
  const departure = await publishDeparture(organization, organizer, date);
  await join(departure, visitor);
  await finishDepartures(date, 1);
  await confirmAndProject(departure, visitor);
  expect(await json(await publicProfile(organization), 200)).toEqual({ ...organization, verified_partner: false, achievements: [firstDepartureGrade] });

  const catalog = server.app.get(CatalogService);
  const visibleTripIds = catalog.organizationVisibleTripIds.bind(catalog);
  const visibility = vi.spyOn(catalog, 'organizationVisibleTripIds').mockImplementationOnce(async (id, sources) => {
    const visible = await visibleTripIds(id, sources);
    const draft = await json(await send('GET', departure.path + '/draft', organizer), 200);
    await publish(departure.path, organizer, draft.trip_revision_id, departure.routes);
    return visible;
  });
  try {
    expect(await json(await publicProfile(organization), 200)).toEqual({ ...organization, verified_partner: false, achievements: [] });
    const current = await json(await send('GET', departure.path + '/draft', organizer), 200);
    expect(current.publication_id).toEqual(expect.stringMatching(uuid));
    expect(current.publication_id).not.toBe(departure.publicationId);
    expect(await progress(organization, organizer)).toMatchObject({
      counts: { departures: 1, participants: 1 },
      achievements: [{ id: expect.stringMatching(uuid), ...firstDepartureGrade }],
    });
  }
  finally {
    visibility.mockRestore();
  }
}, 30_000);

it('does not count a new fact against a Geo visibility check that preceded it', async () => {
  const organizer = await actor();
  const organization = await createOrganization(organizer, 'Путешествия по берегам Томи');
  const poi = await createPoi(organizer, 'global');
  const approved = await approve(poi);
  const date = '2200-01-08';
  const departure = await publishDeparture(organization, organizer, date, { capacity: 12, poiId: poi.poi_id });
  const closed = await publishDeparture(organization, organizer, date);
  await publishDeparture(organization, organizer, '2200-01-12');
  const people = await Promise.all(Array.from({ length: 10 }, () => actor()));
  const newcomer = people.pop();
  for (const person of [...people, newcomer]) {
    await join(departure, person);
  }
  await join(closed, visitor);
  await finishDepartures(date, 2);
  for (const person of people) {
    await confirmAndProject(departure, person);
  }
  await confirmAndProject(closed, visitor);
  await withdraw(closed, organizer);
  expect(await progress(organization, organizer)).toMatchObject({
    counts: { departures: 2, participants: 10 },
    achievements: [expect.objectContaining(firstDepartureGrade), expect.objectContaining(firstParticipantGrade)],
  });
  expect(await json(await publicProfile(organization), 200)).toEqual({ ...organization, verified_partner: false, achievements: [firstDepartureGrade] });

  const catalog = server.app.get(CatalogService);
  const visibleTripIds = catalog.organizationVisibleTripIds.bind(catalog);
  const visibility = vi.spyOn(catalog, 'organizationVisibleTripIds').mockImplementationOnce(async (id, sources) => {
    const visible = await visibleTripIds(id, sources);
    await json(await send('PATCH', `/pois/${poi.poi_id}/visibility`, organizer, {
      poi_revision_id: approved.poi_revision_id,
      visibility: 'private',
    }), 200);
    expect((await send('GET', '/catalog/trips/' + departure.id)).status).toBe(404);
    await confirmAndProject(departure, newcomer);
    return visible;
  });
  try {
    expect(await json(await publicProfile(organization), 200)).toEqual({ ...organization, verified_partner: false, achievements: [firstDepartureGrade] });
  }
  finally {
    visibility.mockRestore();
  }
  expect(await json(await publicProfile(organization), 200)).toEqual({ ...organization, verified_partner: false, achievements: [] });
}, 30_000);

it('keeps catalog cards available when organization names cannot be loaded', async () => {
  const organization = await createOrganization(owner, 'Маршруты Томской области');
  const departure = await publishDeparture(organization, owner, '2200-01-11');
  const lookup = vi.spyOn(server.app.get(Organizations), 'publicNames')
    .mockRejectedValue(new BffProblem('DEPENDENCY_UNAVAILABLE'));
  try {
    const catalog = await json(await send('GET', '/catalog/trips'), 200);
    const card = catalog.items.find(item => item.trip_id === departure.id);
    expect(card).toMatchObject({ title: 'Путешествие вдоль Томи' });
    expect(card).not.toHaveProperty('organization');
    const detail = await json(await send('GET', '/catalog/trips/' + departure.id), 200);
    expect(detail).not.toHaveProperty('organization');
    expect(await json(await send('GET', `/catalog/trips?organization_id=${organization.id}`), 503))
      .toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  }
  finally {
    lookup.mockRestore();
  }
}, 30_000);

it('shows the partner badge only for the latest effective decision made by an authorized verifier', async () => {
  const verifier = await actor();
  const organization = await createOrganization(owner, 'Партнёр на Томи');
  await publishDeparture(organization, owner, '2200-02-10');
  const decisions = `/admin/organizations/${organization.id}/partner-verifications`;
  const grant = `/admin/partner-verifiers/${verifier.id}`;
  const approval = { status: 'approved', valid_until: '2200-01-01T00:00:00.000Z' };
  const badge = async () => (await json(await publicProfile(organization), 200)).verified_partner === true;

  expect(await badge()).toBe(false);
  expect((await send('POST', decisions, owner, approval)).status).toBe(404);
  expect((await send('PUT', grant, owner, { enabled: true })).status).toBe(404);
  const permissionCommand = { key: randomUUID() };
  expect((await send('PUT', grant, admin, { enabled: true }, permissionCommand)).status).toBe(204);
  expect((await send('PUT', `/admin/partner-verifiers/${owner.id}`, admin, { enabled: true })).status).toBe(204);
  expect((await send('POST', decisions, owner, approval)).status).toBe(404);
  expect((await send('POST', decisions, verifier, approval, { csrf: 'invalid' })).status).toBe(403);
  expect((await send('POST', decisions, verifier, { ...approval, valid_until: '2000-01-01T00:00:00.000Z' })).status).toBe(400);
  const command = { key: randomUUID() };
  const confirmed = await json(await send('POST', decisions, verifier, approval, command), 201);
  expect(confirmed).toMatchObject(approval);
  expect(await badge()).toBe(true);

  await json(await send('POST', decisions, verifier, { status: 'suspended', valid_until: null }), 201);
  expect(await badge()).toBe(false);
  await json(await send('POST', decisions, verifier, approval), 201);
  expect(await badge()).toBe(true);
  await json(await send('POST', decisions, verifier, { status: 'revoked', valid_until: null }), 201);
  expect(await badge()).toBe(false);
  expect(await json(await send('POST', decisions, verifier, approval, command), 201)).toEqual(confirmed);
  expect(await badge()).toBe(false);
  expect((await send('POST', decisions, verifier, { ...approval, valid_until: '2201-01-01T00:00:00Z' }, command)).status).toBe(409);
  expect((await send('PUT', grant, admin, { enabled: false })).status).toBe(204);
  expect((await send('PUT', grant, admin, { enabled: true }, permissionCommand)).status).toBe(204);
  expect((await send('PUT', grant, admin, { enabled: false }, permissionCommand)).status).toBe(409);
  expect((await send('POST', decisions, verifier, approval)).status).toBe(404);
});

it('hides the badge at expiry without replacing the approved decision', async () => {
  const verifier = await actor();
  const organization = await createOrganization(owner, 'Партнёр со сроком');
  await publishDeparture(organization, owner, '2200-02-11');
  expect((await send('PUT', `/admin/partner-verifiers/${verifier.id}`, admin, { enabled: true })).status).toBe(204);
  const validUntil = new Date(Date.now() + 3000).toISOString();
  await json(await send('POST', `/admin/organizations/${organization.id}/partner-verifications`, verifier, {
    status: 'approved',
    valid_until: validUntil,
  }), 201);
  expect(await json(await publicProfile(organization), 200)).toMatchObject({ verified_partner: true });
  await sleep(Math.max(0, Date.parse(validUntil) - Date.now()) + 50);
  expect(await json(await publicProfile(organization), 200)).toMatchObject({ verified_partner: false });
}, 15_000);
