function outboxSchema(owner) {
  if (owner !== 'travel' && owner !== 'geo') {
    throw new Error('Unknown outbox owner');
  }
  return owner;
}

export async function relayNext({ pool, owner, producer, afterAck }) {
  const table = outboxSchema(owner) + '.outbox_events';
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
    await client.query(`SET LOCAL ROLE tropio_${owner}_runtime`);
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
        topic: `tropio.${owner}.domain`,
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

export async function pruneOutbox({ pool, owner }) {
  const { rows: [counts] } = await pool.query(`SELECT * FROM ${outboxSchema(owner)}.prune_outbox()`);
  return counts;
}
