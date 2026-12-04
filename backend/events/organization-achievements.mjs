import grades from './organization-achievement-grades.json' with { type: 'json' };

export async function recalculateOrganizationAchievements(client, organizationId) {
  await client.query(`
    WITH progress AS (
      INSERT INTO social.organization_achievement_progress (organization_id, trip_count, participant_count)
      SELECT $1, COUNT(DISTINCT trip_id), COUNT(DISTINCT participant_id)
      FROM social.trip_completion_facts
      WHERE organization_id = $1 AND fact_version = 1
      ON CONFLICT (organization_id) DO UPDATE SET
        trip_count = EXCLUDED.trip_count,
        participant_count = EXCLUDED.participant_count
      RETURNING trip_count, participant_count
    ),
    grades AS (
      SELECT 'organization_departures_' || threshold AS code, trip_count >= threshold AS active
      FROM progress, unnest($2::int[]) AS departure(threshold)
      UNION ALL
      SELECT 'organization_participants_' || threshold, participant_count >= threshold
      FROM progress, unnest($3::int[]) AS participant(threshold)
    ),
    changed AS (
      INSERT INTO social.organization_achievement_grants AS grant_state
        (id, organization_id, code, issued_at, active, state_version)
      SELECT gen_random_uuid(), $1, grades.code, statement_timestamp(), grades.active, 1
      FROM grades
      WHERE grades.active OR EXISTS (
        SELECT 1 FROM social.organization_achievement_grants AS existing
        WHERE existing.organization_id = $1 AND existing.code = grades.code
      )
      ON CONFLICT (organization_id, code) DO UPDATE SET
        active = EXCLUDED.active,
        state_version = grant_state.state_version + 1
      WHERE grant_state.active <> EXCLUDED.active
      RETURNING id, organization_id, code, active, state_version
    ),
    events AS (
      SELECT changed.*, gen_random_uuid() AS event_id,
        date_trunc('milliseconds', statement_timestamp()) AS occurred_at
      FROM changed
    )
    INSERT INTO social.organization_achievement_outbox_events
      (event_id, grant_id, state_version, occurred_at, envelope)
    SELECT event_id, id, state_version, occurred_at, convert_to(jsonb_build_object(
      'event_id', event_id,
      'event_type', 'organization.achievement.changed',
      'event_version', 1,
      'producer', 'social',
      'occurred_at', to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'aggregate_id', id,
      'aggregate_version', state_version,
      'payload', jsonb_build_object('organization_id', organization_id, 'code', code, 'active', active)
    )::text, 'UTF8')
    FROM events
  `, [organizationId, grades.departures, grades.participants]);
}
