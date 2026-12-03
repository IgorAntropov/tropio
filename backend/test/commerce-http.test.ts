import { randomUUID } from 'node:crypto';
import {
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';
import { ProfileTrips } from '../src/travel/profile-trips.js';
import {
  actor,
  draftBody,
  identityPool,
  json,
  owner,
  ownerTrip,
  positions,
  send,
  server,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Route,
  Trip,
} from './geo-http-fixture.js';

type Organization = { id: string; name: string; owner_user_id: string };
type Template = { id: string; organization_id: string; template_revision_id: string };
type Departure = {
  id: string;
  organization_id: string;
  template_id: string;
  template_revision_id: string;
  start_date: string;
  end_date: string;
  capacity: number;
  price_minor: number;
  currency: string;
};
type Draft = Trip & {
  organization_id?: string;
  title: string;
  visibility: string;
  days: (Trip['days'][number] & { local_date: string; description: string })[];
};

async function platformOwner() {
  const platform = await actor();
  await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, $2)', [platform.id, 'super_admin']);
  return platform;
}

let platform: Actor;

beforeAll(async () => {
  platform = await platformOwner();
});

async function organization(platform: Actor, user: Actor, name: string) {
  return json<Organization>(await send('POST', '/admin/organizations', platform, {
    name,
    owner_user_id: user.id,
  }), 201);
}

function templatePath(organizationId: string) {
  return '/organizations/' + organizationId + '/templates';
}

const program = {
  title: 'Тропы над Томью',
  description: 'Пилотная программа на два дня',
  days: [{ description: 'Лагерный сад' }, { description: 'Берег Томи' }],
};

