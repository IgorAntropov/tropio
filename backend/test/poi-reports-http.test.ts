import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
} from 'vitest';
import {
  actor,
  approve,
  categoryId,
  geoPool,
  identityPool,
  json,
  moderator,
  owner,
  problem,
  send,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
} from './geo-http-fixture.js';

const filingEndpoint = '/pois/{poiId}/reports';
const statusEndpoint = '/poi-reports/{reportId}';
const casesEndpoint = '/poi-report-cases';
const caseEndpoint = '/poi-report-cases/{caseId}';
const decisionsEndpoint = '/poi-report-cases/{caseId}/decisions';

type PublicPoi = Poi & { report_revision_id: string };
type Receipt = { report_id: string; status_href: string; created_at: string };
type CaseHeader = { case_id: string; state: string; reason: string; priority: boolean };
type CasePage = { items: CaseHeader[]; next_cursor: string | null };
type ReportCase = CaseHeader & {
  case_revision_id: string;
  report_revision_id: string | null;
  available_actions: string[];
  materials: {
    reports: { report_id: string; details?: string }[];
    current_card?: object;
    reviewed_fragment?: object;
  } | null;
};
type DecisionReceipt = { action: string; state: string; outcome: string; decision_id: string };

const poiPath = (poiId: string) => `/pois/${poiId}`;
const reportPath = (reportId: string) => `/poi-reports/${reportId}`;
const casePath = (caseId: string) => `${casesEndpoint}/${caseId}`;
const decisionsPath = (caseId: string) => `${casePath(caseId)}/decisions`;

async function privateJson<T>(response: Response, status: number) {
  const result = await json<T>(response, status);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')?.split(',').map(value => value.trim().toLowerCase())).toContain('cookie');
  return result;
}

async function createPlace(name: string) {
  const created = await json<Poi>(await send('POST', '/pois', owner, {
    name,
    category_id: categoryId,
    visibility: 'global',
    position: { lon: 111.05, lat: 51 },
  }), 201);
  return { ...created, ...await approve(created) };
}

async function publicPlace(place: Poi) {
  const response = await send('GET', `${poiPath(place.poi_id)}?scope=global`);
  const value = await json<PublicPoi>(response, 200);
  expect(value.report_revision_id).toMatch(/^[a-f0-9-]{36}$/u);
  expect(value).not.toHaveProperty('poi_revision_id');
  return value;
}

async function visibility(place: Poi, target: 'private' | 'global') {
  const changed = await json<Pick<Poi, 'poi_revision_id'>>(await send('PATCH', `${poiPath(place.poi_id)}/visibility`, owner, {
    poi_revision_id: place.poi_revision_id,
    visibility: target,
  }), 200);
  return { ...place, ...changed };
}

function filingInput(place: PublicPoi, fields: object = {}) {
  return {
    report_revision_id: place.report_revision_id,
    reason: 'wrong_position',
    target: { kind: 'position' },
    ...fields,
  };
}

function file(place: PublicPoi, who: Actor, body: object, key?: string) {
  return send('POST', `${poiPath(place.poi_id)}/reports`, who, body, { key });
}

async function cases(query = '', who = moderator) {
  return privateJson<CasePage>(await send('GET', `${casesEndpoint}${query}`, who), 200);
}

async function caseFor(reportId: string) {
  const { items } = await cases('?state=under_review&limit=100');
  const casesWithMaterials = await Promise.all(items.map(async item =>
    privateJson<ReportCase>(await send('GET', casePath(item.case_id), moderator), 200)));
  const found = casesWithMaterials.find(item => item.materials?.reports.some(report => report.report_id === reportId));
  if (!found) {
    throw new Error(`Open case missing for report ${reportId}`);
  }
  return found;
}

function decisionInput(item: ReportCase, fields: object = {}) {
  return {
    action: 'reject',
    case_revision_id: item.case_revision_id,
    report_revision_id: item.report_revision_id,
    basis: 'Нет подтверждения на актуальной карте',
    ...fields,
  };
}

