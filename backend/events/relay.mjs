const outboxes = new Map([
  ['travel/domain', {
    table: 'travel.outbox_events',
    role: 'tropio_travel_runtime',
    topic: 'tropio.travel.domain',
    pruneFunction: 'travel.prune_outbox',
  }],
  ['travel/completions', {
    table: 'travel.completion_outbox_events',
    role: 'tropio_travel_runtime',
    topic: 'tropio.travel.completions',
    pruneFunction: 'travel.prune_completion_outbox',
  }],
  ['geo/domain', {
    table: 'geo.outbox_events',
    role: 'tropio_geo_runtime',
    topic: 'tropio.geo.domain',
    pruneFunction: 'geo.prune_outbox',
  }],
]);

function outboxFor(owner, stream) {
  const outbox = outboxes.get(`${owner}/${stream}`);
  if (!outbox) {
    throw new Error('Unknown outbox stream');
  }
  return outbox;
}

export async function relayNext({ pool, owner, stream = 'domain', producer, afterAck }) {
  const { table, role, topic } = outboxFor(owner, stream);
  const client = await pool.connect();
  let discarded = false;
  const disconnected = () => {
    discarded = true;
  };
  client.on('error', disconnected);
  let transactionOpen = false;
  try {
    await client.query('BEGIN');
    transactionOpen = true;
    await client.query(`SET LOCAL ROLE ${role}`);
    await client.query('SET LOCAL search_path TO pg_catalog');
    const { rows: [event] } = await client.query(`
      SELECT candidate.event_id, candidate.aggregate_id, candidate.envelope
      FROM ${table} candidate
      WHERE candidate.published_at IS NULL AND candidate.expired_at IS NULL
        AND candidate.next_attempt_at <= now() AND candidate.occurred_at > now() - interval '37 days'
        AND NOT EXISTS (
          SELECT FROM ${table} earlier
          WHERE earlier.aggregate_id = candidate.aggregate_id AND earlier.aggregate_version < candidate.aggregate_version
            AND earlier.published_at IS NULL AND earlier.expired_at IS NULL
        )
      ORDER BY candidate.next_attempt_at, candidate.aggregate_id, candidate.aggregate_version
      LIMIT 1 FOR UPDATE OF candidate SKIP LOCKED
    `);
    if (!event) {
      await client.query('COMMIT');
      return false;
    }

    try {
      await producer.send({
        topic,
        acks: -1,
        messages: [{ key: event.aggregate_id, value: event.envelope }],
      });
    }
    catch (error) {
      await client.query(`
        UPDATE ${table}
        SET attempt_count = attempt_count + 1,
          next_attempt_at = clock_timestamp() + make_interval(secs => least(60, power(2, least(attempt_count, 6))::integer))
        WHERE event_id = $1
      `, [event.event_id]);
      await client.query('COMMIT');
      transactionOpen = false;
      throw error;
    }

    await afterAck?.(event.event_id);
    await client.query(`
      UPDATE ${table} SET published_at = clock_timestamp(), attempt_count = attempt_count + 1 WHERE event_id = $1
    `, [event.event_id]);
    await client.query('COMMIT');
    return true;
  }
  catch (error) {
    if (transactionOpen) {
      try {
        await client.query('ROLLBACK');
      }
      catch {
        discarded = true;
      }
    }
    throw error;
  }
  finally {
    client.off('error', disconnected);
    client.release(discarded);
  }
}

export async function pruneOutbox({ pool, owner, stream = 'domain' }) {
  const { pruneFunction } = outboxFor(owner, stream);
  const { rows: [counts] } = await pool.query(`SELECT * FROM ${pruneFunction}()`);
  return counts;
}

export async function outboxBacklog({ pool, owner, stream = 'domain' }) {
  const { table } = outboxFor(owner, stream);
  const { rows: [backlog] } = await pool.query(`
    SELECT count(*)::integer AS pending,
      EXTRACT(epoch FROM now() - min(occurred_at))::integer AS oldest_seconds
    FROM ${table} WHERE published_at IS NULL AND expired_at IS NULL
  `);
  return backlog;
}
