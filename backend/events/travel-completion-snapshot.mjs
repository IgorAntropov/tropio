const completionFacts = `
  SELECT f.id AS completion_id, f.trip_id, f.participant_id, f.organizer_id, f.organization_id,
         CASE WHEN r.completion_id IS NULL THEN 1 ELSE 2 END AS fact_version,
         CASE WHEN r.completion_id IS NULL THEN 'confirmed' ELSE 'revoked' END AS status,
         to_char(f.confirmed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS confirmed_at,
         f.source_scope, f.source_publication_id
  FROM travel.trip_completions f
  LEFT JOIN travel.trip_completion_revocations r ON r.completion_id = f.id
`;

async function readSnapshot(pool, sql, params) {
  const client = await pool.connect();
  let discard = false;
  const disconnected = () => {
    discard = true;
  };
  client.on('error', disconnected);
  try {
    await client.query('BEGIN READ ONLY');
    await client.query(`
      SET LOCAL ROLE tropio_travel_runtime;
      SET LOCAL search_path TO pg_catalog;
    `);
    const { rows } = await client.query(sql, params);
    await client.query('COMMIT');
    return rows;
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

export function createTravelCompletionSnapshot(pool) {
  return {
    async page(afterId, limit) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
        throw new RangeError('Travel completion snapshot page size must be an integer from 1 to 500');
      }
      return readSnapshot(pool, `
        ${completionFacts}
        WHERE ($1::uuid IS NULL OR f.id > $1)
        ORDER BY f.id
        LIMIT $2
      `, [afterId, limit]);
    },
    async find(id) {
      const [row] = await readSnapshot(pool, `
        ${completionFacts}
        WHERE f.id = $1
      `, [id]);
      return row;
    },
  };
}
