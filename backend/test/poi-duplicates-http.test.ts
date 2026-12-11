import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { GeoDatabase } from '../src/geo/geo-database.js';
import {
  actor,
  approve,
  categoryId,
  identityPool,
  json,
  moderator,
  owner,
  send,
  server,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
} from './geo-http-fixture.js';

const reportsPath = '/poi-duplicate-reports';
const casesPath = '/poi-duplicate-cases';
const casesTimeout = 30_000;
const reportReason = 'Обе карточки описывают один объект';
let poiNumber = 0;

type State = 'pending' | 'rejected' | 'confirmed' | 'needs_review' | 'withdrawn';
type Report = { report_id: string };
type CaseSummary = { case_id: string; state: State; updated_at: string };
type CasePage = { items: CaseSummary[]; next_cursor: string | null };
type PoiRevision = Pick<Poi, 'poi_id' | 'poi_revision_id'>;
type DecisionAction = 'confirm' | 'reject' | 'reconfirm' | 'withdraw';
type Decision = { decision_id: string; action: DecisionAction };
type CaseDetail = {
  case_id: string;
  case_revision_id: string;
  state: State;
  pois: PoiRevision[];
  current_decision: { decision_id: string; primary_poi_id?: string; duplicate_poi_id?: string } | null;
  reports?: { report_id: string; reason: string; created_at: string }[];
  next_reports_cursor?: string | null;
};

async function newPoi(author: Actor, visibility: 'global' | 'private' = 'global') {
  const index = ++poiNumber;
  return json<Poi>(await send('POST', '/pois', author, {
    category_id: categoryId,
    name: `Карточка для проверки дела ${index}`,
    visibility,
    position: { lon: 111 + index / 25, lat: 51 },
  }), 201);
}

async function globalPoi(author: Actor) {
  const place = await newPoi(author);
  return { ...place, ...await approve(place) };
}

function globalPair() {
  return Promise.all([globalPoi(owner), globalPoi(visitor)]);
}

function reportInput(first: PoiRevision, second: PoiRevision, reason = reportReason) {
  return { poi_ids: [first.poi_id, second.poi_id], reason };
}

function duplicateJson<T>(response: Response, status: number): Promise<T> {
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('vary')?.split(',').map(value => value.trim().toLowerCase())).toContain('cookie');
  return json<T>(response, status);
}

function report(first: PoiRevision, second: PoiRevision, author = owner, reason?: string, key?: string) {
  return send('POST', reportsPath, author, reportInput(first, second, reason), { key }).then(response => duplicateJson<Report>(response, 201));
}

function readReport(reportId: string, author = owner) {
  return send('GET', `${reportsPath}/${reportId}`, author).then(response => duplicateJson<Report & { state: State | 'unavailable' }>(response, 200));
}

function cases(query = '', as = moderator) {
  return send('GET', `${casesPath}${query}`, as).then(response => duplicateJson<CasePage>(response, 200));
}

function readCase(caseId: string, query = '', as = moderator) {
  return send('GET', `${casesPath}/${caseId}${query}`, as).then(response => duplicateJson<CaseDetail>(response, 200));
}

async function caseFor(reportId: string) {
  const { items } = await cases('?state=pending');
  const details = await Promise.all(items.map(item => readCase(item.case_id)));
  const found = details.find(item => item.reports?.some(report => report.report_id === reportId));
  if (!found) {
    throw new Error(`Pending case missing for report ${reportId}`);
  }
  return found;
}

async function openCase(first: Poi, second: Poi) {
  const filed = await report(first, second);
  return caseFor(filed.report_id);
}

function revisions(...places: PoiRevision[]) {
  return places.map(({ poi_id, poi_revision_id }) => ({ poi_id, poi_revision_id }));
}

function mergeInput(item: CaseDetail, source: PoiRevision, primary: PoiRevision, action: 'confirm' | 'reconfirm' = 'confirm') {
  return {
    action,
    case_revision_id: item.case_revision_id,
    reason: 'Сверено положение и описание объекта',
    primary_poi_id: primary.poi_id,
    poi_revisions: revisions(source, primary),
  };
}

