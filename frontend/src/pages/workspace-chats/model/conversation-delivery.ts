import { conversationsApi } from '../../../shared/api/conversations';
import type { ConversationMessage } from '../../../shared/api/conversations';
import {
  canRetryRead,
  readFailureStatus,
} from '../../../shared/api/read-failure';

type Delivery = {
  abort: AbortController;
  queued: Set<string>;
  pending: boolean;
  retried: boolean;
  wakeRevision: number;
  timer?: ReturnType<typeof setTimeout>;
};

const batchSize = 50;
const batchDelay = 35;
const retryDelay = 900;
const confirmedLimit = 512;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function createConversationDelivery(
  credentials: () => { viewer: string | undefined; token: string | undefined },
  onDenied: (id: string, error: unknown) => boolean,
) {
  const deliveries = new Map<string, Delivery>();
  const confirmed = new Map<string, string>();

  function schedule(id: string, delivery: Delivery, delay = batchDelay) {
    if (!delivery.pending && !delivery.timer && delivery.queued.size) {
      delivery.timer = setTimeout(() => {
        delivery.timer = undefined;
        void flush(id, delivery);
      }, delay);
    }
  }

  async function flush(id: string, delivery: Delivery) {
    const { token } = credentials();
    if (!token || delivery.abort.signal.aborted) {
      return;
    }
    const batch = [...delivery.queued].slice(0, batchSize);
    const wakeRevision = delivery.wakeRevision;
    delivery.pending = true;
    let delay: number | undefined = batchDelay;
    try {
      const signal = AbortSignal.any([delivery.abort.signal, AbortSignal.timeout(10_000)]);
      await conversationsApi.acknowledgeDelivery(id, batch, token, signal);
      signal.throwIfAborted();
      for (const messageId of batch) {
        confirmed.set(messageId, id);
        delivery.queued.delete(messageId);
      }
      while (confirmed.size > confirmedLimit) {
        confirmed.delete(confirmed.keys().next().value!);
      }
    }
    catch (error) {
      delay = undefined;
      if (!delivery.abort.signal.aborted && !onDenied(id, error) && canRetryRead(readFailureStatus(error))) {
        if (!delivery.retried) {
          delay = retryDelay;
        }
        else if (delivery.wakeRevision !== wakeRevision) {
          delay = batchDelay;
        }
      }
    }
    finally {
      if (!delivery.abort.signal.aborted) {
        delivery.pending = false;
        delivery.retried = delay === retryDelay;
        if (!delivery.queued.size) {
          deliveries.delete(id);
        }
        else if (delay !== undefined) {
          schedule(id, delivery, delay);
        }
      }
    }
  }

  function accept(id: string, items: readonly ConversationMessage[]) {
    const { viewer, token } = credentials();
    if (!viewer || !token) {
      return;
    }
    const incoming = items.filter(item => item.sender_id !== viewer && uuid.test(item.id)).map(item => item.id.toLowerCase());
    if (!incoming.length) {
      return;
    }
    const delivery = deliveries.get(id) ?? {
      abort: new AbortController(),
      queued: new Set<string>(),
      pending: false,
      retried: false,
      wakeRevision: 0,
    };
    const queued = delivery.queued.size;
    for (const messageId of incoming) {
      if (confirmed.get(messageId) !== id) {
        delivery.queued.add(messageId);
      }
    }
    if (delivery.queued.size) {
      if (delivery.queued.size > queued) {
        delivery.wakeRevision++;
      }
      deliveries.set(id, delivery);
      schedule(id, delivery);
    }
  }

  function clear(id: string) {
    for (const [messageId, conversationId] of confirmed) {
      if (conversationId === id) {
        confirmed.delete(messageId);
      }
    }
    const delivery = deliveries.get(id);
    if (delivery) {
      deliveries.delete(id);
      clearTimeout(delivery.timer);
      delivery.abort.abort();
    }
  }

  function resume() {
    for (const [id, delivery] of deliveries) {
      delivery.wakeRevision++;
      schedule(id, delivery);
    }
  }

  function reset() {
    confirmed.clear();
    for (const id of deliveries.keys()) {
      clear(id);
    }
  }

  return {
    accept,
    clear,
    resume,
    reset,
  };
}
