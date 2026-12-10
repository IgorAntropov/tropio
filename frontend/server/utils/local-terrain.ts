import { readFile } from 'node:fs/promises';
import type {
  IncomingMessage,
  ServerResponse,
} from 'node:http';
import { isLoopbackHost } from '../../shared/utils/loopback-host.ts';
import {
  isTerrainPilotTile,
  terrainPilotPath,
} from '../../shared/utils/terrain-pilot-files.ts';

const tiles = new URL('../../../.local/geo-data/terrain/tomsk/', import.meta.url);
const loopbackAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export async function serveLocalTerrain(request: IncomingMessage & { originalUrl?: string }, response: ServerResponse) {
  const path = (request.originalUrl ?? request.url)?.split('?', 1)[0] ?? '';
  const file = path.split(terrainPilotPath)[1] ?? '';
  const isNotice = file === 'NOTICE.txt';
  const { remoteAddress } = request.socket;
  response.setHeader('x-content-type-options', 'nosniff');
  if ((!isNotice && !isTerrainPilotTile(file)) || !remoteAddress || !loopbackAddresses.has(remoteAddress)
    || !isLoopbackHost(request.headers.host) || (request.method !== 'GET' && request.method !== 'HEAD')) {
    response.statusCode = 404;
    response.end();
    return;
  }

  try {
    const data = await readFile(new URL(file, tiles));
    response.setHeader('cache-control', 'no-store');
    response.setHeader('content-type', isNotice ? 'text/plain; charset=utf-8' : 'image/png');
    response.end(request.method === 'HEAD' ? undefined : data);
  }
  catch {
    response.statusCode = 503;
    response.end();
  }
}