const decisionsPath = (caseId: string) => `${casesPath}/${caseId}/decisions`;

function decide(item: CaseDetail, body: object, key?: string, as = moderator) {
  return send('POST', decisionsPath(item.case_id), as, body, { key });
}

function confirm(item: CaseDetail, source: PoiRevision, primary: PoiRevision) {
  return decide(item, mergeInput(item, source, primary)).then(response => duplicateJson<Decision>(response, 201));
}

async function changeVisibility(place: Poi, author: Actor, visibility: 'private' | 'global') {
  const updated = await json<{ poi_revision_id: string }>(await send('PATCH', `/pois/${place.poi_id}/visibility`, author, {
    poi_revision_id: place.poi_revision_id,
    visibility,
  }), 200);
  return { ...place, ...updated };
}

function edit(place: Poi, author: Actor, changes: object) {
  return send('PATCH', `/pois/${place.poi_id}`, author, { poi_revision_id: place.poi_revision_id, ...changes }).then(response => json<Poi>(response, 200));
}

async function expectProblem(response: Response, status: number, code: string) {
  expect(response.headers.get('content-type')).toMatch(/^application\/problem\+json(?:;|$)/u);
  const actual = await duplicateJson(response, status);
  expect(actual).toEqual({
    code,
    status,
    request_id: response.headers.get('x-request-id'),
    type: `urn:tropio:problem:${code.toLowerCase()}`,
    title: expect.any(String),
  });
}

it('groups reversed pairs, preserves report receipts, and pages reports without leaking them to the author', async () => {
  const [first, second] = await globalPair();
  const key = randomUUID();
  const reason = 'Описание <b>проверено</b> у O\'Brien';
  const submitted = await report(first, second, owner, reason, key);
  expect(submitted).toEqual({ report_id: expect.stringMatching(/^[a-f0-9-]{36}$/u) });
  expect(await report(second, first, owner, reason, key)).toEqual(submitted);
  await expectProblem(await send('POST', reportsPath, owner, reportInput(second, first, 'Другой материал'), { key }), 409, 'IDEMPOTENCY_KEY_REUSED');
  const another = await report(second, first, visitor, 'Второе наблюдение', key);
  expect(another.report_id).not.toBe(submitted.report_id);
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'pending' });
  await expectProblem(await send('GET', `${reportsPath}/${submitted.report_id}`, visitor), 404, 'NOT_FOUND');

  const grouped = await caseFor(submitted.report_id);
  expect(grouped.pois).toEqual(expect.arrayContaining(revisions(first, second).map(revision => expect.objectContaining(revision))));
  expect(grouped.reports).toEqual(expect.arrayContaining([
    expect.objectContaining({ report_id: submitted.report_id, reason }),
    expect.objectContaining({ report_id: another.report_id, reason: 'Второе наблюдение' }),
  ]));
  expect(grouped.reports).toHaveLength(2);
  expect(grouped.next_reports_cursor).toBeNull();
  const firstPage = await readCase(grouped.case_id, '?reports_limit=1');
  expect(firstPage.reports).toHaveLength(1);
  expect(firstPage.next_reports_cursor).toEqual(expect.any(String));
  const next = await readCase(grouped.case_id, `?reports_limit=1&reports_cursor=${encodeURIComponent(firstPage.next_reports_cursor!)}`);
  expect(next.reports).toHaveLength(1);
  expect(next.next_reports_cursor).toBeNull();
  expect(new Set([...firstPage.reports!, ...next.reports!].map(entry => entry.report_id))).toEqual(new Set([submitted.report_id, another.report_id]));
}, casesTimeout);