it('keeps filing receipts private and separates idempotency from repeated filing', async () => {
  const place = await publicPlace(await createPlace('Место для приватной жалобы'));
  const details = 'Описание <b>проверки</b> с апострофом \'';
  const payload = filingInput(place, { details });
  const path = `${poiPath(place.poi_id)}/reports`;
  await problem(await send('POST', path, undefined, payload), 'POST', filingEndpoint, 401, 'SESSION_REQUIRED');
  await problem(await send('POST', path, visitor, payload, { csrf: 'invalid' }), 'POST', filingEndpoint, 403, 'CSRF_REJECTED');
  await problem(await send('POST', path, visitor, filingInput(place, { target: { kind: 'photo' } })), 'POST', filingEndpoint, 400, 'INVALID_REQUEST');

  const key = randomUUID();
  const submit = async () => privateJson<Receipt>(await file(place, visitor, payload, key), 201);
  const [initial, simultaneous] = await Promise.all([submit(), submit()]);
  expect(simultaneous).toEqual(initial);
  expect(initial).toEqual({ report_id: expect.any(String), status_href: reportPath(initial.report_id), created_at: expect.any(String) });
  expect(await privateJson(await file(place, visitor, payload, key), 201)).toEqual(initial);
  expect(await privateJson(await file(place, visitor, payload), 200)).toEqual(initial);
  await problem(await file(place, visitor, { ...payload, details: 'Новые параметры' }, key), 'POST', filingEndpoint, 409, 'IDEMPOTENCY_KEY_REUSED');

  const read = await send('GET', initial.status_href, visitor);
  expect(await privateJson(read, 200)).toEqual({
    report_id: initial.report_id,
    state: 'under_review',
    outcome: null,
    created_at: initial.created_at,
    updated_at: expect.any(String),
    closed_at: null,
    poi_href: poiPath(place.poi_id),
  });
  for (const id of [initial.report_id, randomUUID()]) {
    await problem(await send('GET', reportPath(id), owner), 'GET', statusEndpoint, 404, 'NOT_FOUND');
  }
  await problem(await send('GET', initial.status_href), 'GET', statusEndpoint, 401, 'SESSION_REQUIRED');
  const item = await caseFor(initial.report_id);
  expect(item.materials?.reports).toEqual([expect.objectContaining({ report_id: initial.report_id, details })]);
  expect(await publicPlace(place)).toEqual(place);
});

it('gives priority to disclosures and verifies revisions, permissions and competing decisions', async () => {
  const place = await publicPlace(await createPlace('Место для очереди модератора'));
  const disclosure = filingInput(place, { reason: 'privacy_disclosure' });
  const urgent = await privateJson<Receipt>(await file(place, visitor, disclosure), 201);
  const ordinary = await privateJson<Receipt>(await file(place, visitor, filingInput(place)), 201);
  const item = await caseFor(urgent.report_id);
  const normalItem = await caseFor(ordinary.report_id);
  const priorityPage = await cases('?priority=true&state=under_review&limit=1');
  expect(priorityPage.items).toEqual([expect.objectContaining({ case_id: item.case_id, priority: true })]);
  const plainItems = (await cases('?priority=false&state=under_review&limit=100')).items;
  expect(plainItems).toEqual(expect.arrayContaining([expect.objectContaining({ case_id: normalItem.case_id, priority: false })]));
  expect(plainItems).not.toEqual(expect.arrayContaining([expect.objectContaining({ case_id: item.case_id })]));
  expect(item.available_actions).toEqual(expect.arrayContaining(['reject']));
  expect(item.available_actions).not.toContain('hide_photo');
  await problem(await send('GET', casesEndpoint, visitor), 'GET', casesEndpoint, 404, 'NOT_FOUND');
  await problem(await send('GET', casePath(item.case_id), owner), 'GET', caseEndpoint, 404, 'NOT_FOUND');
  await problem(await send('POST', decisionsPath(item.case_id), visitor, decisionInput(item)), 'POST', decisionsEndpoint, 404, 'NOT_FOUND');
  await problem(await send('POST', decisionsPath(item.case_id), moderator, decisionInput(item), { csrf: 'invalid' }), 'POST', decisionsEndpoint, 403, 'CSRF_REJECTED');
  await problem(await send('POST', decisionsPath(item.case_id), moderator, decisionInput(item, {
    action: 'hide_photo',
    author_reason: 'privacy_disclosure',
    media_id: randomUUID(),
  })), 'POST', decisionsEndpoint, 409, 'POI_REPORT_CASE_CONFLICT');

  const current = await privateJson<Receipt>(await file(place, owner, disclosure), 201);
  const updated = await caseFor(current.report_id);
  expect(updated.case_id).toBe(item.case_id);
  expect(updated.case_revision_id).not.toBe(item.case_revision_id);
  await problem(await send('POST', decisionsPath(item.case_id), moderator, decisionInput(item)), 'POST', decisionsEndpoint, 409, 'POI_REPORT_CASE_CONFLICT');

  const temporary = await actor();
  await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, $2)', [temporary.id, 'poi_moderator']);
  const payload = decisionInput(updated);
  const raced = await Promise.all([randomUUID(), randomUUID()].map(async key => ({
    key,
    response: await send('POST', decisionsPath(updated.case_id), temporary, payload, { key }),
  })));
  expect(raced.map(({ response }) => response.status).sort()).toEqual([200, 409]);
  const winner = raced.find(({ response }) => response.status === 200)!;
  const loser = raced.find(({ response }) => response.status === 409)!;
  const first = await privateJson<DecisionReceipt>(winner.response, 200);
  expect(first).toMatchObject({ action: 'reject', state: 'rejected', outcome: 'not_confirmed' });
  await problem(loser.response, 'POST', decisionsEndpoint, 409, 'POI_REPORT_CASE_CONFLICT');
  expect(await privateJson(await send('POST', decisionsPath(updated.case_id), temporary, payload, { key: winner.key }), 200)).toEqual(first);
  await problem(await send('POST', decisionsPath(updated.case_id), moderator, payload), 'POST', decisionsEndpoint, 409, 'POI_REPORT_CASE_CONFLICT');
  await identityPool.query('DELETE FROM identity.user_roles WHERE (user_id, role_code) = ($1, $2)', [temporary.id, 'poi_moderator']);
  await problem(await send('POST', decisionsPath(updated.case_id), temporary, payload, { key: winner.key }), 'POST', decisionsEndpoint, 404, 'NOT_FOUND');
  const closed = await privateJson<ReportCase>(await send('GET', casePath(item.case_id), moderator), 200);
  expect(closed).toMatchObject({ materials: null, available_actions: [], state: 'rejected' });
  expect((await cases('?state=rejected&limit=100')).items).toEqual(expect.arrayContaining([expect.objectContaining({ case_id: item.case_id })]));
});

