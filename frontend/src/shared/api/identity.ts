import type {
  components,
  operations,
} from './openapi';
import { forgetMeetingPushOnSessionChange } from '../session/meeting-push-device';
import {
  browserSession,
  reportSessionFailure,
  sessionEvents,
} from './session-store';

type Schemas = components['schemas'];
type RegistrationDocuments = operations['readIdentityRegistrationDocuments']['responses'][200]['content']['application/json'];
type AccountDeletionConfirmation = operations['confirmIdentityAccountDeletion']['responses'][200 | 202]['content']['application/json'];

export type AdminUserList = Schemas['AdminUserList'];
export type AdminUserStatus = Schemas['AdminUserStatus'];
export type IdentityProfile = Schemas['IdentityProfile'];
export type IdentityDeletionPreview = Schemas['IdentityAccountDeletionPreview'];
export type IdentityDeletionStatus = Schemas['IdentityDeletionStatus'];
export type AccountOverview = Schemas['AccountOverview'];
export type PublicProfileOverview = Schemas['PublicProfileOverview'];
export type VisitingProfile = Schemas['VisitingProfile'];
export type PublicIdentityProfile = Schemas['PublicIdentityProfile'];
export type SystemAvatar = Schemas['SystemAvatar'];

export class IdentityResponseError extends Error {
  constructor(readonly status: number, readonly code: string, readonly retryAfter?: number) {
    super(`${status} ${code}`);
  }
}

const messages: Record<string, string> = {
  '400:INVALID_REQUEST': 'identity.errors.invalidRequest',
  '401:INVALID_CREDENTIALS': 'identity.errors.invalidCredentials',
  '401:SESSION_REQUIRED': 'identity.errors.sessionRequired',
  '403:CSRF_REJECTED': 'identity.errors.csrfRejected',
  '404:NOT_FOUND': 'identity.errors.notFound',
  '422:INVALID_AUTH_TOKEN': 'identity.errors.invalidToken',
  '422:AVATAR_UNAVAILABLE': 'identity.errors.avatarUnavailable',
  '429:RATE_LIMITED': 'identity.errors.rateLimited',
  '503:DEPENDENCY_UNAVAILABLE': 'identity.errors.unavailable',
};

export function identityErrorMessage(error: unknown) {
  if (error instanceof IdentityResponseError) {
    return messages[`${error.status}:${error.code}`] ?? 'identity.errors.unexpected';
  }
  return error instanceof TypeError ? 'identity.errors.unavailable' : 'identity.errors.unexpected';
}

async function call<T>(path: string, options: {
  method?: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: object;
  csrf?: string;
  key?: string;
  signal?: AbortSignal;
  credentials?: 'same-origin' | 'omit';
  acceptedJson?: boolean;
  ignoreSessionFailure?: boolean;
  mapProblem?: (status: number, code: string, problem: unknown) => IdentityResponseError | undefined;
} = {}): Promise<T> {
  const headers = new Headers({ accept: 'application/json, application/problem+json' });
  const contents = options.body;
  const isBinary = contents instanceof Blob;
  if (contents) {
    headers.set('content-type', isBinary ? contents.type : 'application/json');
  }
  if (options.csrf) {
    headers.set('x-csrf-token', options.csrf);
  }
  if (options.key) {
    headers.set('idempotency-key', options.key);
  }

  const revision = browserSession?.revision();
  const response = await fetch(`/api/v1${path}`, {
    method: options.method ?? 'GET',
    body: isBinary ? contents : contents === undefined ? undefined : JSON.stringify(contents),
    headers,
    signal: options.signal,
    cache: 'no-store',
    credentials: options.credentials ?? 'same-origin',
  });
  if (!response.ok) {
    const problem: unknown = await response.json().catch(() => null);
    const code = typeof problem === 'object' && problem !== null
      && 'code' in problem && typeof problem.code === 'string'
      ? problem.code
      : '';
    options.signal?.throwIfAborted();
    if (!options.ignoreSessionFailure) {
      reportSessionFailure(response.status, code, revision);
    }
    const retryAfter = Number(response.headers.get('retry-after'));
    throw options.mapProblem?.(response.status, code, problem)
      ?? new IdentityResponseError(response.status, code, Number.isSafeInteger(retryAfter) && retryAfter > 0 ? retryAfter : undefined);
  }
  return response.status === 204 || (response.status === 202 && !options.acceptedJson)
    ? undefined as T
    : await response.json() as T;
}

function readMe(signal: AbortSignal) {
  return call<IdentityProfile>('/me', { signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) });
}

async function saveProfile(path: '/me' | '/me/avatar', body: Schemas['UpdateIdentityProfileRequest'] | Schemas['SelectIdentityAvatarRequest'], csrf: string, signal: AbortSignal) {
  const revision = browserSession?.revision();
  const result = await call<IdentityProfile>(path, {
    method: 'PATCH',
    body,
    csrf,
    signal,
  });
  if (browserSession && browserSession.revision() === revision) {
    browserSession.replace(result);
    sessionEvents.dispatchEvent(new Event('profile-updated'));
  }
  return result;
}

