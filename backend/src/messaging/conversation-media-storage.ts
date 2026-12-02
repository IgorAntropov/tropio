import {
  createHash,
  createHmac,
} from 'node:crypto';
import process from 'node:process';
import { BffProblem } from '../http/bff-problem.js';

type Method = 'GET' | 'PUT' | 'DELETE';
type Data = { bytes: Buffer; contentType: string };

function pathPart(part: string) {
  return encodeURIComponent(part).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
}

function sha256(value: Buffer | string) {
  return createHash('sha256').update(value).digest('hex');
}

function hmac(key: Buffer | string, value: string) {
  return createHmac('sha256', key).update(value).digest();
}

function signedRequest(method: Method, key: string, range?: string, data?: Data) {
  const {
    TROPIO_S3_ACCESS_KEY_ID: accessKey,
    TROPIO_S3_SECRET_ACCESS_KEY: secret,
  } = process.env;
  const bucket = process.env.TROPIO_S3_BUCKET || 'tropio-media';
  const region = process.env.TROPIO_S3_REGION || 'us-east-1';
  const url = new URL(process.env.TROPIO_S3_URL || `http://127.0.0.1:${process.env.TROPIO_S3_PORT || '8333'}`);
  if (!accessKey || !secret || !['http:', 'https:'].includes(url.protocol) || url.username
    || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  const segments = [bucket, ...key.split('/')];
  if (segments.some(segment => !segment || segment === '.' || segment === '..')) {
    throw new BffProblem('NOT_FOUND');
  }
  url.pathname = '/' + segments.map(pathPart).join('/');
  const date = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = date.slice(0, 8);
  const scope = `${day}/${region}/s3/aws4_request`;
  const hash = sha256(data?.bytes ?? '');
  const headers = new Headers({
    'x-amz-content-sha256': hash,
    'x-amz-date': date,
  });
  if (range) {
    headers.set('range', range);
  }
  if (data) {
    headers.set('content-type', data.contentType);
  }
  const canonical = [...headers, ['host', url.host]].sort(([a], [b]) => a! < b! ? -1 : Number(a! > b!));
  const canonicalHeaders = canonical.map(([name, value]) => `${name}:${value}\n`).join('');
  const signedHeaders = canonical.map(([name]) => name).join(';');
  const request = [method, url.pathname, '', canonicalHeaders, signedHeaders, hash].join('\n');
  const signingKey = hmac(hmac(hmac(hmac('AWS4' + secret, day), region), 's3'), 'aws4_request');
  const signature = hmac(signingKey, ['AWS4-HMAC-SHA256', date, scope, sha256(request)].join('\n'));
  headers.set('authorization', `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature.toString('hex')}`);
  return { url, headers };
}

async function storageFetch(method: Method, key: string, range?: string, data?: Data, signal?: AbortSignal) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  timeout.unref();
  try {
    const { url, headers } = signedRequest(method, key, range, data);
    return await fetch(url, {
      method,
      headers,
      body: data?.bytes,
      redirect: 'error',
      signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
    });
  }
  catch (error) {
    throw error instanceof BffProblem ? error : new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  finally {
    clearTimeout(timeout);
  }
}

async function discard(response: Response) {
  try {
    await response.body?.cancel();
  }
  catch {
    return;
  }
}

export async function putConversationMedia(key: string, bytes: Buffer, contentType: string) {
  const response = await storageFetch('PUT', key, undefined, { bytes, contentType });
  await discard(response);
  if (!response.ok) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
}

export async function getConversationMedia(key: string, range?: string, signal?: AbortSignal) {
  const response = await storageFetch('GET', key, range, undefined, signal);
  if (response.status === 200 || response.status === 206 || response.status === 416) {
    return response;
  }
  await discard(response);
  throw new BffProblem(response.status === 404 ? 'NOT_FOUND' : 'DEPENDENCY_UNAVAILABLE');
}

export async function deleteConversationMedia(key: string) {
  const response = await storageFetch('DELETE', key);
  await discard(response);
  if (!response.ok && response.status !== 404) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
}
