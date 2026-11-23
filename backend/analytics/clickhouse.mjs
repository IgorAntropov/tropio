import { URL } from 'node:url';

export function createClickHouseWriter({ url, user, password, database }) {
  const endpoint = new URL(url);
  endpoint.searchParams.set('database', database);
  endpoint.searchParams.set('query', 'INSERT INTO events_raw (event_id, event_type, event_version, occurred_at, received_at, source) FORMAT JSONEachRow');
  endpoint.searchParams.set('async_insert', '0');
  endpoint.searchParams.set('wait_end_of_query', '1');
  endpoint.searchParams.set('date_time_input_format', 'best_effort');

  return async (rows) => {
    const response = await globalThis.fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-ndjson',
        'X-ClickHouse-User': user,
        'X-ClickHouse-Key': password,
      },
      body: rows.map(row => JSON.stringify(row)).join('\n') + '\n',
      signal: globalThis.AbortSignal.timeout(10000),
      redirect: 'error',
    });
    const body = await response.text();
    if (!response.ok || body.trim()) {
      throw new Error(`ClickHouse INSERT failed (HTTP ${response.status})`);
    }
  };
}
