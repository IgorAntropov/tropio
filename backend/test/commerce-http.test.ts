import { randomUUID } from 'node:crypto';
import {
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { BffProblem } from '../src/http/bff-problem.js';
import { DepartureSeries } from '../src/travel/departure-series.js';
import { ProfileTrips } from '../src/travel/profile-trips.js';
import { TravelDatabase } from '../src/travel/travel-database.js';
import { runTripLifecycleTick } from '../src/travel/trip-lifecycle.js';
import { registerCommerceOrderScenarios } from './commerce-order-scenarios.js';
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
import { tripCover } from './trip-cover-fixture.js';

type Organization = { id: string; name: string; owner_user_id: string };
type Template = { id: string; organization_id: string; template_revision_id: string };
type Departure = {
  id: string;
  organization_id: string;
  template_id: string;
  template_revision_id: string;
  trip_revision_id: string;
  start_date: string;
  end_date: string;
  capacity: number;
  price_minor: number;
  currency: string;
  sales_start_date: string | null;
  sales_end_date: string | null;
  status: 'draft' | 'published';
};
type SeriesItem<Status> = Pick<Departure, 'start_date' | 'end_date' | 'sales_start_date' | 'sales_end_date'> & {
  offset_days: number;
  status: Status;
};
type SeriesPreview = { preview_token: string; items: SeriesItem<'available' | 'skipped'>[] };
type SeriesResult = { items: (SeriesItem<'created' | 'skipped' | 'pending'> & { departure?: Departure })[] };
type PublicationOperation = { operation_id: string; status: 'pending' | 'succeeded' | 'failed'; code?: string };
type Roster = { capacity: number | null; items: { id: string; user_id: string; status: string }[] };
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

registerCommerceOrderScenarios(async () => (await organization(platform, owner, 'Тестовый организатор заказов')).id);

const program = {
  title: 'Тропы над Томью',
  description: 'Пилотная программа на два дня',
  days: [{ description: 'Лагерный сад' }, { description: 'Берег Томи' }],
};

const fortnightly: { interval_days: number; count: number; excluded_offsets: number[] } = { interval_days: 14, count: 3, excluded_offsets: [] };
const sampleDeparture: Pick<Departure, 'start_date' | 'end_date' | 'capacity' | 'price_minor' | 'currency' | 'sales_start_date' | 'sales_end_date'> = {
  start_date: '2027-06-05',
  end_date: '2027-06-06',
  capacity: 10,
  price_minor: 890000,
  currency: 'RUB',
  sales_start_date: '2027-05-10',
  sales_end_date: '2027-06-03',
};

async function prepareSeries(editor = owner, setup = sampleDeparture) {
  const own = await organization(platform, owner, 'Томские тропы для серии');
  const members = '/organizations/' + own.id + '/members/';
  if (editor !== owner) {
    await json(await send('PUT', members + editor.id, owner, { enabled: true }), 200);
  }
  const templates = templatePath(own.id);
  const template = await json<Template>(await send('POST', templates, editor, program), 201);
  const path = templates + '/' + template.id;
  const departures = path + '/departures';
  const create = (overrides: Partial<typeof setup> = {}) => send('POST', departures, editor, {
    ...setup,
    template_revision_id: template.template_revision_id,
    ...overrides,
  }).then(response => json<Departure>(response, 201));
  const source = await create();
  const series = departures + '/' + source.id + '/series';
  return {
    members,
    template,
    path,
    departures,
    create,
    source,
    series,
  };
}

function previewSeries(series: string, input = fortnightly, editor = owner) {
  return send('POST', series + '/preview', editor, input, { key: false }).then(response => json<SeriesPreview>(response, 200));
}

function confirmSeries(series: string, preview: SeriesPreview, input = fortnightly, key = randomUUID(), editor = owner) {
  return send('POST', series, editor, { ...input, preview_token: preview.preview_token }, { key });
}

async function prepareFreeDeparture(departure: Departure, publisher: Actor) {
  const path = '/trips/' + departure.id;
  const current = await json<Draft>(await send('GET', path + '/draft', publisher), 200);
  let draft = await json<Draft>(await send('PATCH', path, publisher, {
    trip_revision_id: current.trip_revision_id,
    visibility: 'public',
    admission_mode: 'open',
    difficulty: 'Легко',
    timezone: 'Asia/Tomsk',
    cover: await tripCover('png'),
  }), 200);
  const routes = [];
  for (const { day_id } of draft.days) {
    draft = await json<Draft>(await send('PUT', '/days/' + day_id + '/route', publisher, {
      trip_revision_id: draft.trip_revision_id,
    }), 200);
    const route = await json<Route>(await send('PUT', '/routes/' + draft.days.find(day => day.day_id === day_id)!.route_id,
      publisher, draftBody([positions[0], positions[1]], ['foot'])), 200);
    routes.push({ day_id, route_id: route.route_id, route_revision_id: route.route_revision_id });
  }
  const operation = await json<PublicationOperation>(await send('POST', path + '/publish', publisher, {
    trip_revision_id: draft.trip_revision_id,
    routes,
    poi_ids: [],
  }), 202);
  const operationPath = path + '/publication-operations/' + operation.operation_id;
  await expect.poll(async () => json<PublicationOperation>(await send('GET', operationPath, publisher), 200), {
    timeout: 10_000,
    interval: 40,
  }).toMatchObject({ status: 'succeeded' });
  return path;
}

describe('COM-01 departure series / AT-14', () => {
  it('previews precise dates and shifted sales while skipping only the occupied exact range', async () => {
    const { create, departures, series } = await prepareSeries();
    const occupied = await create({ start_date: '2027-07-03', end_date: '2027-07-04' });
    await create({ start_date: '2027-06-19', end_date: '2027-06-21' });

    const preview = await previewSeries(series);
    expect(preview.preview_token).toEqual(expect.any(String));
    expect(preview.items).toEqual([
      {
        offset_days: 14,
        start_date: '2027-06-19',
        end_date: '2027-06-20',
        sales_start_date: '2027-05-24',
        sales_end_date: '2027-06-17',
        status: 'available',
      },
      {
        offset_days: 28,
        start_date: '2027-07-03',
        end_date: '2027-07-04',
        sales_start_date: '2027-06-07',
        sales_end_date: '2027-07-01',
        status: 'skipped',
      },
      {
        offset_days: 42,
        start_date: '2027-07-17',
        end_date: '2027-07-18',
        sales_start_date: '2027-06-21',
        sales_end_date: '2027-07-15',
        status: 'available',
      },
    ]);
    await server.app.get(TravelDatabase).transaction(client => client.query(
      'UPDATE travel.trips SET archived_at = clock_timestamp() WHERE id = $1', [occupied.id],
    ));
    const { items } = await json<{ items: Departure[] }>(await send('GET', departures, owner), 200);
    expect(items.map(item => item.id)).not.toContain(occupied.id);
    const weekly = { interval_days: 7, count: 4, excluded_offsets: [7, 21] };
    const weeklyPreview = await previewSeries(series, weekly);
    expect(weeklyPreview.items.map(item => item.offset_days)).toEqual([7, 14, 21, 28]);
    expect(weeklyPreview.items[3]?.status).toBe('skipped');
    const result = await json<SeriesResult>(await confirmSeries(series, weeklyPreview, weekly), 201);
    expect(result.items.map(item => [item.offset_days, item.status])).toEqual([[14, 'created'], [28, 'skipped']]);
  }, 30_000);

  it('rechecks conflicts at confirmation and returns the same saved result on retries', async () => {
    const { create, departures, series, template } = await prepareSeries();
    const preview = await previewSeries(series);
    const rival = await previewSeries(series);
    const occupied = await create({ start_date: '2027-07-03', end_date: '2027-07-04' });
    const key = randomUUID();
    const save = () => confirmSeries(series, preview, fortnightly, key).then(response => json<SeriesResult>(response, 201));
    const [result, repeated] = await Promise.all([save(), save()]);
    expect(repeated).toEqual(result);
    expect(result.items.map(item => [item.offset_days, item.status])).toEqual([[14, 'created'], [28, 'skipped'], [42, 'created']]);
    expect(result.items[1]).not.toHaveProperty('departure');
    const created = result.items.flatMap(item => item.departure ? [item.departure.id] : []);
    expect(new Set(created).size).toBe(2);
    expect(created).not.toContain(occupied.id);
    expect(await json<SeriesResult>(await send('GET', series + '/' + key, owner), 200)).toEqual(result);
    const collision = await json<SeriesResult>(await confirmSeries(series, rival), 201);
    expect(collision.items.map(item => item.status)).toEqual(['skipped', 'skipped', 'skipped']);
    const different = { ...fortnightly, excluded_offsets: [14] };
    const differentPreview = await previewSeries(series, different);
    expect(await json(await confirmSeries(series, differentPreview, different, key), 409))
      .toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    expect((await json<{ items: Departure[] }>(await send('GET', departures, owner), 200)).items).toHaveLength(4);

    const weekly = { interval_days: 7, count: 1, excluded_offsets: [] };
    const weeklyPreview = await previewSeries(series, weekly);
    const [standalone, racingSeries] = await Promise.all([
      send('POST', departures, owner, {
        ...sampleDeparture,
        template_revision_id: template.template_revision_id,
        start_date: '2027-06-12',
        end_date: '2027-06-13',
      }),
      confirmSeries(series, weeklyPreview, weekly).then(response => json<SeriesResult>(response, 201)),
    ]);
    if (standalone.status === 201) {
      expect(racingSeries.items[0]?.status).toBe('skipped');
    }
    else {
      expect(await json(standalone, 409)).toMatchObject({ code: 'TRIP_DEPARTURE_DATES_CONFLICT' });
      expect(racingSeries.items[0]?.status).toBe('created');
    }
    const { items } = await json<{ items: Departure[] }>(await send('GET', departures, owner), 200);
    expect(items.filter(item => item.start_date === '2027-06-12')).toHaveLength(1);
  }, 30_000);

  it('recovers the original departure after losing a Travel response between services', async () => {
    const { departures, series } = await prepareSeries();
    const preview = await previewSeries(series);
    const operation = server.app.get(DepartureSeries);
    const createDate = operation.createDate.bind(operation);
    let lostResponseId: string | undefined;
    const failure = vi.spyOn(operation, 'createDate').mockImplementation(async (editor, scope, key, date, terms) => {
      const departure = await createDate(editor, scope, key, date, terms);
      if (date.offset_days === 14 && !lostResponseId && departure) {
        lostResponseId = departure.id;
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return departure;
    });
    try {
      const key = randomUUID();
      const save = () => confirmSeries(series, preview, fortnightly, key).then(response => json<SeriesResult>(response, 201));
      const read = () => send('GET', series + '/' + key, owner).then(response => json<SeriesResult>(response, 200));
      const first = await save();
      expect(lostResponseId).toBeDefined();
      expect(first.items.map(item => item.status)).toEqual(['pending', 'created', 'created']);
      expect(first.items[0]).not.toHaveProperty('departure');
      expect(await read()).toEqual(first);
      expect(await json(await send('GET', '/trips/' + lostResponseId + '/draft', owner), 404)).toMatchObject({ code: 'NOT_FOUND' });

      const recovered = await save();
      expect(recovered.items.map(item => item.status)).toEqual(['created', 'created', 'created']);
      expect(recovered.items[0]?.departure?.id).toBe(lostResponseId);
      expect(recovered.items.slice(1)).toEqual(first.items.slice(1));
      expect(await read()).toEqual(recovered);
      const { items } = await json<{ items: Departure[] }>(await send('GET', departures, owner), 200);
      expect(items.map(item => item.id)).toContain(lostResponseId);
      expect(items).toHaveLength(4);
    }
    finally {
      failure.mockRestore();
    }
  }, 30_000);

  it('lets the recovery worker release only the committed departure after the editor loses access', async () => {
    const editor = await actor();
    const { departures, members, series, source } = await prepareSeries(editor);
    const preview = await previewSeries(series, fortnightly, editor);
    const operation = server.app.get(DepartureSeries);
    const createDate = operation.createDate.bind(operation);
    let committedId: string | undefined;
    const failure = vi.spyOn(operation, 'createDate').mockImplementation(async (actor, scope, key, date, terms) => {
      if (date.offset_days === 14) {
        const departure = await createDate(actor, scope, key, date, terms);
        committedId = departure?.id;
      }
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    });
    try {
      const key = randomUUID();
      const result = await json<SeriesResult>(await confirmSeries(series, preview, fortnightly, key, editor), 201);
      expect(result.items.map(item => item.status)).toEqual(['pending', 'pending', 'pending']);
      expect(committedId).toBeDefined();
      const draftPath = '/trips/' + committedId + '/draft';
      expect((await send('GET', draftPath, owner)).status).toBe(404);
      await json(await send('PUT', members + editor.id, owner, { enabled: false }), 200);
      await operation.recover();

      const { items } = await json<{ items: Departure[] }>(await send('GET', departures, owner), 200);
      expect(items.map(item => item.id)).toEqual([source.id, committedId]);
      expect((await send('GET', draftPath, owner)).status).toBe(200);
      expect((await send('GET', draftPath, editor)).status).toBe(404);
      expect((await send('GET', series + '/' + key, editor)).status).toBe(404);
      expect((await confirmSeries(series, preview, fortnightly, key, editor)).status).toBe(404);
    }
    finally {
      failure.mockRestore();
    }
  }, 30_000);

  it('binds previews and receipts to the authorized organization, editor, source and current revision', async () => {
    const editor = await actor();
    const { create, departures, members, path, series, source, template } = await prepareSeries(editor);
    const sibling = await create({ start_date: '2027-06-07', end_date: '2027-06-08' });
    const siblingSeries = departures + '/' + sibling.id + '/series';
    expect(await json(await send('POST', series + '/preview', undefined, fortnightly), 401))
      .toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await json(await send('POST', series + '/preview', editor, fortnightly, { csrf: 'invalid' }), 403))
      .toMatchObject({ code: 'CSRF_REJECTED' });
    expect(await json(await send('POST', series + '/preview', visitor, fortnightly), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
    expect(await json(await send('POST', departures + '/' + ownerTrip.trip_id + '/series/preview', owner, fortnightly), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
    const preview = await previewSeries(series, fortnightly, editor);
    expect((await confirmSeries(series, preview, fortnightly, randomUUID(), owner)).status).toBe(409);
    expect((await confirmSeries(siblingSeries, preview, fortnightly, randomUUID(), editor)).status).toBe(409);
    await json(await send('PATCH', '/trips/' + source.id, editor, {
      trip_revision_id: source.trip_revision_id,
      title: 'Индивидуальные изменения исходного выезда',
    }), 200);
    expect(await json(await confirmSeries(series, preview, fortnightly, randomUUID(), editor), 409))
      .toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });
    const reloaded = await previewSeries(series, fortnightly, editor);
    const editedTemplate = await json<Template>(await send('PATCH', path, owner, {
      ...program,
      title: 'Актуальная программа шаблона',
      template_revision_id: template.template_revision_id,
    }), 200);
    expect(await json(await confirmSeries(series, reloaded, fortnightly, randomUUID(), editor), 409))
      .toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });
    const latest = await previewSeries(series, fortnightly, editor);
    const key = randomUUID();
    const result = await json<SeriesResult>(await confirmSeries(series, latest, fortnightly, key, editor), 201);
    expect(editedTemplate.template_revision_id).not.toBe(template.template_revision_id);
    expect(result.items[0]?.departure?.template_revision_id).toBe(template.template_revision_id);
    expect(await json<Draft>(await send('GET', '/trips/' + result.items[0]!.departure!.id + '/draft', editor), 200))
      .toMatchObject({ title: program.title, days: program.days });
    await json(await send('PUT', members + editor.id, owner, { enabled: false }), 200);
    for (const response of await Promise.all([
      send('POST', series + '/preview', editor, fortnightly),
      confirmSeries(series, latest, fortnightly, key, editor),
      send('GET', series + '/' + key, editor),
    ])) {
      expect(await json(response, 404)).toMatchObject({ code: 'NOT_FOUND' });
    }
  }, 30_000);

  it('rejects a repeated calendar shorter than the source’s pinned template program', async () => {
    const { series, source } = await prepareSeries();
    const sourcePath = '/trips/' + source.id;
    const draft = await json<Draft>(await send('GET', sourcePath + '/draft', owner), 200);
    const edited = await json<Draft>(await send('PATCH', '/days/' + draft.days[1]!.day_id, owner, {
      trip_revision_id: draft.trip_revision_id,
      local_date: null,
    }), 200);
    await json(await send('PATCH', sourcePath, owner, {
      trip_revision_id: edited.trip_revision_id,
      end_date: source.start_date,
    }), 200);
    expect(await json(await send('POST', series + '/preview', owner, fortnightly, { key: false }), 422))
      .toMatchObject({ code: 'INVALID_TRIP_DATES' });
  }, 30_000);

  it('keeps prices and programs independent across repeated drafts', async () => {
    const { create, departures, series, source } = await prepareSeries();
    const another = await create({
      start_date: '2027-07-01',
      end_date: '2027-07-02',
      capacity: 4,
      price_minor: 240000,
    });
    const anotherSeries = departures + '/' + another.id + '/series';
    const input = { interval_days: 7, count: 1, excluded_offsets: [] };
    const first = await json<SeriesResult>(await confirmSeries(series, await previewSeries(series, input), input), 201);
    const second = await json<SeriesResult>(await confirmSeries(anotherSeries, await previewSeries(anotherSeries, input), input), 201);
    const [draftA, draftB] = [first.items[0]!.departure!, second.items[0]!.departure!];
    expect(draftA).toMatchObject({ price_minor: source.price_minor, capacity: source.capacity });
    expect(draftB).toMatchObject({ price_minor: another.price_minor, capacity: another.capacity });
    expect(draftA.id).not.toBe(draftB.id);

    const newPrice = 910000;
    const priceCommand = { trip_revision_id: draftA.trip_revision_id, price_minor: newPrice, currency: 'RUB' };
    const priceKey = randomUUID();
    const updatePrice = () => send('PATCH', departures + '/' + draftA.id, owner, priceCommand, { key: priceKey });
    const priced = await json<Departure>(await updatePrice(), 200);
    expect(priced).toMatchObject({ id: draftA.id, price_minor: newPrice });
    expect(priced.trip_revision_id).not.toBe(draftA.trip_revision_id);
    expect(await json<Departure>(await updatePrice(), 200)).toEqual(priced);
    expect(await json(await send('PATCH', departures + '/' + draftA.id, owner, priceCommand), 409))
      .toMatchObject({ code: 'TRIP_REVISION_CONFLICT' });
    await json(await send('PATCH', '/trips/' + draftA.id, owner, {
      trip_revision_id: priced.trip_revision_id,
      free_capacity: 2,
      title: 'Переделанная программа первого выезда',
    }), 200);
    expect(await json<Draft>(await send('GET', '/trips/' + draftB.id + '/draft', owner), 200)).toMatchObject({ title: program.title });
    const list = (await json<{ items: Departure[] }>(await send('GET', departures, owner), 200)).items;
    expect(list).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: draftA.id, price_minor: newPrice, capacity: 2 }),
      expect.objectContaining({ id: draftB.id, price_minor: another.price_minor, capacity: another.capacity }),
      expect.objectContaining({ id: source.id, price_minor: source.price_minor, capacity: source.capacity }),
    ]));
  }, 30_000);

  it('keeps confirmed participants independent after publishing two free departures', async () => {
    const [editor, firstTraveler, secondTraveler] = await Promise.all([actor(), actor(), actor()]);
    const profileTrips = server.app.get(ProfileTrips);
    const personalRoutes = await profileTrips.authoredRoutes([owner.id, editor.id], owner.id);
    const { departures, series } = await prepareSeries(editor, {
      ...sampleDeparture,
      start_date: '2200-01-03',
      end_date: '2200-01-04',
      price_minor: 0,
      sales_start_date: null,
      sales_end_date: null,
    });
    const input = { interval_days: 7, count: 2, excluded_offsets: [] };
    const preview = await previewSeries(series, input, editor);
    expect(preview.items).toMatchObject([{ sales_start_date: null, sales_end_date: null }, { sales_start_date: null, sales_end_date: null }]);
    const result = await json<SeriesResult>(await confirmSeries(series, preview, input, randomUUID(), editor), 201);
    const [firstItem, secondItem] = result.items;
    expect(firstItem).toMatchObject({ status: 'created', departure: { status: 'draft' } });
    expect(secondItem).toMatchObject({ status: 'created', departure: { status: 'draft' } });
    const firstTrip = firstItem!.departure!;
    const secondTrip = secondItem!.departure!;
    expect((await send('GET', '/catalog/trips/' + firstTrip.id)).status).toBe(404);
    expect((await send('GET', '/catalog/trips/' + secondTrip.id)).status).toBe(404);
    const [first, second] = await Promise.all([
      prepareFreeDeparture(firstTrip, editor),
      prepareFreeDeparture(secondTrip, editor),
    ]);
    expect(await json(await send('GET', '/catalog/trips/' + firstTrip.id), 200)).toMatchObject({ organizer: { id: owner.id } });
    expect(await json(await send('GET', '/catalog/trips/' + secondTrip.id), 200)).toMatchObject({ organizer: { id: owner.id } });
    const { items } = await json<{ items: Departure[] }>(await send('GET', departures, editor), 200);
    expect(items.filter(item => item.status === 'published').map(item => item.id)).toEqual([firstTrip.id, secondTrip.id]);
    const revision = items.find(item => item.id === firstTrip.id)!.trip_revision_id;
    expect(await json(await send('PATCH', departures + '/' + firstTrip.id, editor, {
      trip_revision_id: revision,
      price_minor: 890000,
      currency: 'RUB',
    }), 400)).toMatchObject({ code: 'INVALID_REQUEST' });
    const workingDates = { start_date: '2200-01-11', end_date: '2200-01-12' };
    await json(await send('PATCH', first, editor, {
      ...workingDates,
      trip_revision_id: revision,
      free_capacity: 1,
      shift_day_dates: true,
    }), 200);
    const { items: afterEdit } = await json<{ items: Departure[] }>(await send('GET', departures, editor), 200);
    expect(afterEdit.find(item => item.id === firstTrip.id)).toMatchObject({
      ...workingDates,
      capacity: 1,
      active_publication: { start_date: firstTrip.start_date, end_date: firstTrip.end_date, capacity: firstTrip.capacity },
    });
    expect(await json(await send('GET', '/catalog/trips/' + firstTrip.id), 200)).toMatchObject({
      start_date: firstTrip.start_date,
      end_date: firstTrip.end_date,
      free_capacity: firstTrip.capacity,
    });
    expect((await previewSeries(series, input, editor)).items[0]).toMatchObject({
      start_date: firstTrip.start_date,
      end_date: firstTrip.end_date,
      status: 'skipped',
    });
    expect(await json(await send('POST', departures, editor, {
      template_revision_id: firstTrip.template_revision_id,
      start_date: firstTrip.start_date,
      end_date: firstTrip.end_date,
      capacity: firstTrip.capacity,
      price_minor: 0,
      currency: firstTrip.currency,
    }), 409)).toMatchObject({ code: 'TRIP_DEPARTURE_DATES_CONFLICT' });
    const firstRoster = first + '/roster';
    const secondRoster = second + '/roster';
    expect(await json<Roster>(await send('GET', firstRoster, editor), 200)).toMatchObject({ capacity: firstTrip.capacity });
    const readRoster = (route: string) => send('GET', route, editor).then(response => json<Roster>(response, 200)).then(result => result.items);
    expect(await readRoster(firstRoster)).toEqual([]);
    expect(await readRoster(secondRoster)).toEqual([]);
    await json(await send('POST', first + '/applications', firstTraveler, { admission_mode: 'open' }), 200);
    await json(await send('POST', second + '/applications', secondTraveler, { admission_mode: 'open' }), 200);
    const firstMembers = await readRoster(firstRoster);
    const secondMembers = await readRoster(secondRoster);
    expect(firstMembers).toMatchObject([{ user_id: firstTraveler.id, status: 'joined' }]);
    expect(secondMembers).toMatchObject([{ user_id: secondTraveler.id, status: 'joined' }]);
    expect(await json(await send('PUT', firstRoster + '/' + secondMembers[0]!.id, editor, { action: 'remove' }), 404))
      .toMatchObject({ code: 'NOT_FOUND' });
    const removed = await send('PUT', firstRoster + '/' + firstMembers[0]!.id, editor, { action: 'remove' });
    expect(removed.status).toBe(204);
    expect((await readRoster(firstRoster)).filter(item => item.status === 'joined')).toEqual([]);
    expect(await readRoster(secondRoster)).toEqual(secondMembers);

    const database = server.app.get(TravelDatabase);
    expect(await runTripLifecycleTick(database, new Date('2200-02-01T00:00:00.000Z'))).toBe(2);
    const snapshots = await database.transaction(async client => (await client.query(
      `SELECT t.id, t.owner_user_id, t.lifecycle, s.organizer_user_id,
         ARRAY(SELECT m.user_id FROM travel.trip_chat_roster_members m WHERE m.trip_id = t.id ORDER BY m.user_id) AS member_ids
       FROM travel.trips t JOIN travel.trip_chat_roster_snapshots s ON s.trip_id = t.id
       WHERE t.id = ANY($1::uuid[]) ORDER BY t.start_date`,
      [[firstTrip.id, secondTrip.id]],
    )).rows);
    expect(snapshots).toMatchObject([
      {
        id: firstTrip.id,
        owner_user_id: null,
        lifecycle: 'completed',
        organizer_user_id: owner.id,
        member_ids: [],
      },
      {
        id: secondTrip.id,
        owner_user_id: null,
        lifecycle: 'completed',
        organizer_user_id: owner.id,
        member_ids: [secondTraveler.id],
      },
    ]);
    expect(await profileTrips.authoredRoutes([owner.id, editor.id], owner.id)).toEqual(personalRoutes);
  }, 30_000);
});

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
