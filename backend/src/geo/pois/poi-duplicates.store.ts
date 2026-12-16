import type { PoolClient } from 'pg';
import type {
  Cursor,
  DuplicateCaseState,
  DuplicateDecisionInput,
  PoiPair,
  StoredDuplicateCaseState,
} from './poi-duplicates.input.js';

type DecisionAction = DuplicateDecisionInput['action'];

interface Pair {
  pair_id: string;
  current_case_id: string | null;
}

export interface DuplicateCase extends Pair {
  case_id: string;
  case_revision_id: string;
  first_poi_id: string;
  second_poi_id: string;
  current_decision_id: string | null;
  active_decision_id: string | null;
  duplicate_poi_id: string | null;
  primary_poi_id: string | null;
  state: DuplicateCaseState;
  both_available: boolean;
}

interface DuplicateCard {
  poi_id: string;
  poi_revision_id: string;
  name: string;
  category_id: string;
  position: { lon: number; lat: number };
}

export interface ComparisonRevision {
  poi_id: string;
  poi_revision_id: string;
  duplicate_conditions_revision_id: string;
}

interface Report {
  report_id: string;
  reason: string;
  created_at: string;
}

export interface DuplicateDecision {
  duplicate_poi_id: string | null;
  primary_poi_id: string | null;
  first_poi_revision_id: string | null;
  second_poi_revision_id: string | null;
}

function available(revision: 'r' | 'first_revision' | 'second_revision', poi: 'p' | 'first_poi' | 'second_poi') {
  return `(${revision}.deleted_at IS NULL AND ${revision}.visibility = 'global'
    AND ${revision}.moderation_status = 'approved' AND ${revision}.approved_position_revision_id = ${revision}.position_revision_id
    AND geo.poi_author_publicly_available(${poi}.author_user_id))`;
}

const bothAvailable = `${available('first_revision', 'first_poi')} AND ${available('second_revision', 'second_poi')}`;

const effectiveCases = `SELECT c.id AS case_id, c.revision_id AS case_revision_id,
  pair.id AS pair_id, pair.current_case_id, pair.first_poi_id, pair.second_poi_id, c.current_decision_id,
  link.decision_id AS active_decision_id, link.duplicate_poi_id, link.primary_poi_id,
  (${bothAvailable}) IS TRUE AS both_available,
  CASE WHEN c.state = 'confirmed' AND (
    (${bothAvailable}) IS NOT TRUE OR link.case_id IS NULL
    OR duplicate.duplicate_conditions_revision_id IS DISTINCT FROM link.duplicate_conditions_revision_id
    OR primary_poi.duplicate_conditions_revision_id IS DISTINCT FROM link.primary_conditions_revision_id
  ) THEN 'needs_review' ELSE c.state END AS state,
  c.updated_at
  FROM geo.poi_duplicate_cases c
  JOIN geo.poi_duplicate_pairs pair ON pair.id = c.pair_id
  JOIN geo.pois first_poi ON first_poi.id = pair.first_poi_id
  JOIN geo.pois second_poi ON second_poi.id = pair.second_poi_id
  LEFT JOIN geo.poi_revisions first_revision ON (first_revision.poi_id, first_revision.id) = (first_poi.id, first_poi.head_revision_id)
  LEFT JOIN geo.poi_revisions second_revision ON (second_revision.poi_id, second_revision.id) = (second_poi.id, second_poi.head_revision_id)
  LEFT JOIN geo.poi_duplicate_links link ON link.case_id = c.id
  LEFT JOIN geo.pois duplicate ON duplicate.id = link.duplicate_poi_id
  LEFT JOIN geo.pois primary_poi ON primary_poi.id = link.primary_poi_id`;

