import {
  type IncomingMessage,
  request as requestHttp,
} from 'node:http';
import { request as requestHttps } from 'node:https';
import type { Duplex } from 'node:stream';

export const conversationSocketPath = '/api/v1/conversations/socket';

export async function proxyConversationUpgrade(
  bffBaseUrl: string,
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
) {
  const reject = (status: number, message: string) => {
    socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };
  socket.on('error', () => socket.destroy());

  try {
    const target = new URL(conversationSocketPath, bffBaseUrl);
    const send = target.protocol === 'https:' ? requestHttps : requestHttp;
    const upstream = send(target, { method: request.method, headers: request.headers });
    upstream.once('error', () => reject(502, 'Bad Gateway'));
    socket.once('close', () => upstream.destroy());

    upstream.once('response', (response) => {
      response.resume();
      reject(response.statusCode ?? 502, response.statusMessage ?? 'Bad Gateway');
    });
    upstream.once('upgrade', (response, upstreamSocket, upstreamHead) => {
      upstreamSocket.on('error', () => upstreamSocket.destroy());
      upstreamSocket.once('close', () => socket.destroy());
      socket.once('close', () => upstreamSocket.destroy());

      const headers = Object.entries(response.headers)
        .flatMap(([name, value]) => Array.isArray(value)
          ? value.map(item => `${name}: ${item}\r\n`)
          : [`${name}: ${value}\r\n`]);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\n${headers.join('')}\r\n`);
      socket.write(upstreamHead);
      upstreamSocket.write(head);
      socket.pipe(upstreamSocket).pipe(socket);
    });
    upstream.end();
  }
  catch {
    reject(502, 'Bad Gateway');
  }
}
