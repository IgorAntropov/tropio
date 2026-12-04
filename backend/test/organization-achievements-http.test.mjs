import {
  createHash,
  randomUUID,
} from 'node:crypto';
import process from 'node:process';
import pg from 'pg';
import {
  afterAll,
  beforeAll,
  expect,
  it,
} from 'vitest';
import { recalculateOrganizationAchievements } from '../events/organization-achievements.mjs';
import { createSocialCompletionStore } from '../events/social-completion-store.mjs';
import { createTravelCompletionSnapshot } from '../events/travel-completion-snapshot.mjs';
import { LocalSeatConfirmationDelivery } from '../src/events/local-seat-confirmation-delivery.js';
import { PublicationWorker } from '../src/publication/publication-worker.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import { runTripLifecycleTick } from '../src/travel/trip-lifecycle.js';
import {
  actor,
  configureOrganizationAchievementsFixture,
  draftBody,
  json,
  organizationAchievementsAdmin,
  owner,
  positions,
  routePath,
  send,
  server,
  start,
  trip,
  visitor,
} from './geo-http-fixture.js';
import { tripCover } from './trip-cover-fixture.js';

configureOrganizationAchievementsFixture();

const brokerFixture = process.env.TROPIO_ORGANIZATION_ACHIEVEMENTS_BROKER_FIXTURE === '1';
const departureGrade = 'organization_departures_1';
let travelPool;
let socialPool;
let store;
let source;
let admin;

beforeAll(async () => {
  const travelUrl = process.env.TROPIO_TRAVEL_TEST_DATABASE_URL;
  const socialUrl = process.env.TROPIO_SOCIAL_TEST_DATABASE_URL;
  if (!travelUrl || !socialUrl) {
    throw new Error('Use pnpm db:test:organization-achievements to provision isolated PostgreSQL roles');
  }
  travelPool = new pg.Pool({ connectionString: travelUrl });
  socialPool = new pg.Pool({ connectionString: socialUrl });
  const { rows: [{ name }] } = await socialPool.query('SELECT current_database() AS name');
  expect(name).toMatch(brokerFixture ? /^at19_[0-9a-f]{16}$/u : /^tropio_organization_achievements_test_[0-9a-f]{16}$/u);
  admin = await organizationAchievementsAdmin(brokerFixture);
  store = createSocialCompletionStore(socialPool);
  source = createTravelCompletionSnapshot(travelPool);
});

afterAll(async () => {
  await Promise.all([socialPool?.end(), travelPool?.end()]);
});

function travel() {
  return server.app.get(TravelDatabase);
}

async function createOrganization(admin, organizer, name) {
  return json(await send('POST', '/admin/organizations', admin, {
    name,
    owner_user_id: organizer.id,
  }), 201);
}