function utcTimestamp(column: 'updated_at' | 'created_at') {
  return `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export async function lockDuplicateCommand(client: PoolClient, command: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [command]);
}

export async function lockDuplicatePois(client: PoolClient, pair: PoiPair) {
  await client.query('SELECT id FROM geo.pois WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [pair]);
}

export async function comparisonRevisions(client: PoolClient, pair: PoiPair) {
  const { rows } = await client.query<ComparisonRevision>(
    `SELECT p.id AS poi_id, r.id AS poi_revision_id, p.duplicate_conditions_revision_id
     FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
     WHERE p.id = ANY($1::uuid[]) AND ${available('r', 'p')} ORDER BY p.id`, [pair],
  );
  return rows;
}

export async function casePair(client: PoolClient, caseId: string): Promise<PoiPair | undefined> {
  const { rows: [pair] } = await client.query<{ first_poi_id: string; second_poi_id: string }>(
    `SELECT p.first_poi_id, p.second_poi_id FROM geo.poi_duplicate_cases c
     JOIN geo.poi_duplicate_pairs p ON p.id = c.pair_id WHERE c.id = $1`, [caseId],
  );
  return pair ? [pair.first_poi_id, pair.second_poi_id] : undefined;
}

export async function readDuplicateCase(client: PoolClient, caseId: string) {
  const { rows: [item] } = await client.query<DuplicateCase>(`${effectiveCases} WHERE c.id = $1`, [caseId]);
  return item;
}

export async function listDuplicateCases(client: PoolClient, state: DuplicateCaseState | undefined, cursor: Cursor | undefined, limit: number) {
  const { rows } = await client.query<{ case_id: string; state: DuplicateCaseState; updated_at: string }>(
    `SELECT case_id, state, ${utcTimestamp('updated_at')} AS updated_at FROM (${effectiveCases}) visible
     WHERE case_id = current_case_id AND ($1::text IS NULL OR state = $1)
       AND ($2::timestamptz IS NULL OR (updated_at, case_id) < ($2::timestamptz, $3::uuid))
     ORDER BY visible.updated_at DESC, case_id DESC LIMIT $4`, [state ?? null, cursor?.at ?? null, cursor?.id ?? null, limit],
  );
  return rows;
}

export async function duplicateCards(client: PoolClient, pair: PoiPair) {
  const { rows } = await client.query<DuplicateCard>(
    `SELECT p.id AS poi_id, r.id AS poi_revision_id, r.category_id, r.name,
       jsonb_build_object('lon', public.ST_X(pos.geom), 'lat', public.ST_Y(pos.geom)) AS position
     FROM geo.pois p JOIN geo.poi_revisions r ON (r.poi_id, r.id) = (p.id, p.head_revision_id)
     JOIN geo.poi_position_revisions pos ON (pos.poi_id, pos.id) = (p.id, r.position_revision_id)
     WHERE p.id = ANY($1::uuid[]) AND ${available('r', 'p')} ORDER BY p.id`, [pair],
  );
  return rows;
}

export async function listCaseReports(client: PoolClient, caseId: string, cursor: Cursor | undefined, limit: number) {
  const { rows } = await client.query<Report>(
    `SELECT id AS report_id, reason, ${utcTimestamp('created_at')} AS created_at
     FROM geo.poi_duplicate_reports WHERE case_id = $1
       AND ($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3::uuid))
     ORDER BY geo.poi_duplicate_reports.created_at DESC, id DESC LIMIT $4`, [caseId, cursor?.at ?? null, cursor?.id ?? null, limit],
  );
  return rows;
}

export async function readReportState(client: PoolClient, actorId: string, reportId: string) {
  const { rows: [report] } = await client.query<{ state: DuplicateCaseState | 'unavailable' }>(
    `SELECT CASE WHEN both_available THEN state ELSE 'unavailable' END AS state FROM (${effectiveCases}) visible
     WHERE case_id = (SELECT case_id FROM geo.poi_duplicate_reports WHERE id = $1 AND actor_user_id = $2)`, [reportId, actorId],
  );
  return report;
}

export async function reportReceipt(client: PoolClient, actorId: string, key: string) {
  const { rows: [receipt] } = await client.query<{ report_id: string; fingerprint: string }>(
    'SELECT id AS report_id, fingerprint FROM geo.poi_duplicate_reports WHERE (actor_user_id, idempotency_key) = ($1,$2)', [actorId, key],
  );
  return receipt;
}

export async function decisionReceipt(client: PoolClient, caseId: string, actorId: string, key: string) {
  const { rows: [receipt] } = await client.query<{ decision_id: string; action: DecisionAction; fingerprint: string }>(
    `SELECT id AS decision_id, action, fingerprint FROM geo.poi_duplicate_decisions
     WHERE (case_id, actor_user_id, idempotency_key) = ($1,$2,$3)`, [caseId, actorId, key],
  );
  return receipt;
}

export async function getOrCreatePair(client: PoolClient, pair: PoiPair) {
  await client.query(
    `INSERT INTO geo.poi_duplicate_pairs (first_poi_id, second_poi_id) VALUES ($1,$2)
     ON CONFLICT (first_poi_id, second_poi_id) DO NOTHING`, [...pair],
  );
  const { rows: [record] } = await client.query<Pair>(
    `SELECT id AS pair_id, current_case_id FROM geo.poi_duplicate_pairs WHERE (first_poi_id, second_poi_id) = ($1,$2)`, [...pair],
  );
  return record!;
}

export async function createDuplicateCase(client: PoolClient, pairId: string) {
  const { rows: [item] } = await client.query<{ id: string }>(
    'INSERT INTO geo.poi_duplicate_cases (pair_id) VALUES ($1) RETURNING id', [pairId],
  );
  await client.query('UPDATE geo.poi_duplicate_pairs SET current_case_id = $2 WHERE id = $1', [pairId, item!.id]);
  return item!.id;
}

export async function storeDuplicateReport(client: PoolClient, caseId: string, actorId: string, key: string, hash: string, reason: string) {
  const { rows: [report] } = await client.query<{ report_id: string }>(
    `INSERT INTO geo.poi_duplicate_reports (case_id, actor_user_id, idempotency_key, fingerprint, reason)
     VALUES ($1,$2,$3,$4,$5) RETURNING id AS report_id`, [caseId, actorId, key, hash, reason],
  );
  await client.query(
    'UPDATE geo.poi_duplicate_cases SET revision_id = gen_random_uuid(), updated_at = clock_timestamp() WHERE id = $1', [caseId],
  );
  return report!;
}

export async function incompatibleDuplicateLink(client: PoolClient, caseId: string, duplicate: string, primary: string) {
  const { rows: [found] } = await client.query(
    `SELECT 1 FROM geo.poi_duplicate_links WHERE case_id <> $1 AND (duplicate_poi_id IN ($2,$3) OR primary_poi_id = $2) LIMIT 1`,
    [caseId, duplicate, primary],
  );
  return Boolean(found);
}

export async function storeDuplicateDecision(
  client: PoolClient, item: DuplicateCase, actorId: string, key: string, hash: string, input: DuplicateDecisionInput, decision: DuplicateDecision,
) {
  const { rows: [stored] } = await client.query<{ decision_id: string; action: DecisionAction }>(
    `INSERT INTO geo.poi_duplicate_decisions (case_id, actor_user_id, idempotency_key, fingerprint, action, reason,
       first_poi_revision_id, second_poi_revision_id, duplicate_poi_id, primary_poi_id, previous_decision_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id AS decision_id, action`,
    [item.case_id, actorId, key, hash, input.action, input.reason, decision.first_poi_revision_id, decision.second_poi_revision_id,
      decision.duplicate_poi_id, decision.primary_poi_id, item.current_decision_id],
  );
  return stored!;
}

export async function storeDuplicateLink(client: PoolClient, caseId: string, decisionId: string, duplicate: ComparisonRevision, primary: ComparisonRevision) {
  await client.query(
    `INSERT INTO geo.poi_duplicate_links (duplicate_poi_id, primary_poi_id, case_id, decision_id, duplicate_conditions_revision_id, primary_conditions_revision_id)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (duplicate_poi_id) DO UPDATE SET
       decision_id = EXCLUDED.decision_id, duplicate_conditions_revision_id = EXCLUDED.duplicate_conditions_revision_id,
       primary_conditions_revision_id = EXCLUDED.primary_conditions_revision_id`,
    [duplicate.poi_id, primary.poi_id, caseId, decisionId, duplicate.duplicate_conditions_revision_id, primary.duplicate_conditions_revision_id],
  );
}

export async function removeDuplicateLink(client: PoolClient, caseId: string, decisionId: string) {
  await client.query('DELETE FROM geo.poi_duplicate_links WHERE (case_id, decision_id) = ($1,$2)', [caseId, decisionId]);
}

export async function advanceDuplicateCase(client: PoolClient, caseId: string, decisionId: string, state: StoredDuplicateCaseState) {
  await client.query(
    `UPDATE geo.poi_duplicate_cases SET current_decision_id = $2, state = $3,
       revision_id = gen_random_uuid(), updated_at = clock_timestamp() WHERE id = $1`, [caseId, decisionId, state],
  );
}
