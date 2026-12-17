import {
  identityApi,
  identityRequest,
} from './identity';
import type { components } from './openapi';
import {
  browserSession,
  sessionEvents,
} from './session-store';

type Schemas = components['schemas'];
export type PoiPublication = Schemas['PoiPublication'];
export type PoiPublicationPage = Schemas['PoiPublicationPage'];
export type PoiPublicationDuplicateCheck = Schemas['PoiPublicationDuplicateCheck'];
export type PoiAuthorShowcasePage = Schemas['PoiAuthorShowcasePage'];
export type SavePoiPublication = Schemas['SavePoiPublication'];
export type SubmitPoiPublication = Schemas['SubmitPoiPublication'];
export type DecidePoiPublication = Schemas['DecidePoiPublication'];

function publication(id: string) {
  return `/pois/${encodeURIComponent(id)}/publication`;
}

function query(path: string, values: Record<string, string | undefined>) {
  const search = new URLSearchParams(Object.entries(values).filter((entry): entry is [string, string] => entry[1] !== undefined));
  return search.size ? `${path}?${search}` : path;
}

async function write<T>(path: string, method: 'PUT' | 'POST' | 'DELETE', body: object | undefined, key?: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(20_000);
  const request = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const session = await identityApi.me(request);
  return identityRequest<T>(path, {
    method,
    body,
    csrf: session.csrf_token,
    key,
    signal: request,
  });
}

async function writeEligibility(path: string, body: object, key: string, signal?: AbortSignal) {
  const revision = browserSession?.revision();
  const result = await write<PoiPublication>(path, 'POST', body, key, signal);
  if (browserSession && browserSession.revision() === revision) {
    sessionEvents.dispatchEvent(new Event('overview-changed'));
  }
  return result;
}

async function encodePhoto(file: File): Promise<Schemas['PoiPublicationPhotoUpload']> {
  const contentType = file.type;
  if ((contentType !== 'image/png' && contentType !== 'image/jpeg' && contentType !== 'image/webp')
    || !file.size || file.size > 2 * 1024 * 1024) {
    throw new TypeError('Invalid photo');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 24_576) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + 24_576))));
  }
  return { content_type: contentType, data_base64: chunks.join('') };
}

export const poiPublicationsApi = {
  list: (scope: 'mine' | 'moderation', cursor?: string, signal?: AbortSignal) =>
    identityRequest<PoiPublicationPage>(query('/poi-publications', { scope, cursor }), { signal }),
  listByAuthor: (authorId: string, cursor?: string, signal?: AbortSignal, limit?: number) =>
    identityRequest<PoiAuthorShowcasePage>(query(`/poi-publications/author/${encodeURIComponent(authorId)}`, {
      cursor,
      limit: limit?.toString(),
    }), { signal }),
  get: (id: string, scope?: 'moderation', signal?: AbortSignal) =>
    identityRequest<PoiPublication>(query(publication(id), { scope }), { signal }),
  save: (id: string, body: SavePoiPublication, key: string, signal?: AbortSignal) =>
    write<PoiPublication>(publication(id), 'PUT', body, key, signal),
  checkDuplicates: (id: string, signal?: AbortSignal) =>
    write<PoiPublicationDuplicateCheck>(`${publication(id)}/duplicate-check`, 'POST', undefined, undefined, signal),
  submit: (id: string, body: SubmitPoiPublication, key: string, signal?: AbortSignal) =>
    writeEligibility(`${publication(id)}/submit`, body, key, signal),
  decide: (id: string, body: DecidePoiPublication, key: string, signal?: AbortSignal) =>
    writeEligibility(`${publication(id)}/decide`, body, key, signal),
  withdraw: (id: string, revision: string, key: string, signal?: AbortSignal) =>
    writeEligibility(`${publication(id)}/withdraw`, { workflow_revision_id: revision }, key, signal),
  cancel: (id: string, revision: string, key: string, signal?: AbortSignal) =>
    write<PoiPublication>(`${publication(id)}/cancel`, 'POST', { workflow_revision_id: revision }, key, signal),
  uploadPhoto: async (id: string, file: File, key: string, signal?: AbortSignal) =>
    write<Schemas['PoiMedia']>(`${publication(id)}/draft-media`, 'POST', await encodePhoto(file), key, signal),
  removePhoto: (id: string, mediaId: string, revision: string | null, key: string, signal?: AbortSignal) =>
    write<PoiPublication>(`${publication(id)}/draft-media/${encodeURIComponent(mediaId)}`, 'DELETE', { workflow_revision_id: revision }, key, signal),
};
