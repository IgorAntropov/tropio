import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
} from 'vitest';
import { PoiReportRetention } from '../src/geo/pois/poi-report-retention.js';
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
  server,
  visitor,
} from './geo-http-fixture.js';
import type {
  Actor,
  Poi,
  Position,
} from './geo-http-fixture.js';
import { tripCover } from './trip-cover-fixture.js';

type PublicPlace = Poi & { report_revision_id: string };
type Photo = { media_id: string; href: string };
type Publication = {
  poi_id: string;
  workflow_revision_id: string;
  state: string;
  has_publication: boolean;
  draft: {
    name: string;
    description: string;
    position: Position;
    media: Photo[];
  };
  moderation_feedback?: object[];
};
type Report = { report_id: string; status_href: string };
type ReportCase = {
  case_id: string;
  case_revision_id: string;
  report_revision_id: string;
  available_actions: string[];
  materials: { reports: { report_id: string }[]; photos: object[] } | null;
};

const casesPath = '/poi-report-cases';
const poiPath = (id: string) => `/pois/${id}`;
const publicationPath = (id: string) => `${poiPath(id)}/publication`;
const casePath = (id: string) => `${casesPath}/${id}`;
const photoPath = (id: string, mediaId: string) => `${poiPath(id)}/media/${mediaId}`;
const draftPhotoPath = (id: string, mediaId: string) => `${publicationPath(id)}/draft-media/${mediaId}`;

function content(name: string, position: Position, description = 'Сведения автора о месте') {
  return {
    name,
    category_id: categoryId,
    position,
    description,
  };
}

async function create(name: string, position: Position, visibility: 'private' | 'global' = 'private') {
  return json<Poi>(await send('POST', '/pois', owner, { ...content(name, position), visibility }), 201);
}

function edit(item: Publication, changes: object, key?: string) {
  const { name, position, description } = item.draft;
  return send('PUT', publicationPath(item.poi_id), owner, {
    ...content(name, position, description),
    workflow_revision_id: item.workflow_revision_id,
    ...changes,
  }, { key });
}

async function draft(name: string, point: Position) {
  const initial = await create(name, point);
  return json<Publication>(await send('PUT', publicationPath(initial.poi_id), owner, {
    ...content(name, point),
    workflow_revision_id: null,
  }), 200);
}

function submit(item: Publication) {
  return send('POST', `${publicationPath(item.poi_id)}/submit`, owner, {
    workflow_revision_id: item.workflow_revision_id,
  }).then(response => json<Publication>(response, 200));
}

function publish(item: Publication, changes: object = {}) {
  return send('POST', `${publicationPath(item.poi_id)}/decide`, moderator, {
    decision: 'approved',
    workflow_revision_id: item.workflow_revision_id,
    ...changes,
  });
}

function publicPlace(poiId: string) {
  return send('GET', `${poiPath(poiId)}?scope=global`).then(response => json<PublicPlace>(response, 200));
}

function ownerPublication(poiId: string) {
  return send('GET', publicationPath(poiId), owner).then(response => json<Publication>(response, 200));
}

async function file(place: PublicPlace, reason: string, target: object) {
  return json<Report>(await send('POST', `${poiPath(place.poi_id)}/reports`, visitor, {
    report_revision_id: place.report_revision_id,
    reason,
    target,
    details: 'Приватное пояснение заявителя',
  }), 201);
}

function readCase(caseId: string) {
  return send('GET', casePath(caseId), moderator).then(response => json<ReportCase>(response, 200));
}

async function caseFor(report: Report, state: 'under_review' | 'correction_requested' = 'under_review') {
  const { items } = await json<{ items: { case_id: string }[] }>(await send('GET', `${casesPath}?state=${state}&limit=100`, moderator), 200);
  const cases = await Promise.all(items.map(item => readCase(item.case_id)));
  const found = cases.find(item => item.materials?.reports.some(entry => entry.report_id === report.report_id));
  if (!found) {
    throw new Error(`Open case missing for report ${report.report_id}`);
  }
  return found;
}

