import { shallowRef } from 'vue';
import {
  canRetryRead,
  readFailureStatus,
} from '@fsd/shared/api';
import {
  PoiSaveCollectionsChanged,
  poiSavesApi,
} from '@fsd/shared/api/poi-saves';

export type PoiSaveRemovalWarning = {
  placeName: string;
  count: number;
  pending: boolean;
  issue?: boolean;
  changed?: boolean;
};

export function usePoiSaveRemoval() {
  const warning = shallowRef<PoiSaveRemovalWarning>();
  let respond: ((confirmed: boolean) => void) | undefined;
  let running = false;

  function getDecision(signal: AbortSignal) {
    signal.throwIfAborted();
    return new Promise<boolean>((resolve) => {
      function abort() {
        finish(false);
      }

      function finish(confirmed: boolean) {
        signal.removeEventListener('abort', abort);
        respond = undefined;
        resolve(confirmed);
      }

      respond = finish;
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  async function remove(id: string, owner: string, signal: AbortSignal, placeName: string) {
    if (running) {
      return false;
    }
    running = true;
    let confirmation: string | undefined;
    try {
      while (!signal.aborted) {
        try {
          const attempt = AbortSignal.any([signal, AbortSignal.timeout(12_000)]);
          const result = await poiSavesApi.set(id, false, owner, attempt, confirmation);
          signal.throwIfAborted();
          return !result.saved;
        }
        catch (error) {
          signal.throwIfAborted();
          if (error instanceof PoiSaveCollectionsChanged) {
            const changed = confirmation !== undefined;
            confirmation = error.token;
            warning.value = {
              placeName,
              count: error.count,
              pending: false,
              changed,
            };
          }
          else if (warning.value && canRetryRead(readFailureStatus(error))
            && (!(error instanceof DOMException) || error.name !== 'AbortError')) {
            warning.value = { ...warning.value, pending: false, issue: true };
          }
          else {
            throw error;
          }
        }
        if (!await getDecision(signal)) {
          return false;
        }
        warning.value = { ...warning.value!, pending: true, issue: false };
      }
      return false;
    }
    finally {
      warning.value = undefined;
      running = false;
    }
  }

  return {
    warning,
    confirm: () => respond?.(true),
    cancel: () => respond?.(false),
    remove,
  };
}
