import { BffProblem } from '../http/bff-problem.js';
import { uuid } from '../identity/identity-input.js';

export function organizationUuid(value: unknown): string {
  return uuid(value).toLowerCase();
}

function object(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  const keys = Object.keys(value);
  if (keys.length !== fields.length || keys.some(key => !fields.includes(key))) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return value as Record<string, unknown>;
}

export interface OrganizationInput {
  name: string;
  owner_user_id: string;
}

export function organizationInput(value: unknown): OrganizationInput {
  const input = object(value, ['name', 'owner_user_id']);
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || Array.from(name).length > 120 || /[\p{Control}\uD800-\uDFFF]/u.test(name)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return { name, owner_user_id: organizationUuid(input.owner_user_id) };
}

export function membershipEnabled(value: unknown): boolean {
  const input = object(value, ['enabled']);
  if (typeof input.enabled !== 'boolean') {
    throw new BffProblem('INVALID_REQUEST');
  }
  return input.enabled;
}