function decision(item: ReportCase, fields: object, who = moderator, key?: string) {
  return send('POST', `${casePath(item.case_id)}/decisions`, who, {
    case_revision_id: item.case_revision_id,
    report_revision_id: item.report_revision_id,
    basis: 'Внутреннее решение модератора',
    ...fields,
  }, { key });
}

function evidence(item: ReportCase, mediaId: string, who: Actor, extra: object = {}) {
  return send('POST', `${casePath(item.case_id)}/evidence/photos/${mediaId}/view`, who, {
    case_revision_id: item.case_revision_id,
    variant: 'original',
    ...extra,
  });
}

function status(report: Report) {
  return send('GET', report.status_href, visitor).then(response => json(response, 200));
}

it.each([
  {
    name: 'Место для исправления названия',
    lon: 114.13,
    reason: 'inaccurate_details',
    reportTarget: { kind: 'name' },
    correctionTarget: { kind: 'name' },
    unrelated: { description: 'Дополнительные сведения автора' },
    corrected: { name: 'Проверенное название места' },
  },
  {
    name: 'Место, которое временно закрыто',
    lon: 114.18,
    reason: 'closed_or_missing',
    reportTarget: { kind: 'place' },
    correctionTarget: { kind: 'description' },
    unrelated: { name: 'Уточнённое название временно закрытого места' },
    corrected: { description: 'Место закрыто до окончания работ' },
  },
])('returns safe author feedback and confirms only an explicit correction for $reason', async ({
  name, lon, reason, reportTarget, correctionTarget, unrelated, corrected,
}) => {
  const initial = await draft(name, { lon, lat: 51 });
  const published = await json<Publication>(await publish(await submit(initial)), 200);
  const before = await publicPlace(published.poi_id);
  const report = await file(before, reason, reportTarget);
  const item = await caseFor(report);
  expect(item.available_actions).toContain('request_correction');
  await json(await decision(item, {
    action: 'request_correction',
    author_reason: reason,
    correction_target: correctionTarget,
  }), 200);
  expect(await status(report)).toMatchObject({ state: 'correction_requested', outcome: null });
  const feedback = (await ownerPublication(published.poi_id)).moderation_feedback;
  expect(feedback).toEqual([expect.objectContaining({
    action: 'request_correction',
    reason,
    target: correctionTarget,
    next_step: 'edit_and_submit',
  })]);
  expect(JSON.stringify(feedback)).not.toContain('Внутреннее решение модератора');
  expect(JSON.stringify(feedback)).not.toContain('Приватное пояснение заявителя');
  expect(JSON.stringify(feedback)).not.toContain(visitor.id);
  expect((await send('GET', publicationPath(published.poi_id), visitor)).status).toBe(404);
  expect(await publicPlace(published.poi_id)).toEqual(before);

  function resolution(reportCase: ReportCase) {
    return { resolve_report_cases: [{ case_id: reportCase.case_id, case_revision_id: reportCase.case_revision_id }] };
  }

  const pendingUnrelated = await submit(await json<Publication>(await edit(published, unrelated), 200));
  const review = await json<Publication>(await send('GET', `${publicationPath(published.poi_id)}?scope=moderation`, moderator), 200);
  expect(review).not.toHaveProperty('moderation_feedback');
  const correction = await readCase(item.case_id);
  expect(review).toHaveProperty('report_corrections', [{
    case_id: correction.case_id,
    case_revision_id: correction.case_revision_id,
    reason,
    target: correctionTarget,
  }]);
  expect(await ownerPublication(published.poi_id)).not.toHaveProperty('report_corrections');
  await problem(await publish(pendingUnrelated, resolution(correction)), 'POST', '/pois/{poiId}/publication/decide', 409, 'POI_REPORT_CASE_CONFLICT');
  const ordinaryApproval = await json<Publication>(await publish(pendingUnrelated), 200);
  expect(await status(report)).toMatchObject({ state: 'correction_requested', outcome: null });
  expect(await publicPlace(published.poi_id)).toMatchObject(unrelated);

  const changed = await submit(await json<Publication>(await edit(ordinaryApproval, corrected), 200));
  const updated = await readCase(item.case_id);
  await json(await publish(changed, resolution(updated)), 200);
  expect(await status(report)).toMatchObject({ state: 'resolved', outcome: 'corrected' });
  expect(await publicPlace(published.poi_id)).toMatchObject(corrected);
});

