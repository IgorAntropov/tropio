import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
} from 'vitest';
import { TravelDatabase } from '../src/travel/travel-database.js';
import {
  draftBody,
  geoPool,
  identityPool,
  json,
  owner,
  ownerTrip,
  positions,
  routePath,
  send,
  server,
} from './geo-http-fixture.js';
import type {
  Route,
  Trip,
} from './geo-http-fixture.js';

it('creates the Geo split, Travel publication transitions and private completion lifecycle through the BFF', async () => {
  const path = '/trips/' + ownerTrip.trip_id;
  const draft = await json<Trip>(await send('PATCH', path, owner, {
    trip_revision_id: ownerTrip.trip_revision_id,
    visibility: 'public',
  }), 200);
  const route = await json<Route>(await send('PUT', routePath(draft), owner, draftBody([positions[0], positions[3]], ['foot'])), 200);
  const splitPath = '/tracks/' + route.tracks[0]!.track_id + '/split';
  const splitBody = { route_id: route.route_id, route_revision_id: route.route_revision_id, split_position: positions[2] };
  const splitKey = { key: randomUUID() };
  const split = await json<{ route_revision_id: string }>(await send('POST', splitPath, owner, splitBody, splitKey), 200);
  expect(await json(await send('POST', splitPath, owner, splitBody, splitKey), 200)).toEqual(split);

  const publishBody = {
    trip_revision_id: draft.trip_revision_id,
    routes: [{ day_id: draft.days[0]!.day_id, route_id: route.route_id, route_revision_id: split.route_revision_id }],
    poi_ids: [],
  };
  const publishKey = { key: randomUUID() };
  const { operation_id } = await json<{ operation_id: string }>(await send('POST', path + '/publish', owner, publishBody, publishKey), 202);
  await expect.poll(async () => {
    const result = await json<{ status: string }>(await send('GET', path + '/publication-operations/' + operation_id, owner), 200);
    return result.status;
  }, { timeout: 10_000, interval: 50 }).toBe('succeeded');
  const publication = await json<{ publication_id: string; trip_revision_id: string }>(
    await send('POST', path + '/publish', owner, publishBody, publishKey), 200,
  );
  const completed = await json<Trip>(await send('POST', path + '/complete', owner, {
    trip_revision_id: publication.trip_revision_id,
  }), 200);
  for (const response of await Promise.all([
    send('PUT', path + '/completion', owner, undefined, { key: false }),
    send('PUT', path + '/completion', owner, undefined, { key: false }),
  ])) {
    expect(await json(response, 200)).toEqual({ viewer_id: owner.id, state: 'confirmed' });
  }
  const removeBody = { trip_revision_id: completed.trip_revision_id, publication_id: publication.publication_id };
  const removeKey = { key: randomUUID() };
  const removed = await json<{ trip_revision_id: string; publication_id: null }>(await send('POST', path + '/unpublish', owner, removeBody, removeKey), 200);
  expect(await json(await send('POST', path + '/unpublish', owner, removeBody, removeKey), 200)).toEqual(removed);
  expect(await json(await send('POST', path + '/unpublish', owner, removed), 200)).toEqual(removed);

  await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, $2)', [owner.id, 'super_admin']);
  const statePath = '/admin' + path + '/participants/' + owner.id + '/completion';
  const completion = await json<{ completion_id: string; fact_version: number; status: string }>(
    await send('GET', statePath, owner), 200,
  );
  expect(completion).toMatchObject({ fact_version: 1, status: 'confirmed' });
  const revokePath = '/admin/trip-completions/' + completion.completion_id + '/revoke';
  const revoke = { expected_fact_version: completion.fact_version, reason_code: 'incorrect_confirmation' };
  const revokeKey = { key: randomUUID() };
  const revoked = { completion_id: completion.completion_id, fact_version: 2, status: 'revoked' };
  expect(await json(await send('POST', revokePath, owner, revoke, revokeKey), 200)).toEqual(revoked);
  expect(await json(await send('POST', revokePath, owner, revoke, revokeKey), 200)).toEqual(revoked);
  expect(await json(await send('GET', statePath, owner), 200)).toEqual(revoked);

  const { rows: geo } = await geoPool.query<{ envelope: Buffer }>('SELECT envelope FROM geo.outbox_events');
  const { rows: travel } = await server.app.get(TravelDatabase).transaction(client => client.query<{ envelope: Buffer }>(
    'SELECT envelope FROM travel.outbox_events ORDER BY aggregate_version',
  ));
  expect([...geo, ...travel].map(event => JSON.parse(event.envelope.toString('utf8')))).toMatchObject([
    { event_type: 'route.track.split', aggregate_id: route.route_id, payload: { route_revision_id: split.route_revision_id } },
    { event_type: 'trip.published', aggregate_id: draft.trip_id, payload: { publication_id: publication.publication_id } },
    { event_type: 'trip.unpublished', aggregate_id: draft.trip_id, payload: { previous_publication_id: publication.publication_id } },
  ]);
}, 20_000);