it('opens a new cycle after rejection without changing old reports or receipts', async () => {
  const [first, second] = await globalPair();
  const key = randomUUID();
  const submitted = await report(first, second, owner, reportReason, key);
  const previous = await caseFor(submitted.report_id);
  const decisionKey = randomUUID();
  const reject = {
    action: 'reject',
    case_revision_id: previous.case_revision_id,
    poi_revisions: revisions(first, second),
    reason: 'Нужны дополнительные материалы',
  };
  const rejected = await json<Decision>(await decide(previous, reject, decisionKey), 201);
  expect(rejected).toEqual({ decision_id: expect.any(String), action: 'reject' });
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'rejected' });

  const resubmitted = await report(second, first, visitor, 'Добавлено совпадающее описание');
  const reopened = await caseFor(resubmitted.report_id);
  expect(reopened.case_id).not.toBe(previous.case_id);
  expect(reopened.reports?.map(({ report_id }) => report_id)).toEqual([resubmitted.report_id]);
  await confirm(reopened, first, second);
  expect(await readReport(resubmitted.report_id, visitor)).toEqual({ ...resubmitted, state: 'confirmed' });
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'rejected' });
  expect(await report(second, first, owner, reportReason, key)).toEqual(submitted);
  expect(await json(await decide(previous, reject, decisionKey), 201)).toEqual(rejected);
  expect(await readCase(previous.case_id)).toMatchObject({ state: 'rejected', current_decision: { decision_id: rejected.decision_id } });
  expect((await cases()).items.map(item => item.case_id)).not.toContain(previous.case_id);
}, casesTimeout);

it('checks session, CSRF, public approval, strict input, and the current moderation role', async () => {
  const [first, second] = await globalPair();
  const privatePlace = await newPoi(visitor, 'private');
  const unapproved = await newPoi(owner);
  const input = reportInput(first, second);
  await expectProblem(await send('POST', reportsPath, undefined, input), 401, 'SESSION_REQUIRED');
  await expectProblem(await send('POST', reportsPath, owner, input, { csrf: 'wrong-token' }), 403, 'CSRF_REJECTED');
  await expectProblem(await send('POST', reportsPath, owner, input, { key: false }), 400, 'INVALID_REQUEST');
  for (const invalid of [reportInput(first, first), { ...input, reason: ' ' }, { ...input, case_id: randomUUID() }]) {
    await expectProblem(await send('POST', reportsPath, owner, invalid), 400, 'INVALID_REQUEST');
  }
  for (const inaccessible of [privatePlace, unapproved, { poi_id: randomUUID(), poi_revision_id: randomUUID() }]) {
    await expectProblem(await send('POST', reportsPath, owner, reportInput(first, inaccessible)), 404, 'NOT_FOUND');
  }
  await expectProblem(await send('GET', casesPath), 401, 'SESSION_REQUIRED');
  await expectProblem(await send('GET', casesPath, visitor), 404, 'NOT_FOUND');
  await expectProblem(await send('GET', `${casesPath}?state=${encodeURIComponent('confirmed\'{}')}`, moderator), 400, 'INVALID_REQUEST');
  await expectProblem(await send('GET', `${reportsPath}/not-a-uuid`, owner), 400, 'INVALID_REQUEST');
  await expectProblem(await send('GET', `${casesPath}/${randomUUID()}`, moderator), 404, 'NOT_FOUND');

  const pending = await openCase(first, second);
  const decision = mergeInput(pending, first, second);
  await expectProblem(await send('GET', `${reportsPath}/${randomUUID()}`), 401, 'SESSION_REQUIRED');
  await expectProblem(await send('GET', `${casesPath}/${pending.case_id}`), 401, 'SESSION_REQUIRED');
  await expectProblem(await send('GET', `${casesPath}/${pending.case_id}?reports_cursor=bad%20cursor`, moderator), 400, 'INVALID_REQUEST');
  await expectProblem(await send('GET', `${casesPath}/${pending.case_id}`, visitor), 404, 'NOT_FOUND');
  await expectProblem(await send('POST', decisionsPath(pending.case_id), undefined, decision), 401, 'SESSION_REQUIRED');
  await expectProblem(await decide(pending, { ...decision, decision_id: randomUUID() }), 400, 'INVALID_REQUEST');
  await expectProblem(await decide(pending, decision, undefined, visitor), 404, 'NOT_FOUND');
  await expectProblem(await send('POST', decisionsPath(pending.case_id), moderator, decision, { csrf: 'wrong-token' }), 403, 'CSRF_REJECTED');
  const temporary = await actor();
  const key = randomUUID();
  await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, \'poi_moderator\')', [temporary.id]);
  const saved = await json<Decision>(await decide(pending, decision, key, temporary), 201);
  await identityPool.query('DELETE FROM identity.user_roles WHERE (user_id, role_code) = ($1, \'poi_moderator\')', [temporary.id]);
  await expectProblem(await decide(pending, decision, key, temporary), 404, 'NOT_FOUND');
  await expectProblem(await send('GET', `${casesPath}/${pending.case_id}`, temporary), 404, 'NOT_FOUND');
  expect((await readCase(pending.case_id)).current_decision?.decision_id).toBe(saved.decision_id);
}, casesTimeout);