it('lists all requested corrections for a pending location change without serving the old public card', async () => {
  const initial = await draft('Место для проверки запроса на перенос', { lon: 114.29, lat: 51 });
  const published = await json<Publication>(await publish(await submit(initial)), 200);
  const place = await publicPlace(published.poi_id);
  const positionReport = await file(place, 'wrong_position', { kind: 'position' });
  const nameReport = await file(place, 'inaccurate_details', { kind: 'name' });
  await file(place, 'privacy_disclosure', { kind: 'description' });
  for (const [report, reason, kind] of [
    [positionReport, 'wrong_position', 'position'],
    [nameReport, 'inaccurate_details', 'name'],
  ] as const) {
    await json(await decision(await caseFor(report), {
      action: 'request_correction',
      author_reason: reason,
      correction_target: { kind },
    }), 200);
  }

  const pending = await submit(await json<Publication>(await edit(published, {
    name: 'Проверенное место после переноса',
    position: { lon: 114.3, lat: 51 },
  }), 200));
  const positionCase = await caseFor(positionReport, 'correction_requested');
  const nameCase = await caseFor(nameReport, 'correction_requested');
  expect(positionCase).toMatchObject({ report_revision_id: null, materials: { poi_id: published.poi_id } });
  expect(positionCase.materials).not.toHaveProperty('current_card');
  const url = `${publicationPath(published.poi_id)}?scope=moderation`;
  expect((await send('GET', url, visitor)).status).toBe(404);
  const review = await json<Publication>(await send('GET', url, moderator), 200);
  const corrections = [
    {
      case_id: positionCase.case_id,
      case_revision_id: positionCase.case_revision_id,
      reason: 'wrong_position',
      target: { kind: 'position' },
    },
    {
      case_id: nameCase.case_id,
      case_revision_id: nameCase.case_revision_id,
      reason: 'inaccurate_details',
      target: { kind: 'name' },
    },
  ];
  expect(review).toHaveProperty('report_corrections', expect.arrayContaining(corrections));
  expect(review).toHaveProperty('report_corrections.length', corrections.length);
  await json(await publish(pending, {
    resolve_report_cases: corrections.map(({ case_id, case_revision_id }) => ({ case_id, case_revision_id })),
  }), 200);
  expect(await readCase(positionCase.case_id)).toMatchObject({ materials: null });
  expect(await status(positionReport)).toMatchObject({ state: 'resolved' });
  expect(await status(nameReport)).toMatchObject({ state: 'resolved' });
});

