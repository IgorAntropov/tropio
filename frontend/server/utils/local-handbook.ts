import {
  access,
  readFile,
} from 'node:fs/promises';
import type {
  IncomingMessage,
  ServerResponse,
} from 'node:http';
import { isLoopbackHost } from '../../shared/utils/loopback-host.ts';

export const localHandbookPrefix = '/_local/handbook/';

const handbook = new URL('../../../docs/', import.meta.url);
const loopbackAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const handbookFiles = new Map([
  ['index.html', 'text/html; charset=utf-8'],
  ['handbook.css', 'text/css; charset=utf-8'],
  ['reader.js', 'text/javascript; charset=utf-8'],
  ['generated/documents.js', 'text/javascript; charset=utf-8'],
  ['generated/mermaid.min.js', 'text/javascript; charset=utf-8'],
  ['generated/favicon.ico', 'image/vnd.microsoft.icon'],
  ['generated/trulala-icon.svg', 'image/svg+xml'],
  ['generated/trulala-logo.svg', 'image/svg+xml'],
]);

export async function serveLocalHandbook(
  request: IncomingMessage & { originalUrl?: string },
  response: ServerResponse,
) {
  const path = (request.originalUrl ?? request.url)?.split('?', 1)[0] ?? '';
  const file = path.split(localHandbookPrefix)[1] ?? '';
  const type = handbookFiles.get(file);
  const { remoteAddress } = request.socket;
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-robots-tag', 'noindex, nofollow');
  response.setHeader('x-content-type-options', 'nosniff');

  if (!type || !remoteAddress || !loopbackAddresses.has(remoteAddress)
    || !isLoopbackHost(request.headers.host) || (request.method !== 'GET' && request.method !== 'HEAD')) {
    response.statusCode = 404;
    response.end();
    return;
  }

  try {
    if (file === 'index.html') {
      await access(new URL('generated/documents.js', handbook));
    }
    const content = await readFile(new URL(file, handbook));
    response.setHeader('content-type', type);
    response.end(request.method === 'HEAD' ? undefined : content);
  }
  catch {
    response.statusCode = 503;
    response.setHeader('content-type', 'text/plain; charset=utf-8');
    response.end('Собери справочник из корня репозитория: npm --prefix docs ci && npm --prefix docs run build');
  }
}