it('keeps safe statuses after withdrawal and rejects older public tokens after republication', async () => {
  const created = await createPlace('Карточка, которая станет закрытой');
  const place = await publicPlace(created);
  const payload = filingInput(place, { reason: 'privacy_disclosure', details: 'Спорное положение' });
  const key = randomUUID();
  const filed = await privateJson<Receipt>(await file(place, visitor, payload, key), 201);
  const original = await caseFor(filed.report_id);
  const withdrawn = await visibility(created, 'private');
  await problem(await file(place, visitor, payload), 'POST', filingEndpoint, 404, 'NOT_FOUND');
  expect(await privateJson(await file(place, visitor, payload, key), 201)).toEqual(filed);
  const active = await privateJson<ReportCase>(await send('GET', casePath(original.case_id), moderator), 200);
  expect(active.report_revision_id).toBeNull();
  expect(active.materials).not.toHaveProperty('current_card');
  expect(active.materials).not.toHaveProperty('reviewed_fragment');
  expect(active.materials?.reports[0]).not.toHaveProperty('details');
  const before = await privateJson(await send('GET', filed.status_href, visitor), 200);
  expect(before).not.toHaveProperty('poi_href');
  await problem(await send('POST', decisionsPath(original.case_id), moderator, decisionInput(original)), 'POST', decisionsEndpoint, 409, 'POI_REPORT_CASE_CONFLICT');
  const decision = await privateJson<DecisionReceipt>(await send('POST', decisionsPath(active.case_id), moderator, decisionInput(active, {
    action: 'close_without_action',
  })), 200);
  expect(decision).toMatchObject({ state: 'closed_without_action', outcome: 'subject_unavailable' });
  const after = await privateJson(await send('GET', filed.status_href, visitor), 200);
  expect(after).toMatchObject({ state: 'closed_without_action', outcome: 'subject_unavailable' });
  expect(after).not.toHaveProperty('poi_href');

  const resubmitted = await visibility(withdrawn, 'global');
  await approve(resubmitted);
  const restored = await publicPlace(created);
  expect(restored.report_revision_id).not.toBe(place.report_revision_id);
  await problem(await file(place, visitor, payload), 'POST', filingEndpoint, 409, 'POI_REVISION_CONFLICT');
  expect(await privateJson(await file(restored, visitor, { ...payload, report_revision_id: restored.report_revision_id }), 200)).toEqual(filed);

  await geoPool.query('UPDATE geo.poi_report_cases SET closed_at = clock_timestamp() - interval \'13 months\' WHERE id = $1', [active.case_id]);
  await problem(await send('GET', filed.status_href, visitor), 'GET', statusEndpoint, 404, 'NOT_FOUND');
  await problem(await file(place, visitor, payload, key), 'POST', filingEndpoint, 404, 'NOT_FOUND');
  await problem(await send('GET', casePath(active.case_id), moderator), 'GET', caseEndpoint, 404, 'NOT_FOUND');
});