it('limits photo evidence to its open case and hides only the chosen photograph', async () => {
  const initial = await draft('Поляна для проверки фотографий', { lon: 115.19, lat: 51 });
  const photo = await tripCover('png');
  const upload = async () => json<Photo>(await send('POST', `${publicationPath(initial.poi_id)}/draft-media`, owner, photo), 201);
  const [target, remaining] = await Promise.all([upload(), upload()]);
  const withPhotos = await json<Publication>(await edit(initial, { media_ids: [target.media_id, remaining.media_id] }), 200);
  const published = await json<Publication>(await publish(await submit(withPhotos)), 200);
  await geoPool.query('UPDATE geo.poi_media SET position = position + 10 WHERE poi_id = $1', [published.poi_id]);
  const place = await publicPlace(published.poi_id);
  const photoNumber = place.media.findIndex(media => media.media_id === target.media_id) + 1;
  expect(photoNumber).toBeGreaterThan(0);
  const reported = await file(place, 'privacy_disclosure', { kind: 'photo', media_id: target.media_id });
  const linked = await file(place, 'content_violation', { kind: 'photo', media_id: target.media_id });
  const unrelated = await file(place, 'wrong_position', { kind: 'position' });
  const item = await caseFor(reported);
  const otherCase = await caseFor(unrelated);
  expect(item.available_actions).toContain('hide_photo');
  expect(item.materials?.photos).toEqual([expect.objectContaining({ media_id: target.media_id, original_requires_basis: true })]);
  expect((await evidence(item, target.media_id, visitor)).status).toBe(404);
  expect((await evidence(otherCase, target.media_id, moderator)).status).toBe(404);
  expect((await evidence(item, remaining.media_id, moderator)).status).toBe(404);
  expect((await evidence(item, target.media_id, moderator)).status).toBe(400);

  const temporary = await actor();
  await identityPool.query('INSERT INTO identity.user_roles (user_id, role_code) VALUES ($1, $2)', [temporary.id, 'poi_moderator']);
  const rationale = { basis: 'Оригинал нужен, чтобы проверить раскрытые сведения' };
  const view = await evidence(item, target.media_id, temporary, rationale);
  expect(view.status).toBe(200);
  expect(view.headers.get('cache-control')).toBe('private, no-store');
  expect(view.headers.get('vary')?.split(',').map(value => value.trim().toLowerCase())).toContain('cookie');
  expect(view.headers.get('x-content-type-options')).toBe('nosniff');
  expect(view.headers.get('content-type')).toBe('image/webp');
  const viewed = Buffer.from(await view.arrayBuffer());
  const direct = await send('GET', photoPath(place.poi_id, target.media_id));
  expect(direct.status).toBe(200);
  expect(viewed.equals(Buffer.from(await direct.arrayBuffer()))).toBe(true);

  const pending = await submit(await json<Publication>(await edit(published, { description: 'Уточнённые сведения автора' }), 200));
  const hide = { action: 'hide_photo', author_reason: 'privacy_disclosure', media_id: target.media_id };
  expect((await decision(otherCase, hide)).status).toBe(404);
  expect((await decision(item, { ...hide, media_id: remaining.media_id })).status).toBe(404);
  const key = randomUUID();
  const hidden = await json(await decision(item, hide, temporary, key), 200);
  expect(hidden).toMatchObject({ outcome: 'photo_hidden', state: 'resolved' });
  expect(hidden).not.toHaveProperty('photo_number');
  expect(await json(await decision(item, hide, temporary, key), 200)).toEqual(hidden);
  await identityPool.query('DELETE FROM identity.user_roles WHERE (user_id, role_code) = ($1, $2)', [temporary.id, 'poi_moderator']);
  expect((await decision(item, hide, temporary, key)).status).toBe(404);
  expect((await evidence(item, target.media_id, moderator, rationale)).status).toBe(404);
  const openPhotoCase = await caseFor(linked);
  expect((await evidence(openPhotoCase, target.media_id, temporary, rationale)).status).toBe(404);
  expect((await evidence(openPhotoCase, target.media_id, moderator)).status).toBe(400);
  const evidenceAfterHide = await evidence(openPhotoCase, target.media_id, moderator, rationale);
  expect(evidenceAfterHide.status).toBe(200);
  expect(Buffer.from(await evidenceAfterHide.arrayBuffer()).equals(viewed)).toBe(true);
  const { rows: audit } = await geoPool.query('SELECT sensitive FROM geo.poi_report_photo_views WHERE case_id = $1', [openPhotoCase.case_id]);
  expect(audit).toEqual([{ sensitive: true }]);
  expect(await json(await decision(openPhotoCase, { action: 'close_without_action' }), 200)).toMatchObject({
    state: 'closed_without_action',
    outcome: 'subject_unavailable',
  });
  expect((await evidence(openPhotoCase, target.media_id, moderator, rationale)).status).toBe(404);

  const current = await publicPlace(place.poi_id);
  expect(current.media).toEqual([expect.objectContaining({ media_id: remaining.media_id })]);
  expect(current.report_revision_id).not.toBe(place.report_revision_id);
  expect((await send('GET', photoPath(place.poi_id, target.media_id))).status).toBe(404);
  expect((await send('GET', draftPhotoPath(place.poi_id, target.media_id), owner)).status).toBe(404);
  expect((await send('GET', photoPath(place.poi_id, remaining.media_id))).status).toBe(200);
  expect(await status(reported)).toMatchObject({ state: 'resolved', outcome: 'photo_hidden', poi_href: poiPath(place.poi_id) });
  expect((await publish(pending)).status).toBe(409);
  const revised = await ownerPublication(place.poi_id);
  expect(revised.draft.media).toEqual([expect.objectContaining({ media_id: remaining.media_id })]);
  expect(revised.moderation_feedback).toEqual([expect.objectContaining({
    action: 'hide_photo',
    photo_number: photoNumber,
    target: { kind: 'photo', media_id: target.media_id },
  })]);
  expect(revised.moderation_feedback?.[0]).not.toHaveProperty('href');
  await problem(await edit(revised, { media_ids: [target.media_id, remaining.media_id] }), 'PUT', '/pois/{poiId}/publication', 409, 'POI_REVISION_CONFLICT');
  const next = await json<Publication>(await edit(revised, { media_ids: [remaining.media_id] }), 200);
  await json(await publish(await submit(next)), 200);
  expect((await publicPlace(place.poi_id)).media).toEqual([expect.objectContaining({ media_id: remaining.media_id })]);

  const blob = () => geoPool.query('SELECT 1 FROM geo.poi_publication_media_blobs WHERE (poi_id,media_id) = ($1,$2)', [place.poi_id, target.media_id]);
  expect((await blob()).rowCount).toBe(1);
  await expect(geoPool.query(
    'UPDATE geo.poi_report_hidden_media SET purge_after = hidden_at WHERE (poi_id,media_id) = ($1,$2)', [place.poi_id, target.media_id],
  )).rejects.toMatchObject({ code: '42501' });
  await server.app.get(PoiReportRetention).cleanup();
  expect((await blob()).rowCount).toBe(1);
  expect((await geoPool.query(
    'SELECT 1 FROM geo.poi_report_hidden_media WHERE (poi_id,media_id) = ($1,$2) AND purged_at IS NULL', [place.poi_id, target.media_id],
  )).rowCount).toBe(1);
  const afterCleanup = await ownerPublication(place.poi_id);
  await problem(await edit(afterCleanup, { media_ids: [target.media_id] }), 'PUT', '/pois/{poiId}/publication', 409, 'POI_REVISION_CONFLICT');
  expect((await send('GET', photoPath(place.poi_id, target.media_id))).status).toBe(404);
  expect((await send('GET', photoPath(place.poi_id, remaining.media_id))).status).toBe(200);
}, 20_000);