describe('COM-01 organization departures', () => {
  it('limits organization provisioning and access changes to their respective owners', async () => {
    const member = await actor();
    const input = { name: 'Организация для проверки прав', owner_user_id: owner.id };
    expect(await json(await send('POST', '/admin/organizations', visitor, input), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await send('POST', '/admin/organizations', platform, input, { csrf: 'invalid' }), 403))
      .toMatchObject({ code: 'CSRF_REJECTED' });
    const key = randomUUID();
    const created = await json<Organization>(await send('POST', '/admin/organizations', platform, input, { key }), 201);
    expect(await json(await send('POST', '/admin/organizations', platform, input, { key }), 201)).toEqual(created);
    expect(await json(await send('POST', '/admin/organizations', platform, { ...input, name: 'Другое имя' }, { key }), 409))
      .toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    const members = '/organizations/' + created.id + '/members';
    const grant = members + '/' + member.id;
    expect(await json(await send('GET', members, visitor), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await send('PUT', grant, platform, { enabled: true }), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await send('PUT', grant, owner, { enabled: true }), 200))
      .toEqual({ user_id: member.id, role: 'departure_editor', enabled: true });
    expect(await json(await send('GET', '/organizations', member), 200)).toEqual({
      items: [{ id: created.id, name: input.name, role: 'departure_editor' }],
    });
    expect(await json(await send('GET', members, member), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await send('PUT', members + '/' + owner.id, owner, { enabled: false }), 409))
      .toMatchObject({ code: 'ORGANIZATION_OWNER_IMMUTABLE' });
    expect(await json(await send('PUT', grant, owner, { enabled: false }), 200))
      .toEqual({ user_id: member.id, role: 'departure_editor', enabled: false });
    expect(await json(await send('GET', '/organizations', member), 200)).toEqual({ items: [] });
  }, 30_000);

  it('pins two independently editable drafts and protects their program and route', async () => {
    const manager = await actor();
    const foreign = await organization(platform, visitor, 'Чужая организация');
    const own = await organization(platform, owner, 'Томские тропы');
    await json(await send('PUT', '/organizations/' + own.id + '/members/' + manager.id, owner, { enabled: true }), 200);
    const templates = templatePath(own.id);
    const seed = await json<Template>(await send('POST', templates, manager, program), 201);
    const path = templates + '/' + seed.id;
    expect(await json(await send('GET', templatePath(foreign.id) + '/' + seed.id, visitor), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
    const input = {
      template_revision_id: seed.template_revision_id,
      start_date: '2027-12-31',
      end_date: '2028-01-01',
      capacity: 10,
      price_minor: 890000,
      currency: 'RUB',
      sales_start_date: '2027-12-01',
      sales_end_date: '2027-12-31',
    };
    const departures = path + '/departures';
    expect(await json(await send('POST', departures, visitor, input), 404)).toMatchObject({ code: 'NOT_FOUND' });
    const key = randomUUID();
    const [first, repeated] = await Promise.all([
      send('POST', departures, manager, input, { key }).then(response => json<Departure>(response, 201)),
      send('POST', departures, manager, input, { key }).then(response => json<Departure>(response, 201)),
    ]);
    expect(first).toMatchObject({ ...input, organization_id: own.id, template_id: seed.id });
    expect(repeated).toEqual(first);
    expect(await json(await send('POST', departures, manager, input), 409))
      .toMatchObject({ code: 'TRIP_DEPARTURE_DATES_CONFLICT' });

    const newProgram = { ...program, title: 'Новый вариант программы', template_revision_id: seed.template_revision_id };
    const revised = await json<Template>(await send('PATCH', path, owner, newProgram), 200);
    expect(revised.template_revision_id).not.toBe(seed.template_revision_id);
    const later = {
      ...input,
      start_date: '2028-01-08',
      end_date: '2028-01-09',
      price_minor: 0,
    };
    expect(await json(await send('POST', departures, manager, later), 409)).toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });
    const second = await json<Departure>(await send('POST', departures, manager, {
      ...later,
      template_revision_id: revised.template_revision_id,
    }), 201);
    expect(second.id).not.toBe(first.id);
    const draftPath = '/trips/' + first.id;
    const draft = await json<Draft>(await send('GET', draftPath + '/draft', manager), 200);
    expect(draft).toMatchObject({
      organization_id: own.id,
      visibility: 'private',
      title: program.title,
      days: [
        { local_date: input.start_date, description: program.days[0]!.description },
        { local_date: input.end_date, description: program.days[1]!.description },
      ],
    });
    expect(await json(await send('GET', draftPath + '/draft', visitor), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await send('GET', '/trips/' + ownerTrip.trip_id + '/draft', manager), 404)).toMatchObject({ code: 'NOT_FOUND' });
    const edited = await json<Draft>(await send('PATCH', draftPath, manager, {
      trip_revision_id: draft.trip_revision_id,
      title: 'Маршрут вдоль Томи',
    }), 200);
    const bound = await json<Draft>(await send('PUT', '/days/' + edited.days[0]!.day_id + '/route', manager, {
      trip_revision_id: edited.trip_revision_id,
    }), 200);
    const route = '/routes/' + bound.days[0]!.route_id;
    expect(await json(await send('PUT', route, manager, draftBody([positions[0], positions[1]], ['foot'])), 200))
      .toMatchObject({ points: expect.any(Array) });
    expect(await json<Route>(await send('GET', route, owner), 200)).toMatchObject({ route_id: bound.days[0]!.route_id });
    expect(await json(await send('GET', route, visitor), 404)).toMatchObject({ code: 'NOT_FOUND' });
    const profileTrips = server.app.get(ProfileTrips);
    expect((await profileTrips.ownFacts(manager.id)).routes).toEqual([]);
    expect(await profileTrips.authoredRoutes([manager.id], manager.id)).toEqual([]);
    expect(await json<Draft>(await send('GET', '/trips/' + second.id + '/draft', owner), 200)).toMatchObject({
      title: newProgram.title,
      days: [{ local_date: later.start_date }, { local_date: later.end_date }],
    });

    await json(await send('PUT', '/organizations/' + own.id + '/members/' + manager.id, owner, { enabled: false }), 200);
    expect(await json(await send('GET', path, manager), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await send('GET', draftPath + '/draft', manager), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await send('GET', route, manager), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await profileTrips.authoredRoutes([manager.id], manager.id)).toEqual([]);
    expect(await json(await send('POST', departures, manager, input, { key }), 404)).toMatchObject({ code: 'NOT_FOUND' });
    expect(await json<{ items: Departure[] }>(await send('GET', departures, owner), 200)).toMatchObject({
      items: [{ id: first.id, price_minor: input.price_minor }, { id: second.id, price_minor: later.price_minor }],
    });
  }, 30_000);
});
