import { Buffer } from 'node:buffer';
import { warn } from 'node:console';
import { createHash } from 'node:crypto';
import { decodeDomainRecord } from './decode.mjs';

async function transaction(pool, operation) {
  const client = await pool.connect();
  let discard = false;
  function disconnected() {
    discard = true;
  }
  client.on('error', disconnected);
  try {
    await client.query('BEGIN');
    await client.query(`
      SET LOCAL ROLE tropio_analytics_runtime;
      SET LOCAL search_path TO pg_catalog;
      SET LOCAL TIME ZONE 'UTC';
    `);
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

async function quarantine(client, record, fingerprint, reason) {
  await client.query(`
    INSERT INTO analytics.quarantine (consumer_group, topic, partition, message_offset, reason, fingerprint)
    VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (consumer_group, topic, partition, message_offset) DO NOTHING
  `, [record.groupId, record.topic, record.partition, record.offset, reason, fingerprint]);
}

export async function receiveAnalyticsRecord(pool, record, decode = decodeDomainRecord, metrics) {
  const { reason, event } = decode(record);
  const fingerprint = createHash('sha256').update(record.value ?? Buffer.alloc(0)).digest();
  let outcomeReason = reason;
  let receivedAt;
  const status = await transaction(pool, async (client) => {
    if (reason !== 'unsupported_version') {
      await client.query(`
        DELETE FROM analytics.quarantine
        WHERE consumer_group = $1 AND topic = $2 AND partition = $3 AND message_offset = $4
          AND reason = 'unsupported_version'
      `, [record.groupId, record.topic, record.partition, record.offset]);
    }
    if (reason) {
      await quarantine(client, record, fingerprint, reason);
      return reason === 'unsupported_version' ? reason : 'quarantined';
    }
    const accepted = await client.query(`
      INSERT INTO analytics.inbox (event_id, event_type, event_version, occurred_at, source, fingerprint)
      SELECT $1, $2, $3, $4::timestamptz, $5, $6
      WHERE $4::timestamptz >= CURRENT_DATE - 29 AND $4::timestamptz < CURRENT_DATE + 1
      ON CONFLICT (event_id) DO NOTHING
      RETURNING received_at
    `, [event.event_id, event.event_type, event.event_version, event.occurred_at, event.source, fingerprint]);
    if (accepted.rowCount) {
      receivedAt = accepted.rows[0].received_at;
      return 'accepted';
    }
    const { rows: [delivery] } = await client.query(`
      SELECT (SELECT fingerprint FROM analytics.inbox WHERE event_id = $1) AS fingerprint,
             $2::timestamptz >= CURRENT_DATE + 1 AS future
    `, [event.event_id, event.occurred_at]);
    if (delivery.fingerprint?.equals(fingerprint)) {
      return 'duplicate';
    }
    if (delivery.fingerprint) {
      outcomeReason = 'conflicting_event_id';
      await quarantine(client, record, fingerprint, outcomeReason);
      return 'quarantined';
    }
    outcomeReason = delivery.future ? 'future_date' : 'expired';
    await quarantine(client, record, fingerprint, outcomeReason);
    return outcomeReason === 'expired' ? 'expired' : 'quarantined';
  });
  metrics?.received(status, outcomeReason, event, receivedAt);
  return status;
}

export async function exportAnalyticsBatch(pool, insertRows, metrics) {
  return transaction(pool, async (client) => {
    const { rows } = await client.query(`
      SELECT event_id, event_type, event_version, occurred_at, received_at, source,
             occurred_at < CURRENT_DATE - 29 OR received_at <= now() - INTERVAL '37 days' AS expired
      FROM analytics.inbox
      WHERE status = 'pending' AND (occurred_at < CURRENT_DATE + 1 OR received_at <= now() - INTERVAL '37 days')
      ORDER BY received_at, event_id
      LIMIT 100 FOR UPDATE SKIP LOCKED
    `);
    const expired = rows.filter(row => row.expired).map(row => row.event_id);
    if (expired.length) {
      await client.query('UPDATE analytics.inbox SET status = \'expired\' WHERE event_id = ANY($1::uuid[])', [expired]);
    }
    const pending = rows.filter(row => !row.expired).map(row => ({
      event_id: row.event_id,
      event_type: row.event_type,
      event_version: row.event_version,
      occurred_at: row.occurred_at.toISOString(),
      received_at: row.received_at.toISOString(),
      source: row.source,
    }));
    if (pending.length) {
      try {
        await insertRows(pending);
      }
      catch (error) {
        metrics?.insertFailed();
        throw error;
      }
      metrics?.inserted(pending);
      const ids = pending.map(row => row.event_id);
      await client.query('UPDATE analytics.inbox SET status = \'exported\' WHERE event_id = ANY($1::uuid[])', [ids]);
    }
    return pending.length;
  });
}

export async function readInboxBacklog(pool) {
  return transaction(pool, async (client) => {
    const { rows: [backlog] } = await client.query(`
      SELECT count(*)::double precision AS pending,
             extract(epoch FROM now() - min(received_at))::double precision * 1000 AS oldest_pending_ms
      FROM analytics.inbox WHERE status = 'pending'
    `);
    return backlog;
  });
}

export async function cleanAnalyticsHistory(pool) {
  const expired = await transaction(pool, async (client) => {
    const terminal = await client.query(`
      UPDATE analytics.inbox SET status = 'expired'
      WHERE event_id IN (
        SELECT event_id FROM analytics.inbox
        WHERE status = 'pending' AND (occurred_at < CURRENT_DATE - 29 OR received_at <= now() - INTERVAL '37 days')
        FOR UPDATE SKIP LOCKED
      )
    `);
    await client.query('DELETE FROM analytics.inbox WHERE status <> \'pending\' AND received_at <= now() - INTERVAL \'37 days\'');
    await client.query('DELETE FROM analytics.quarantine WHERE received_at <= now() - INTERVAL \'37 days\'');
    return terminal.rowCount;
  });
  if (expired) {
    warn('Undelivered analytics events expired', { count: expired });
  }
}