it('withdraws legacy and standalone places while keeping owner drafts and safe reporter statuses', async () => {
  const legacy = await create('Старое место для снятия', { lon: 116.27, lat: 51 }, 'global');
  await approve(legacy);
  const standalone = await draft('Самостоятельное место для снятия', { lon: 117.35, lat: 51 });
  const published = await json<Publication>(await publish(await submit(standalone)), 200);
  const changedName = 'Последний сохранённый черновик автора';
  await json(await edit(published, { name: changedName }), 200);

  for (const [poiId, expectedDraft] of [[legacy.poi_id, legacy.name], [standalone.poi_id, changedName]] as const) {
    const place = await publicPlace(poiId);
    const reported = await file(place, 'privacy_disclosure', { kind: 'position' });
    const item = await caseFor(reported);
    expect(item.available_actions).toContain('withdraw_publication');
    const command = { action: 'withdraw_publication', author_reason: 'privacy_disclosure' };
    expect((await decision(item, command, visitor)).status).toBe(404);
    expect(await json(await decision(item, command), 200)).toMatchObject({ outcome: 'publication_withdrawn', state: 'resolved' });
    expect((await send('GET', `${poiPath(poiId)}?scope=global`)).status).toBe(404);
    expect(await status(reported)).toEqual({
      report_id: reported.report_id,
      state: 'resolved',
      outcome: 'publication_withdrawn',
      created_at: expect.any(String),
      updated_at: expect.any(String),
      closed_at: expect.any(String),
    });
    expect(await ownerPublication(poiId)).toMatchObject({
      has_publication: false,
      draft: { name: expectedDraft },
      moderation_feedback: [expect.objectContaining({ action: 'withdraw_publication', next_step: 'submit_for_review' })],
    });
    expect((await send('GET', publicationPath(poiId), visitor)).status).toBe(404);
  }
});
