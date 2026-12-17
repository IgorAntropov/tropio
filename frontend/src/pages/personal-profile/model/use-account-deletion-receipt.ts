import {
  onScopeDispose,
  ref,
} from 'vue';
import {
  identityApi,
  IdentityResponseError,
} from '../../../shared/api/identity';
import {
  browserSession,
  sessionEvents,
} from '../../../shared/api/session-store';
import {
  deletionReceiptRequest,
  discardDeletionReceipt,
  readDeletionReceipt,
  updateDeletionReceiptPhase,
} from '../../../shared/session/account-deletion-receipt';

type ReceiptView = 'loading' | 'processing' | 'completed' | 'awaiting-confirmation' | 'confirmation-required' | 'missing' | 'error';

function leaveDeletedAccount(ownerId: string) {
  if (browserSession?.profile.value?.id === ownerId) {
    browserSession.replace(null);
    sessionEvents.dispatchEvent(new Event('changed'));
  }
}

export function useAccountDeletionReceipt() {
  const state = ref<ReceiptView>('loading');
  const count = ref(0);
  let request: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let awaitingChecks = 0;

  async function readStatus() {
    clearTimeout(timer);
    request?.abort();
    const receipt = readDeletionReceipt();
    if (!receipt) {
      state.value = 'missing';
      return;
    }

    count.value = receipt.preview.published_place_count;
    if (state.value !== 'processing' && state.value !== 'awaiting-confirmation') {
      state.value = 'loading';
    }
    if (receipt.phase === 'completed') {
      leaveDeletedAccount(receipt.ownerId);
    }
    const { preview: { operation_id: operationId } } = receipt;
    const controller = new AbortController();
    request = controller;
    try {
      const result = await identityApi.deletionStatus(deletionReceiptRequest(receipt), AbortSignal.any([
        controller.signal, AbortSignal.timeout(10_000),
      ]));
      if (controller.signal.aborted) {
        return;
      }
      if (result.operation_id !== operationId) {
        state.value = 'error';
        return;
      }
      switch (result.state) {
        case 'processing':
          updateDeletionReceiptPhase(operationId, 'processing');
          state.value = 'processing';
          timer = setTimeout(() => void readStatus(), 2_000);
          break;
        case 'completed':
          updateDeletionReceiptPhase(operationId, 'completed');
          leaveDeletedAccount(receipt.ownerId);
          state.value = 'completed';
          break;
        case 'confirmation_required':
          discardDeletionReceipt(operationId);
          state.value = 'confirmation-required';
          break;
        case 'awaiting_confirmation':
          state.value = 'awaiting-confirmation';
          if (awaitingChecks < 3) {
            awaitingChecks++;
            timer = setTimeout(() => void readStatus(), 2_000);
          }
          break;
      }
    }
    catch (error) {
      if (!controller.signal.aborted) {
        const missing = error instanceof IdentityResponseError && error.status === 404;
        if (missing) {
          discardDeletionReceipt(operationId);
        }
        state.value = missing ? 'missing' : 'error';
      }
    }
  }

  function refresh() {
    awaitingChecks = 0;
    return readStatus();
  }

  onScopeDispose(() => {
    clearTimeout(timer);
    request?.abort();
  });

  return { state, count, refresh };
}
