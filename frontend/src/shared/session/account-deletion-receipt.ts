import type { IdentityDeletionPreview } from '../api/identity';
import { isResourceId } from '../api/resource-id';

type ReceiptPhase = 'submitted' | 'processing' | 'completed';

export type AccountDeletionReceipt = {
  ownerId: string;
  key: string;
  preview: IdentityDeletionPreview;
  phase: ReceiptPhase;
};

const storageKey = 'trulala-account-deletion-receipt';
let memory: AccountDeletionReceipt | undefined;

function isReceipt(value: AccountDeletionReceipt | null): value is AccountDeletionReceipt {
  return value !== null && isResourceId(value?.ownerId) && isResourceId(value.key)
    && isResourceId(value.preview?.operation_id)
    && typeof value.preview.status_token === 'string' && value.preview.status_token.length > 0
    && Number.isFinite(Date.parse(value.preview.expires_at))
    && Number.isSafeInteger(value.preview.published_place_count) && value.preview.published_place_count >= 0
    && (value.phase === 'submitted' || value.phase === 'processing' || value.phase === 'completed');
}

export function readDeletionReceipt(): AccountDeletionReceipt | undefined {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    if (!raw) {
      return memory;
    }
    const value = JSON.parse(raw) as AccountDeletionReceipt | null;
    if (isReceipt(value)) {
      return value;
    }
    window.sessionStorage.removeItem(storageKey);
  }
  catch {
    return memory;
  }
}

export function storeDeletionReceipt(value: AccountDeletionReceipt) {
  memory = value;
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(value));
  }
  catch {
    return;
  }
}

export function discardDeletionReceipt(operationId: string) {
  if (readDeletionReceipt()?.preview.operation_id !== operationId) {
    return;
  }
  memory = undefined;
  try {
    window.sessionStorage.removeItem(storageKey);
  }
  catch {
    return;
  }
}

export function updateDeletionReceiptPhase(operationId: string, phase: ReceiptPhase) {
  const current = readDeletionReceipt();
  if (current?.preview.operation_id === operationId && current.phase !== phase) {
    storeDeletionReceipt({ ...current, phase });
  }
}

export function deletionReceiptRequest({ preview }: AccountDeletionReceipt) {
  return { operation_id: preview.operation_id, status_token: preview.status_token };
}

export function hasDeletionReceiptFor(ownerId: unknown) {
  return isResourceId(ownerId) && readDeletionReceipt()?.ownerId === ownerId;
}
