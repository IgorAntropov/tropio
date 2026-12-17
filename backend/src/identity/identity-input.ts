import { BffProblem } from '../http/bff-problem.js';
import { imageType } from '../http/image-format.js';
import type { ImageUpload } from '../http/image-upload.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuid(value: unknown): string {
  if (typeof value !== 'string' || !uuidPattern.test(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value;
}

function fields(value: unknown, allowed: string[], allowEmpty = false): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const keys = Object.keys(value);
  if ((!allowEmpty && keys.length === 0) || keys.some(key => !allowed.includes(key))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value as Record<string, unknown>;
}

function string(value: unknown, minimum: number, maximum: number): string {
  if (typeof value !== 'string' || value.includes('\0') || /[\uD800-\uDFFF]/u.test(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const length = Array.from(value).length;
  if (length < minimum || length > maximum) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value;
}

function email(value: unknown): string {
  const address = string(value, 1, 254).trim().toLowerCase();
  const [local = '', domain = '', ...extra] = address.split('@');
  const labels = domain.split('.');
  if (extra.length > 0 || local.length === 0 || local.length > 64
    || !/^[a-z0-9!#$%&'*+/=?^`{|}~_.-]+$/.test(local)
    || /(^\.|\.$|\.\.)/.test(local)
    || labels.length < 2
    || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return address;
}

export function emailInput(value: unknown): string {
  return email(fields(value, ['email']).email);
}

export function registerInput(value: unknown) {
  const input = fields(value, ['email', 'password', 'accepted_terms', 'terms_version']);
  if (input.accepted_terms !== true) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    email: email(input.email),
    password: string(input.password, 12, 128),
    termsVersion: Object.hasOwn(input, 'terms_version') ? string(input.terms_version, 1, 128) : undefined,
  };
}

export function loginInput(value: unknown) {
  const input = fields(value, ['email', 'password']);
  return { email: email(input.email), password: string(input.password, 1, 128) };
}

export function tokenInput(value: unknown): string {
  return string(fields(value, ['token']).token, 1, 256);
}

export function resetInput(value: unknown) {
  const input = fields(value, ['token', 'password']);
  return { token: string(input.token, 1, 256), password: string(input.password, 12, 128) };
}

export function deletionPreviewInput(value: unknown): void {
  fields(value, [], true);
}

export function accountDeletionInput(value: unknown) {
  const input = fields(value, ['operation_id', 'password']);
  return { operationId: uuid(input.operation_id).toLowerCase(), password: string(input.password, 1, 128) };
}

export function accountDeletionStatusInput(value: unknown) {
  const input = fields(value, ['operation_id', 'status_token']);
  const statusToken = string(input.status_token, 1, 256);
  if (!/^[a-zA-Z0-9_-]{43}$/u.test(statusToken)) {
    throw new BffProblem('NOT_FOUND');
  }
  return { operationId: uuid(input.operation_id).toLowerCase(), statusToken };
}

export type AdminUserStatus = 'active' | 'blocked' | 'unverified';

export function adminUsersInput(value: unknown) {
  try {
    const { q, status, page = '1' } = fields(value, ['q', 'status', 'page'], true);
    const search = q === undefined ? null : string(q, 0, 120).trim() || null;
    if (status !== undefined && status !== 'active' && status !== 'blocked' && status !== 'unverified') {
      return null;
    }
    if (typeof page !== 'string' || !/^[1-9][0-9]{0,9}$/.test(page) || Number(page) > 2_147_483_647) {
      return null;
    }
    return { search, status: status ?? null, page: Number(page) };
  }
  catch (error) {
    if (error instanceof BffProblem && error.code === 'INVALID_REQUEST') {
      return null;
    }
    throw error;
  }
}

export interface ProfilePatch {
  displayName?: string;
  bio?: string | null;
  avatar?: { avatar_id: string } | { remove_custom_id: string } | ImageUpload;
}

export function profileInput(value: unknown): ProfilePatch {
  const input = fields(value, ['display_name', 'bio', 'avatar']);
  const patch: ProfilePatch = {};
  if (Object.hasOwn(input, 'display_name')) {
    patch.displayName = string(string(input.display_name, 1, 80).trim(), 1, 80);
  }
  if (Object.hasOwn(input, 'bio')) {
    patch.bio = input.bio === null ? null : string(input.bio, 0, 1000).trim() || null;
  }
  if (Object.hasOwn(input, 'avatar')) {
    const selection = fields(input.avatar, ['avatar_id', 'content_type', 'data_base64', 'remove_custom_id']);
    if (Object.hasOwn(selection, 'remove_custom_id')) {
      patch.avatar = { remove_custom_id: uuid(fields(selection, ['remove_custom_id']).remove_custom_id).toLowerCase() };
    }
    else if (Object.hasOwn(selection, 'avatar_id')) {
      patch.avatar = { avatar_id: avatarInput(selection) };
    }
    else {
      const type = imageType(selection.content_type);
      if (!type || typeof selection.data_base64 !== 'string') {
        throw new BffProblem('INVALID_REQUEST');
      }
      patch.avatar = { content_type: type, data_base64: selection.data_base64 };
    }
  }
  return patch;
}

export function avatarInput(value: unknown): string {
  return uuid(fields(value, ['avatar_id']).avatar_id);
}