it('starts a new cycle only when the reviewed subject changes and keeps the link while it is open', async () => {
  const created = await createPlace('Первоначальное название места');
  const kind = { reason: 'inaccurate_details', target: { kind: 'name' } };
  const initial = await publicPlace(created);
  const previous = await privateJson<Receipt>(await file(initial, visitor, filingInput(initial, kind)), 201);
  const item = await caseFor(previous.report_id);
  await privateJson(await send('POST', decisionsPath(item.case_id), moderator, decisionInput(item)), 200);

  async function edit(place: Poi, change: object) {
    return json<Poi>(await send('PATCH', poiPath(place.poi_id), owner, { poi_revision_id: place.poi_revision_id, ...change }), 200);
  }

  const descriptionEdit = await edit(created, { description: 'Новые сведения вне предмета жалобы' });
  const withDescription = await publicPlace(created);
  expect(withDescription.report_revision_id).not.toBe(initial.report_revision_id);
  expect(await privateJson(await file(withDescription, visitor, filingInput(withDescription, kind)), 200)).toEqual(previous);

  const nameEdit = await edit(descriptionEdit, { name: 'Изменённое название места' });
  const renamed = await publicPlace(created);
  const oldDetails = 'Пояснение к изменённому названию';
  const next = await privateJson<Receipt>(await file(renamed, owner, filingInput(renamed, { ...kind, details: oldDetails })), 201);
  const nextCase = await caseFor(next.report_id);
  expect(next.report_id).not.toBe(previous.report_id);
  expect(nextCase.case_id).not.toBe(item.case_id);

  const corrected = await edit(nameEdit, { name: 'Исправленное название места' });
  const editedAgain = await publicPlace(created);
  const newDetails = 'Пояснение к исправленному названию';
  expect(await privateJson(await file(editedAgain, owner, filingInput(editedAgain, { ...kind, details: newDetails })), 200)).toEqual(next);
  const sameCase = await caseFor(next.report_id);
  expect(sameCase.case_id).toBe(nextCase.case_id);
  expect(sameCase.case_revision_id).not.toBe(nextCase.case_revision_id);
  expect(sameCase.report_revision_id).toBe(editedAgain.report_revision_id);
  expect(sameCase.materials?.reports).toEqual([expect.objectContaining({ report_id: next.report_id, details: newDetails })]);
  expect(JSON.stringify(sameCase.materials)).not.toContain(oldDetails);

  const closed = await privateJson<DecisionReceipt>(await send('POST', decisionsPath(sameCase.case_id), moderator, decisionInput(sameCase, {
    action: 'close_without_action',
    basis: 'Проверено исправление названия',
  })), 200);
  expect(closed).toMatchObject({ state: 'closed_without_action', outcome: 'already_corrected' });
  expect(await privateJson(await file(editedAgain, owner, filingInput(editedAgain, kind)), 200)).toEqual(next);
  await edit(corrected, { name: initial.name });
  const returned = await publicPlace(created);
  expect(returned.name).toBe(initial.name);
  await problem(await file(initial, visitor, filingInput(initial, kind)), 'POST', filingEndpoint, 409, 'POI_REVISION_CONFLICT');
  const recurrence = await privateJson<Receipt>(await file(returned, visitor, filingInput(returned, kind)), 201);
  expect(recurrence.report_id).not.toBe(previous.report_id);
  expect((await caseFor(recurrence.report_id)).case_id).not.toBe(sameCase.case_id);
});

it('invalidates an older photo target after a gallery-only change and after its restoration', async () => {
  const place = await createPlace('Карточка для проверки галереи');
  const mediaId = randomUUID();
  await geoPool.query(
    `INSERT INTO geo.poi_media (id, poi_id, object_key, media_type, moderation_status, position)
     VALUES ($1,$2,'report-fixture.png','image/png','approved',0)`, [mediaId, place.poi_id],
  );
  const visible = await publicPlace(place);
  expect(visible.media).toEqual([expect.objectContaining({ media_id: mediaId })]);
  const payload = filingInput(visible, { reason: 'content_violation', target: { kind: 'photo', media_id: mediaId } });
  const filed = await privateJson<Receipt>(await file(visible, visitor, payload), 201);
  await geoPool.query('UPDATE geo.poi_media SET deleted_at = clock_timestamp() WHERE (poi_id,id) = ($1,$2)', [place.poi_id, mediaId]);
  const removed = await publicPlace(place);
  expect(removed.report_revision_id).not.toBe(visible.report_revision_id);
  expect(removed.media).toEqual([]);
  await problem(await file(removed, visitor, { ...payload, report_revision_id: removed.report_revision_id }), 'POST', filingEndpoint, 404, 'NOT_FOUND');
  await geoPool.query('UPDATE geo.poi_media SET deleted_at = NULL WHERE (poi_id,id) = ($1,$2)', [place.poi_id, mediaId]);
  const restored = await publicPlace(place);
  expect(restored.media).toEqual(visible.media);
  expect(restored.report_revision_id).not.toBe(visible.report_revision_id);
  await problem(await file(visible, visitor, payload), 'POST', filingEndpoint, 409, 'POI_REVISION_CONFLICT');
  expect(await privateJson(await file(restored, visitor, { ...payload, report_revision_id: restored.report_revision_id }), 200)).toEqual(filed);
});
