import { recalculateOrganizationAchievements } from './organization-achievements.mjs';

export class CompletionProjectionConflict extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function matchesCompletionIdentity(event, source) {
  return event.aggregate_id === source.completion_id
    && event.payload.trip_id === source.trip_id
    && event.payload.participant_id === source.participant_id
    && (event.payload.organizer_id ?? null) === (source.organizer_id ?? null)
    && (event.payload.organization_id ?? null) === (source.organization_id ?? null);
}

async function transaction(pool, operation) {
  const client = await pool.connect();
  let discard = false;
  function disconnected() {
    discard = true;
  }
  client.on('error', disconnected);
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE tropio_social_runtime; SET LOCAL search_path TO pg_catalog');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  }
  catch (error) {
    try {
      await client.query('ROLLBACK');
    }
    catch {
      discard = true;
    }
    throw error;
  }
  finally {
    client.off('error', disconnected);
    client.release(discard);
  }
}

async function recalculateProgress(client, users) {
  await client.query(`
    INSERT INTO social.trip_completion_progress (user_id, travel_count, organizing_count)
    SELECT subject.user_id,
      (SELECT count(*) FROM social.trip_completion_facts
       WHERE participant_id = subject.user_id AND fact_version = 1),
      (SELECT count(DISTINCT trip_id) FROM social.trip_completion_facts
       WHERE organizer_id = subject.user_id AND organization_id IS NULL
         AND participant_id <> organizer_id AND fact_version = 1)
    FROM unnest($1::uuid[]) AS subject(user_id)
    ON CONFLICT (user_id) DO UPDATE SET
      travel_count = EXCLUDED.travel_count, organizing_count = EXCLUDED.organizing_count
  `, [users]);
}

async function applyFact(client, source) {
  const version = source.fact_version;
  const fields = [source.completion_id, source.trip_id, source.participant_id, source.organizer_id,
    source.confirmed_at, source.source_scope, source.source_publication_id, source.organization_id];
  await client.query(`
    SELECT pg_advisory_xact_lock(hashtextextended('social.trip_completion_fact:' || $1::uuid::text, 0))
  `, [source.completion_id]);
  const { rows: [previous] } = await client.query(`
    SELECT fact_version,
      (trip_id, participant_id, organizer_id, organization_id)
        IS NOT DISTINCT FROM ($2::uuid, $3::uuid, $4::uuid, $8::uuid) AS same_identity,
      confirmed_at = $5::timestamptz AND source_scope = $6
        AND source_publication_id IS NOT DISTINCT FROM $7::uuid AS same_context
    FROM social.trip_completion_facts WHERE completion_id = $1
  `, fields);
  if (previous && !previous.same_identity) {
    throw new CompletionProjectionConflict('conflicting_fact_identity');
  }
  if (previous && !previous.same_context) {
    throw new CompletionProjectionConflict('conflicting_fact_context');
  }
  if (previous && previous.fact_version >= version) {
    return previous.fact_version === version ? 'unchanged' : 'stale';
  }

  const users = [...new Set([source.participant_id, source.organizer_id].filter(user => user != null))].sort();
  for (const user of users) {
    await client.query(`
      SELECT pg_advisory_xact_lock(hashtextextended('social.trip_completion_subject:' || $1::uuid::text, 0))
    `, [user]);
  }
  if (source.organization_id) {
    await client.query(`
      SELECT pg_advisory_xact_lock(hashtextextended('social.trip_completion_organization:' || $1::uuid::text, 0))
    `, [source.organization_id]);
  }
  const { rowCount: occupied } = await client.query(`
    SELECT 1 FROM social.trip_completion_facts
    WHERE trip_id = $1 AND participant_id = $2 AND completion_id <> $3
  `, [source.trip_id, source.participant_id, source.completion_id]);
  if (occupied) {
    throw new CompletionProjectionConflict('conflicting_participation_fact');
  }
  await client.query(`
    INSERT INTO social.trip_completion_facts
      (completion_id, trip_id, participant_id, organizer_id, confirmed_at, source_scope, source_publication_id, organization_id, fact_version)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    ON CONFLICT (completion_id) DO UPDATE SET fact_version = EXCLUDED.fact_version
  `, [...fields, version]);
  await recalculateProgress(client, users);
  if (source.organization_id) {
    await recalculateOrganizationAchievements(client, source.organization_id);
  }
  return 'applied';
}

export function createSocialCompletionStore(pool) {
  return {
    applySnapshot(source) {
      return transaction(pool, client => applyFact(client, source));
    },
    applyEvent(event, fingerprint, source) {
      return transaction(pool, async (client) => {
        const { rowCount: inserted } = await client.query(`
          INSERT INTO social.trip_completion_inbox (event_id, fingerprint) VALUES ($1, $2)
          ON CONFLICT (event_id) DO NOTHING
        `, [event.event_id, fingerprint]);
        if (!inserted) {
          const { rows: [previous] } = await client.query(`
            SELECT fingerprint FROM social.trip_completion_inbox WHERE event_id = $1
          `, [event.event_id]);
          if (previous?.fingerprint !== fingerprint) {
            throw new CompletionProjectionConflict('conflicting_event_id');
          }
        }
        if (!matchesCompletionIdentity(event, source)) {
          throw new CompletionProjectionConflict('conflicting_fact_identity');
        }
        const result = await applyFact(client, source);
        return !inserted && result !== 'applied' ? 'duplicate' : result;
      });
    },
    async recordConflict({ partition, offset, reason }) {
      await transaction(pool, client => client.query(`
        INSERT INTO social.trip_completion_conflicts (partition, message_offset, reason) VALUES ($1, $2, $3)
        ON CONFLICT (partition, message_offset) DO NOTHING
      `, [partition, offset, reason]));
    },
    firstConflict() {
      return transaction(pool, async (client) => {
        const { rows: [conflict] } = await client.query(`
          SELECT partition, message_offset, reason FROM social.trip_completion_conflicts
          ORDER BY recorded_at, partition, message_offset LIMIT 1
        `);
        return conflict;
      });
    },
  };
}