it('redacts a closed pair while allowing withdrawal and preserving the original decision receipt', async () => {
  const [first, second] = await globalPair();
  const reportKey = randomUUID();
  const submitted = await report(first, second, owner, reportReason, reportKey);
  const pending = await caseFor(submitted.report_id);
  const decision = mergeInput(pending, first, second);
  const decisionKey = randomUUID();
  const merged = await json<Decision>(await decide(pending, decision, decisionKey), 201);
  const hidden = await changeVisibility(second, visitor, 'private');
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'unavailable' });
  await expectProblem(await send('POST', reportsPath, owner, reportInput(first, second), { key: reportKey }), 404, 'NOT_FOUND');
  const restricted = await readCase(pending.case_id);
  expect(restricted).toMatchObject({ state: 'needs_review', current_decision: { decision_id: merged.decision_id } });
  expect(restricted.pois).toHaveLength(1);
  expect(restricted.pois[0]).toMatchObject(revisions(first)[0]!);
  expect(restricted.current_decision).toEqual({ decision_id: merged.decision_id });
  expect(restricted).not.toHaveProperty('reports');
  expect(restricted).not.toHaveProperty('next_reports_cursor');
  expect(JSON.stringify(restricted)).not.toContain(second.poi_id);
  expect(JSON.stringify(restricted)).not.toContain(hidden.poi_revision_id);
  expect(JSON.stringify(restricted)).not.toContain(reportReason);
  expect(await json(await decide(pending, decision, decisionKey), 201)).toEqual(merged);

  const withdraw = {
    action: 'withdraw',
    case_revision_id: restricted.case_revision_id,
    decision_id: merged.decision_id,
    reason: 'Нужна новая проверка',
  };
  await expectProblem(await decide(restricted, { ...withdraw, decision_id: randomUUID() }), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  const withdrew = await json<Decision>(await decide(restricted, withdraw), 201);
  expect(withdrew.action).toBe('withdraw');
  expect(withdrew.decision_id).not.toBe(merged.decision_id);
  const restored = await changeVisibility(hidden, visitor, 'global');
  await approve(restored);
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'withdrawn' });
  expect(await readCase(pending.case_id)).toMatchObject({ state: 'withdrawn', current_decision: { decision_id: withdrew.decision_id } });
}, casesTimeout);

it('allows rejection without card revisions once a pending pair loses public access', async () => {
  const [first, second] = await globalPair();
  const submitted = await report(first, second);
  const pending = await caseFor(submitted.report_id);
  const reason = 'Материалы не подтверждают совпадение';
  const reject = { action: 'reject', case_revision_id: pending.case_revision_id, reason };
  await expectProblem(await decide(pending, reject), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  const closed = await changeVisibility(first, owner, 'private');
  const available = await readCase(pending.case_id);
  expect(available.pois).toEqual([expect.objectContaining(revisions(second)[0]!)]);
  expect(available).not.toHaveProperty('reports');
  await expectProblem(await decide(available, {
    ...reject,
    case_revision_id: available.case_revision_id,
    poi_revisions: revisions(first, second),
  }), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  await expectProblem(await decide(available, mergeInput(available, first, second)), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  const rejected = await duplicateJson<Decision>(await decide(available, { ...reject, case_revision_id: available.case_revision_id }), 201);
  expect(rejected.action).toBe('reject');
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'unavailable' });
  await approve(await changeVisibility(closed, owner, 'global'));
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'rejected' });
}, casesTimeout);