async function publishDeparture(organization, organizer, date, price = 0) {
  const templates = '/organizations/' + organization.id + '/templates';
  const template = await json(await send('POST', templates, organizer, {
    title: 'Путешествие вдоль Томи',
    description: 'Проверка участия в выезде турфирмы',
    days: [{ description: 'Маршрут вдоль берега' }],
  }), 201);
  const departure = await json(await send('POST', templates + '/' + template.id + '/departures', organizer, {
    template_revision_id: template.template_revision_id,
    start_date: date,
    end_date: date,
    capacity: 4,
    price_minor: price,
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
  const route = await json(await send('PUT', routePath(bound), organizer, draftBody([positions[0], positions[1]], ['foot'])), 200);
  await publishTrip(path, bound, route, organizer);
  return { id: departure.id, path };
}

async function publishTrip(path, draft, route, organizer) {
  const pending = await json(await send('POST', path + '/publish', organizer, {
    trip_revision_id: draft.trip_revision_id,
    routes: [{ day_id: draft.days[0].day_id, route_id: route.route_id, route_revision_id: route.route_revision_id }],
    poi_ids: [],
  }), 202);
  await server.app.get(PublicationWorker).runOnce();
  const published = await json(await send('GET', path + '/publication-operations/' + pending.operation_id, organizer), 200);
  expect(published.status).toBe('succeeded');
}

async function confirmPersonalTrip(participant) {
  const created = await trip(participant);
  const path = '/trips/' + created.trip_id;
  const draft = await json(await send('PATCH', path, participant, {
    trip_revision_id: created.trip_revision_id,
    visibility: 'public',
  }), 200);
  const route = await json(await send('PUT', routePath(draft), participant, draftBody([positions[0], positions[1]], ['foot'])), 200);
  await publishTrip(path, draft, route, participant);
  const published = await json(await send('GET', path + '/draft', participant), 200);
  await json(await send('POST', path + '/complete', participant, { trip_revision_id: published.trip_revision_id }), 200);
  await confirmParticipation({ path }, participant);
}

async function joinFree(departure, participant) {
  expect(await json(await send('POST', departure.path + '/applications', participant, { admission_mode: 'open' }), 200))
    .toMatchObject({ status: 'joined' });
}

async function advanceDepartures(date, count) {
  expect(await runTripLifecycleTick(travel(), new Date(date + 'T00:00:00Z'))).toBe(count);
  expect(await runTripLifecycleTick(travel(), new Date(date + 'T20:00:00Z'))).toBe(count);
}

function confirm(departure, participant, options) {
  return send('PUT', departure.path + '/completion', participant, undefined, options);
}

async function confirmParticipation(departure, participant) {
  expect(await json(await confirm(departure, participant), 200)).toEqual({ viewer_id: participant.id, state: 'confirmed' });
}

async function completionMessages(departure, participant) {
  const { rows } = await travel().transaction(client => client.query(
    `SELECT e.envelope FROM travel.completion_outbox_events e
     JOIN travel.trip_completions f ON f.id = e.aggregate_id
     WHERE (f.trip_id, f.participant_id) = ($1, $2) ORDER BY e.aggregate_version`,
    [departure.id, participant.id],
  ));
  return rows.map(({ envelope: bytes }) => ({
    event: JSON.parse(bytes.toString('utf8')),
    fingerprint: createHash('sha256').update(bytes).digest('hex'),
  }));
}

async function confirmationMessage(departure, participant, organization) {
  const messages = await completionMessages(departure, participant);
  expect(messages).toMatchObject([{ event: {
    event_type: 'trip.completion.confirmed',
    event_version: 2,
    aggregate_version: 1,
    payload: { trip_id: departure.id, participant_id: participant.id, organization_id: organization.id },
  } }]);
  expect(messages[0].event.payload).not.toHaveProperty('organizer_id');
  return messages[0];
}

async function deliver({ event, fingerprint }) {
  const fact = await source.find(event.aggregate_id);
  expect(fact).toMatchObject({ completion_id: event.aggregate_id, ...event.payload });
  return store.applyEvent(event, fingerprint, fact);
}

async function projection(organization, client = socialPool) {
  const { rows: [counts] } = await client.query(
    'SELECT trip_count::int, participant_count::int FROM social.organization_achievement_progress WHERE organization_id = $1',
    [organization.id],
  );
  const { rows: grants } = await client.query(
    'SELECT id, code, issued_at, active, state_version::int FROM social.organization_achievement_grants WHERE organization_id = $1',
    [organization.id],
  );
  return { counts: counts ?? { trip_count: 0, participant_count: 0 }, grants };
}

function counts(tripCount, participantCount) {
  return { trip_count: tripCount, participant_count: participantCount };
}

async function gradeEvents(grantId, client = socialPool) {
  const { rows } = await client.query(
    `SELECT event_id, state_version::int, envelope
     FROM social.organization_achievement_outbox_events WHERE grant_id = $1 ORDER BY state_version`,
    [grantId],
  );
  return rows.map(({ event_id, state_version, envelope }) => ({
    event_id,
    state_version,
    event: JSON.parse(envelope.toString('utf8')),
  }));
}

async function revoke(admin, departure, participant, original) {
  const { aggregate_id: completionId } = original.event;
  const path = '/admin/trip-completions/' + completionId + '/revoke';
  const command = { expected_fact_version: 1, reason_code: 'incorrect_confirmation' };
  const expected = { completion_id: completionId, fact_version: 2, status: 'revoked' };
  const key = randomUUID();
  expect(await json(await send('POST', path, admin, command, { key }), 200)).toEqual(expected);
  expect(await json(await send('POST', path, admin, command, { key }), 200)).toEqual(expected);
  const messages = await completionMessages(departure, participant);
  expect(messages).toMatchObject([original, { event: {
    aggregate_id: completionId,
    aggregate_version: 2,
    event_type: 'trip.completion.revoked',
    event_version: 2,
    payload: original.event.payload,
  } }]);
  return messages[1];
}

async function checkProfile(participant, travelCount) {
  expect(await json(await send('GET', '/me/overview', participant), 200)).toMatchObject({
    viewer_id: participant.id,
    level: { completed: travelCount },
    achievements: expect.arrayContaining([
      expect.objectContaining({ group: 'travel', progress: travelCount }),
      expect.objectContaining({ group: 'organizing', progress: 0 }),
    ]),
  });
}

async function checkVisitingProfile(viewer, participant, travelCount) {
  expect(await json(await send('GET', '/me/visiting/' + participant.id, viewer), 200)).toMatchObject({
    viewer_id: viewer.id,
    overview: {
      level: { completed: travelCount },
      achievements: expect.arrayContaining([expect.objectContaining({ group: 'travel', progress: travelCount })]),
    },
  });
}

it('projects AT-25 from two completed departures, retracts the grade, and reactivates the original grant', async () => {
  const [editor, stranger] = await Promise.all([actor(), actor()]);
  const organization = await createOrganization(admin, owner, 'Томские тропы');
  await json(await send('PUT', '/organizations/' + organization.id + '/members/' + editor.id, owner, { enabled: true }), 200);
  const date = '2200-01-05';
  const first = await publishDeparture(organization, owner, date);
  const second = await publishDeparture(organization, owner, date);
  await joinFree(first, visitor);
  await joinFree(second, visitor);
  expect(await json(await confirm(first, visitor), 404)).toMatchObject({ code: 'NOT_FOUND' });
  await advanceDepartures(date, 2);
  expect(await json(await send('GET', '/catalog/trips/' + first.id), 200)).toMatchObject({ lifecycle: 'completed' });
  const statePath = first.path + '/completion';
  expect(await json(await send('GET', statePath, visitor), 200)).toEqual({ viewer_id: visitor.id, state: 'ready' });
  expect(await json(await confirm(first), 401)).toMatchObject({ code: 'SESSION_REQUIRED' });
  for (const account of [stranger, editor, owner]) {
    expect(await json(await confirm(first, account), 404)).toMatchObject({ code: 'NOT_FOUND' });
  }
  expect(await json(await confirm(first, visitor, { csrf: 'invalid' }), 403)).toMatchObject({ code: 'CSRF_REJECTED' });
  expect(await json(await confirm(first, visitor, { origin: 'https://other.example.test' }), 403)).toMatchObject({ code: 'CSRF_REJECTED' });
  expect(await completionMessages(first, visitor)).toEqual([]);
  expect(await projection(organization)).toEqual({ counts: counts(0, 0), grants: [] });
  await checkProfile(visitor, 0);

  const disabled = await start(process.env.TROPIO_GEO_TEST_DATABASE_URL, process.env.TROPIO_IDENTITY_TEST_DATABASE_URL,
    process.env.TROPIO_TRAVEL_TEST_DATABASE_URL, 'mock', {
      publicationWorker: false,
      tripLifecycleWorker: false,
      organizationCompletionEnabled: false,
    });
  const disabledRequest = { server: disabled };
  expect(await json(await send('GET', statePath, visitor, undefined, disabledRequest), 200))
    .toEqual({ viewer_id: visitor.id, state: 'unavailable' });
  expect(await json(await confirm(first, visitor, disabledRequest), 404)).toMatchObject({ code: 'NOT_FOUND' });
  expect(await completionMessages(first, visitor)).toEqual([]);

  await confirmParticipation(first, visitor);
  const firstMessage = await confirmationMessage(first, visitor, organization);
  expect(await json(await confirm(first, visitor, disabledRequest), 200)).toEqual({ viewer_id: visitor.id, state: 'confirmed' });
  expect(await json(await send('GET', statePath, visitor, undefined, disabledRequest), 200))
    .toEqual({ viewer_id: visitor.id, state: 'confirmed' });
  expect(await completionMessages(first, visitor)).toEqual([firstMessage]);
  await deliver(firstMessage);
  const earned = await projection(organization);
  expect(earned).toMatchObject({ counts: counts(1, 1), grants: [{ code: departureGrade, active: true, state_version: 1 }] });
  const [grant] = earned.grants;
  await checkProfile(visitor, 1);

  await confirmParticipation(second, visitor);
  const secondMessage = await confirmationMessage(second, visitor, organization);
  await deliver(secondMessage);
  expect(await projection(organization)).toEqual({ counts: counts(2, 1), grants: [grant] });
  await checkProfile(visitor, 2);
  await checkVisitingProfile(stranger, visitor, 0);
  await checkProfile(owner, 0);

  await Promise.all([confirmParticipation(first, visitor), confirmParticipation(first, visitor)]);
  expect(await completionMessages(first, visitor)).toEqual([firstMessage]);
  await Promise.all([deliver(firstMessage), deliver(secondMessage)]);
  expect(await projection(organization)).toEqual({ counts: counts(2, 1), grants: [grant] });

  const draft = await json(await send('GET', first.path + '/draft', owner), 200);
  expect(await json(await send('POST', first.path + '/archive', owner, { trip_revision_id: draft.trip_revision_id }), 404))
    .toMatchObject({ code: 'NOT_FOUND' });
  await json(await send('POST', first.path + '/unpublish', owner, {
    trip_revision_id: draft.trip_revision_id,
    publication_id: draft.publication_id,
  }), 200);
  expect((await send('GET', '/catalog/trips/' + first.id)).status).toBe(404);
  expect(await json(await send('GET', statePath, visitor), 200)).toEqual({ viewer_id: visitor.id, state: 'confirmed' });
  await deliver(firstMessage);
  expect(await projection(organization)).toEqual({ counts: counts(2, 1), grants: [grant] });

  expect(await json(await send('POST', '/admin/trip-completions/' + firstMessage.event.aggregate_id + '/revoke', editor, {
    expected_fact_version: 1,
    reason_code: 'incorrect_confirmation',
  }), 404)).toMatchObject({ code: 'NOT_FOUND' });
  await deliver(await revoke(admin, first, visitor, firstMessage));
  expect(await projection(organization)).toEqual({ counts: counts(1, 1), grants: [grant] });
  await checkProfile(visitor, 1);
  const revokedSecond = await revoke(admin, second, visitor, secondMessage);
  expect(await deliver(secondMessage)).toBe('applied');
  const inactive = { ...grant, active: false, state_version: 2 };
  expect(await projection(organization)).toEqual({ counts: counts(0, 0), grants: [inactive] });
  const afterReplay = await gradeEvents(grant.id);
  await deliver(revokedSecond);
  expect(await gradeEvents(grant.id)).toEqual(afterReplay);
  await checkProfile(visitor, 0);
  expect(await json(await confirm(second, visitor), 404)).toMatchObject({ code: 'NOT_FOUND' });
  await deliver(secondMessage);
  expect(await projection(organization)).toEqual({ counts: counts(0, 0), grants: [inactive] });

  const nextDate = '2200-01-09';
  const recovery = await publishDeparture(organization, owner, nextDate);
  const foreignOrganizer = await actor();
  const foreignOrganization = await createOrganization(admin, foreignOrganizer, 'Маршруты Кузбасса');
  const foreignDeparture = await publishDeparture(foreignOrganization, foreignOrganizer, nextDate);
  await Promise.all([joinFree(recovery, visitor), joinFree(recovery, stranger), joinFree(foreignDeparture, visitor)]);
  await advanceDepartures(nextDate, 2);
  await Promise.all([confirmParticipation(recovery, visitor), confirmParticipation(recovery, stranger)]);
  const one = await confirmationMessage(recovery, visitor, organization);
  const two = await confirmationMessage(recovery, stranger, organization);
  await Promise.all([deliver(one), deliver(two)]);
  const reactivated = { ...grant, state_version: 3 };
  expect(await projection(organization)).toEqual({ counts: counts(1, 2), grants: [reactivated] });
  const events = await gradeEvents(grant.id);
  expect(events).toMatchObject([true, false, true].map((active, index) => ({
    state_version: index + 1,
    event: {
      event_type: 'organization.achievement.changed',
      event_version: 1,
      producer: 'social',
      aggregate_id: grant.id,
      aggregate_version: index + 1,
      payload: { organization_id: organization.id, code: departureGrade, active },
    },
  })));
  expect(new Set(events.map(event => event.event_id)).size).toBe(3);
  for (const { event_id, event } of events) {
    expect(event.event_id).toBe(event_id);
  }
  await deliver(await revoke(admin, recovery, visitor, one));
  expect(await projection(organization)).toEqual({ counts: counts(1, 1), grants: [reactivated] });
  expect(await gradeEvents(grant.id)).toEqual(events);

  await confirmParticipation(foreignDeparture, visitor);
  await deliver(await confirmationMessage(foreignDeparture, visitor, foreignOrganization));
  expect(await projection(foreignOrganization)).toMatchObject({
    counts: counts(1, 1),
    grants: [{ code: departureGrade, active: true, state_version: 1 }],
  });
  expect(await projection(organization)).toEqual({ counts: counts(1, 1), grants: [reactivated] });
  expect(await gradeEvents(grant.id)).toEqual(events);
}, 30_000);

it('counts a paid COM-02 departure for its own organization after completion and traveler confirmation', async () => {
  const organizer = await actor();
  const organization = await createOrganization(admin, organizer, 'Сибирские маршруты');
  const date = '2200-01-21';
  const price = 890000;
  const departure = await publishDeparture(organization, organizer, date, price);
  const { paid_offer: offer } = await json(await send('GET', '/catalog/trips/' + departure.id), 200);
  const { order } = await json(await send('POST', departure.path + '/orders', visitor, {
    publication_id: offer.publication_id,
    offer_revision_id: offer.offer_revision_id,
    quantity: 1,
  }), 200);
  const orderPath = '/orders/' + order.id;
  expect(await json(await send('POST', orderPath + '/test-payment', visitor, {}), 200)).toMatchObject({
    order: { id: order.id, status: 'paid' },
    participation: 'pending',
  });
  expect(await projection(organization)).toEqual({ counts: counts(0, 0), grants: [] });
  expect(await completionMessages(departure, visitor)).toEqual([]);
  await server.app.get(LocalSeatConfirmationDelivery).runOnce(10);
  expect(await json(await send('GET', orderPath, visitor), 200)).toMatchObject({ participation: 'confirmed' });
  await advanceDepartures(date, 1);
  expect(await completionMessages(departure, visitor)).toEqual([]);
  expect(await projection(organization)).toEqual({ counts: counts(0, 0), grants: [] });

  await confirmParticipation(departure, visitor);
  await deliver(await confirmationMessage(departure, visitor, organization));
  expect(await projection(organization)).toMatchObject({
    counts: counts(1, 1),
    grants: [{ code: departureGrade, active: true, state_version: 1 }],
  });
}, 30_000);

it('projects the latest Travel state when a confirmation arrives after revocation and restores active facts from a snapshot', async () => {
  const [organizer, firstVisitor, secondVisitor] = await Promise.all([actor(), actor(), actor()]);
  const organization = await createOrganization(admin, organizer, 'Таёжные путешествия');
  const date = '2200-02-01';
  const departure = await publishDeparture(organization, organizer, date);
  await Promise.all([joinFree(departure, firstVisitor), joinFree(departure, secondVisitor)]);
  await advanceDepartures(date, 1);
  await Promise.all([confirmParticipation(departure, firstVisitor), confirmParticipation(departure, secondVisitor)]);
  const original = await confirmationMessage(departure, firstVisitor, organization);
  const revoked = await revoke(admin, departure, firstVisitor, original);
  await deliver(original);
  expect(await projection(organization)).toEqual({ counts: counts(0, 0), grants: [] });
  await deliver(revoked);
  expect(await projection(organization)).toEqual({ counts: counts(0, 0), grants: [] });

  const snapshot = (await source.page(null, 500)).filter(fact => fact.organization_id === organization.id);
  expect(snapshot).toEqual(expect.arrayContaining([
    expect.objectContaining({ participant_id: firstVisitor.id, fact_version: 2, status: 'revoked' }),
    expect.objectContaining({ participant_id: secondVisitor.id, fact_version: 1, status: 'confirmed' }),
  ]));
  await Promise.all(snapshot.map(fact => store.applySnapshot(fact)));
  const restored = await projection(organization);
  expect(restored).toMatchObject({
    counts: counts(1, 1),
    grants: [{ code: departureGrade, active: true, state_version: 1 }],
  });
  await deliver(await confirmationMessage(departure, secondVisitor, organization));
  expect(await projection(organization)).toEqual(restored);

  await confirmPersonalTrip(secondVisitor);
  await checkProfile(secondVisitor, 2);
  await checkVisitingProfile(firstVisitor, secondVisitor, 1);
}, 30_000);

it.each([
  ...[1, 10, 50, 100].map(threshold => ({ group: 'departures', threshold })),
  ...[10, 50, 200, 1000].map(threshold => ({ group: 'participants', threshold })),
])('issues one $group grade at $threshold and preserves the grant after the threshold', async ({ group, threshold }) => {
  const organization = { id: randomUUID() };
  const sharedId = randomUUID();
  const byDeparture = group === 'departures';
  const code = 'organization_' + group + '_' + threshold;
  const client = await socialPool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE tropio_social_runtime');
    let added = 0;
    async function projectAt(size) {
      await client.query(
        `INSERT INTO social.trip_completion_facts
           (completion_id, trip_id, participant_id, organization_id, fact_version, confirmed_at, source_scope)
         SELECT gen_random_uuid(), CASE WHEN $3 THEN gen_random_uuid() ELSE $2 END,
                CASE WHEN $3 THEN $2 ELSE gen_random_uuid() END, $1, 1, statement_timestamp(), 'closed'
         FROM generate_series(1, $4::integer)`,
        [organization.id, sharedId, byDeparture, size - added],
      );
      added = size;
      await recalculateOrganizationAchievements(client, organization.id);
      const current = await projection(organization, client);
      const distinctSide = size > 0 ? 1 : 0;
      expect(current.counts).toEqual(byDeparture ? counts(size, distinctSide) : counts(distinctSide, size));
      return current.grants.filter(grant => grant.code === code);
    }

    expect(await projectAt(threshold - 1)).toEqual([]);
    const earned = await projectAt(threshold);
    expect(earned).toMatchObject([{ code, active: true, state_version: 1 }]);
    const [grant] = earned;
    const issued = await gradeEvents(grant.id, client);
    expect(issued).toMatchObject([{ state_version: 1, event: {
      aggregate_id: grant.id,
      aggregate_version: 1,
      payload: { organization_id: organization.id, code, active: true },
    } }]);

    expect(await projectAt(threshold + 1)).toEqual(earned);
    expect(await gradeEvents(grant.id, client)).toEqual(issued);
  }
  finally {
    try {
      await client.query('ROLLBACK');
    }
    finally {
      client.release();
    }
  }
});

it.runIf(brokerFixture)('publishes the AT-25 broker fixture', async () => {
  const organization = await createOrganization(admin, owner, 'Выезды для проверки доставки');
  const date = '2200-01-05';
  const first = await publishDeparture(organization, owner, date);
  const second = await publishDeparture(organization, owner, date);
  await joinFree(first, visitor);
  await joinFree(second, visitor);
  await advanceDepartures(date, 2);
  await confirmParticipation(first, visitor);
  await confirmParticipation(second, visitor);
  await confirmationMessage(first, visitor, organization);
  await confirmationMessage(second, visitor, organization);
}, 30_000);