function isRegistrationDocumentUrl(value: unknown) {
  if (typeof value !== 'string' || !URL.canParse(value)) {
    return false;
  }
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password;
}

export const identityApi = {
  async registrationDocuments(signal: AbortSignal) {
    const documents = await call<RegistrationDocuments>('/auth/registration-documents', {
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    });
    if (!documents || typeof documents.terms_version !== 'string' || !documents.terms_version.trim()
      || !isRegistrationDocumentUrl(documents.terms_url) || !isRegistrationDocumentUrl(documents.privacy_url)) {
      throw new Error('Invalid registration documents');
    }
    return documents;
  },
  async login(body: Schemas['LoginIdentityRequest'], signal: AbortSignal) {
    const result = await call<IdentityProfile>('/auth/login', { method: 'POST', body, signal });
    await forgetMeetingPushOnSessionChange();
    browserSession?.replace(result);
    if (browserSession) {
      sessionEvents.dispatchEvent(new Event('changed'));
    }
    return result;
  },
  register: (body: Schemas['RegisterIdentityRequest'], signal: AbortSignal) =>
    call<undefined>('/auth/register', { method: 'POST', body, signal }),
  resendVerification: (body: Schemas['IdentityEmailRequest'], signal: AbortSignal) =>
    call<undefined>('/auth/resend-verification', { method: 'POST', body, signal }),
  async verifyEmail(body: Schemas['IdentityTokenRequest'], signal: AbortSignal) {
    await call<undefined>('/auth/verify-email', { method: 'POST', body, signal });
    await forgetMeetingPushOnSessionChange();
    if (browserSession) {
      browserSession.replace(undefined);
      sessionEvents.dispatchEvent(new Event('changed'));
    }
  },
  requestPasswordReset: (body: Schemas['IdentityEmailRequest'], signal: AbortSignal) =>
    call<undefined>('/auth/request-password-reset', { method: 'POST', body, signal }),
  async resetPassword(body: Schemas['ResetIdentityPasswordRequest'], signal: AbortSignal) {
    await call<undefined>('/auth/reset-password', { method: 'POST', body, signal });
    await forgetMeetingPushOnSessionChange();
    if (browserSession) {
      browserSession.replace(undefined);
      sessionEvents.dispatchEvent(new Event('changed'));
    }
  },
  me: (signal: AbortSignal) => browserSession
    ? browserSession.read(readMe, signal, () => new IdentityResponseError(401, 'SESSION_REQUIRED'))
    : readMe(signal),
  deletionPreview: (csrf: string, signal: AbortSignal) =>
    call<IdentityDeletionPreview>('/me/deletion-preview', {
      method: 'POST',
      body: {},
      csrf,
      signal,
    }),
  confirmDeletion: (body: Schemas['ConfirmIdentityDeletionRequest'], csrf: string, key: string, signal: AbortSignal) =>
    call<AccountDeletionConfirmation>('/me/deletion', {
      method: 'POST',
      body,
      csrf,
      key,
      signal,
      acceptedJson: true,
      ignoreSessionFailure: true,
    }),
  deletionStatus: (body: Schemas['IdentityDeletionStatusRequest'], signal: AbortSignal) =>
    call<IdentityDeletionStatus>('/account-deletion/status', {
      method: 'POST',
      body,
      signal,
      credentials: 'omit',
      ignoreSessionFailure: true,
    }),
  checkAdminAccess: (signal: AbortSignal) => call<undefined>('/admin/access', { signal }),
  listAdminUsers({ q, status, page }: { q: string; status?: AdminUserStatus; page: number }, signal: AbortSignal) {
    const params = new URLSearchParams({ page: String(page) });
    if (q) {
      params.set('q', q);
    }
    if (status) {
      params.set('status', status);
    }
    return call<AdminUserList>(`/admin/users?${params}`, { signal });
  },
  overview: (signal: AbortSignal) => call<AccountOverview>('/me/overview', { signal }),
  visitingProfile: (id: string, signal: AbortSignal) => call<VisitingProfile>('/me/visiting/' + encodeURIComponent(id), { signal }),
  updateProfile: (body: Schemas['UpdateIdentityProfileRequest'], csrf: string, signal: AbortSignal) =>
    saveProfile('/me', body, csrf, signal),
  avatarAssets: (signal: AbortSignal) => call<Schemas['SystemAvatarList']>('/avatar-assets', { signal }),
  selectAvatar: (body: Schemas['SelectIdentityAvatarRequest'], csrf: string, signal: AbortSignal) =>
    saveProfile('/me/avatar', body, csrf, signal),
  async logout(csrf: string, signal: AbortSignal) {
    await call<undefined>('/auth/logout', { method: 'POST', csrf, signal });
    await forgetMeetingPushOnSessionChange();
    browserSession?.replace(null);
    if (browserSession) {
      sessionEvents.dispatchEvent(new Event('changed'));
    }
  },
};

export { call as identityRequest };
