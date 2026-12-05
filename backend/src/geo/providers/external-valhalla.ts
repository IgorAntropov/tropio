import { setTimeout as delay } from 'node:timers/promises';
import { Valhalla } from './valhalla.js';

const requestIntervalMs = 1100;

export function externalValhallaUrl(endpoint: string): string {
  const url = new URL(endpoint);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid external Valhalla endpoint');
  }
  return url.href.replace(/\/+$/u, '');
}

export function externalValhalla(endpoint: string, fetcher: typeof fetch = fetch) {
  let nextRequestAt = 0;
  let turn = Promise.resolve();
  return new Valhalla({
    valhallaUrl: externalValhallaUrl(endpoint),
    coverage: [],
    liveGraph: true,
    fetcher: (input, init) => {
      const request = turn.then(async () => {
        init?.signal?.throwIfAborted();
        const wait = nextRequestAt - performance.now();
        if (wait > 0) {
          await delay(Math.ceil(wait), undefined, { signal: init?.signal ?? undefined });
        }
        nextRequestAt = performance.now() + requestIntervalMs;
        const headers = new Headers(init?.headers);
        headers.set('User-Agent', 'Trulala-Routing/1.0 (+https://tru-la-la.ru)');
        headers.set('X-Client-Id', 'tru-la-la-routing');
        return fetcher(input, { ...init, headers });
      });
      turn = request.then(() => undefined, () => undefined);
      return request;
    },
  });
}