it('rejects a stale case or changed card before confirmation without replacing a recorded decision', async () => {
  const [first, second] = await globalPair();
  const pending = await openCase(first, second);
  const oldInput = mergeInput(pending, first, second);
  await expectProblem(await decide(pending, { ...oldInput, case_revision_id: randomUUID() }), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  const edited = await edit(second, visitor, { name: 'Уточнённая карточка' });
  await expectProblem(await decide(pending, oldInput), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  const ready = await readCase(pending.case_id);
  expect(ready).toMatchObject({ state: 'pending', current_decision: null });
  expect(ready.pois).toEqual(expect.arrayContaining([expect.objectContaining(revisions(edited)[0]!)]));
  const key = randomUUID();
  const acceptedInput = mergeInput(ready, first, edited);
  const accepted = await json<Decision>(await decide(ready, acceptedInput, key), 201);
  expect(await json(await decide(ready, acceptedInput, key), 201)).toEqual(accepted);
  await expectProblem(await decide(ready, { ...acceptedInput, reason: 'Другие материалы' }, key), 409, 'IDEMPOTENCY_KEY_REUSED');
  expect(await readCase(ready.case_id)).toMatchObject({
    state: 'confirmed',
    current_decision: { decision_id: accepted.decision_id, duplicate_poi_id: first.poi_id, primary_poi_id: second.poi_id },
  });
}, casesTimeout);

it('serializes competing directions and enforces a graph with multiple direct sources', async () => {
  const [first, second] = await globalPair();
  const [third, fourth, alternative] = await Promise.all([globalPoi(owner), globalPoi(visitor), globalPoi(owner)]);
  const pair = await openCase(first, second);
  const conflicting = await openCase(first, alternative);
  const [left, right, anotherTarget] = await Promise.all([
    decide(pair, mergeInput(pair, first, second)),
    decide(pair, mergeInput(pair, second, first)),
    decide(conflicting, mergeInput(conflicting, first, alternative)),
  ]);
  const responses = [left, right, anotherTarget];
  const accepted = responses.filter(response => response.status === 201);
  const denied = responses.filter(response => response.status === 409);
  expect(accepted).toHaveLength(1);
  expect(denied).toHaveLength(2);
  for (const response of denied) {
    await expectProblem(response, 409, 'POI_DUPLICATE_CASE_CONFLICT');
  }
  const [source, target] = accepted[0] === left ? [first, second] : accepted[0] === right ? [second, first] : [first, alternative];
  const intoSource = await openCase(third, source);
  const fromTarget = await openCase(target, fourth);
  const intoTarget = await openCase(third, target);
  await expectProblem(await decide(intoSource, mergeInput(intoSource, third, source)), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  await expectProblem(await decide(fromTarget, mergeInput(fromTarget, target, fourth)), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  await confirm(intoTarget, third, target);
  expect((await readCase(intoTarget.case_id)).current_decision).toMatchObject({ duplicate_poi_id: third.poi_id, primary_poi_id: target.poi_id });
}, casesTimeout);

it('keeps restored category and position versions suspended until a new explicit decision', async () => {
  const [first, second] = await globalPair();
  const submitted = await report(first, second);
  const pending = await caseFor(submitted.report_id);
  const original = await confirm(pending, first, second);
  const renamed = await edit(first, owner, { description: 'Дополнительная подсказка к месту' });
  expect((await readCase(pending.case_id)).state).toBe('confirmed');
  const categories = await json<{ items: { category_id: string }[] }>(await send('GET', '/poi-categories'), 200);
  const otherCategory = categories.items.find(item => item.category_id !== categoryId)!;
  const recategorized = await edit(second, visitor, { category_id: otherCategory.category_id });
  expect((await readCase(pending.case_id)).state).toBe('needs_review');
  const restored = await edit(recategorized, visitor, { category_id: categoryId });
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'needs_review' });
  const suspended = await readCase(pending.case_id);
  expect(suspended.current_decision).toEqual({ decision_id: original.decision_id, duplicate_poi_id: first.poi_id, primary_poi_id: second.poi_id });
  const [third, fourth] = await globalPair();
  const another = await openCase(third, fourth);
  await confirm(another, third, fourth);
  await changeVisibility(third, owner, 'private');
  const [fifth, sixth] = await globalPair();
  const newer = await openCase(fifth, sixth);
  expect((await cases('?limit=1')).items[0]?.case_id).toBe(newer.case_id);
  const page = await cases('?state=needs_review&limit=1');
  expect(page.items).toEqual([expect.objectContaining({ case_id: another.case_id, state: 'needs_review' })]);
  expect(page.next_cursor).toEqual(expect.any(String));
  await expectProblem(await send('GET', `${casesPath}?state=pending&cursor=${encodeURIComponent(page.next_cursor!)}`, moderator), 400, 'INVALID_REQUEST');
  const next = await cases(`?state=needs_review&limit=1&cursor=${encodeURIComponent(page.next_cursor!)}`);
  expect(next.items).toEqual([expect.objectContaining({ case_id: pending.case_id, state: 'needs_review' })]);
  expect(next.next_cursor).toBeNull();
  expect((await cases('?state=confirmed')).items.map(item => item.case_id)).not.toContain(pending.case_id);
  await expectProblem(await decide(suspended, mergeInput(suspended, restored, renamed, 'reconfirm')), 409, 'POI_DUPLICATE_CASE_CONFLICT');
  const corrected = await json<Decision>(await decide(suspended, mergeInput(suspended, renamed, restored, 'reconfirm')), 201);
  expect(corrected.action).toBe('reconfirm');
  expect(corrected.decision_id).not.toBe(original.decision_id);
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'confirmed' });

  const origin = (await json<Poi & { position: { lon: number; lat: number } }>(await send('GET', `/pois/${first.poi_id}`), 200)).position;
  const moved = await edit(renamed, owner, { position: { lon: origin.lon, lat: origin.lat + 0.002 } });
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'unavailable' });
  const movedBack = await edit(moved, owner, { position: origin });
  await approve(movedBack);
  expect(await readReport(submitted.report_id)).toEqual({ ...submitted, state: 'needs_review' });
  expect((await readCase(pending.case_id)).current_decision?.decision_id).toBe(corrected.decision_id);
}, casesTimeout);

it('rolls back the decision, case version, and receipt when persistence fails before commit', async () => {
  const [first, second] = await globalPair();
  const pending = await openCase(first, second);
  const command = mergeInput(pending, first, second);
  const key = randomUUID();
  const database = server.app.get(GeoDatabase);
  const transaction = database.transaction.bind(database);
  const failure = vi.spyOn(database, 'transaction').mockImplementationOnce(execute => transaction(async (client) => {
    await execute(client);
    throw new Error('Decision interrupted before commit');
  }));
  try {
    await expectProblem(await decide(pending, command, key), 503, 'DEPENDENCY_UNAVAILABLE');
    expect(failure).toHaveBeenCalledOnce();
  }
  finally {
    failure.mockRestore();
  }
  expect(await readCase(pending.case_id)).toEqual(pending);
  const result = await json<Decision>(await decide(pending, command, key), 201);
  expect(await json(await decide(pending, command, key), 201)).toEqual(result);
  expect(await readCase(pending.case_id)).toMatchObject({ state: 'confirmed', current_decision: { decision_id: result.decision_id } });
}, casesTimeout);
