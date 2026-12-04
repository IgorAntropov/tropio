import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { useAccountSessionRecovery } from '@fsd/entities/traveler';
import {
  browserSession,
  identityApi,
  IdentityResponseError,
} from '@fsd/shared/api';
import type { WorkspaceMember } from '@fsd/shared/session';
import { workspaceMemberKey } from '@fsd/shared/session';
import type {
  CheckoutStatus,
  PaidOffer,
} from './purchase-api';
import { tripPurchaseApi } from './purchase-api';

type Action = 'reserve' | 'pay' | 'cancel';

const requestTimeout = 10_000;
const reservationRefresh = 10_000;
const confirmationRefresh = 1_000;

const conflictMessages: Record<string, string> = {
  OFFER_UNAVAILABLE: 'tripPurchase.offerUnavailable',
  OFFER_VERSION_CHANGED: 'tripPurchase.offerChanged',
  ORDER_ALREADY_PENDING: 'tripPurchase.orderExists',
  ORDER_NOT_PAYABLE: 'tripPurchase.notPayable',
  PAYMENT_ATTEMPT_PENDING: 'tripPurchase.paymentPending',
  SEAT_ALREADY_COMMITTED: 'tripPurchase.orderExists',
  SOLD_OUT: 'tripPurchase.soldOut',
};

export function useTripPurchase(options: {
  tripId: () => string;
  offer: () => PaidOffer | undefined;
  received: (checkout: CheckoutStatus | null) => void;
  changed: () => void;
}) {
  const recover = useAccountSessionRecovery();
  const router = useRouter();
  const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
  const viewer = computed(() => member.value?.id);
  const active = shallowRef<CheckoutStatus | null>();
  const reading = ref(false);
  const readIssue = ref(false);
  const actionIssue = ref('');
  const busy = ref<Action>();
  const now = ref(0);
  const order = computed(() => active.value?.order);
  const expiresAt = computed(() => order.value ? Date.parse(order.value.expires_at) : 0);
  const remaining = computed(() => Math.max(0, Math.ceil((expiresAt.value - now.value) / 1000)));
  const canReserve = computed(() => options.offer()?.sales_state === 'open' && (!viewer.value || active.value !== undefined)
    && (!order.value || order.value.status === 'expired' || order.value.status === 'cancelled'));
  const confirming = computed(() => order.value?.status === 'paid' && active.value?.participation !== 'confirmed'
    && active.value?.participation !== 'needs_reconciliation');
  let readRequest: AbortController | undefined;
  let writeRequest: AbortController | undefined;
  let retry: { scope: string; key: string } | undefined;
  let lastRead = 0;
  let timer: ReturnType<typeof setInterval> | undefined;

  function accept(result: CheckoutStatus | null, expectedViewer: string) {
    if (result && (result.viewer_id !== expectedViewer || result.order.trip_id !== options.tripId())) {
      recover();
      return;
    }
    const previous = active.value;
    if (result && previous?.order.id !== result.order.id && retry?.scope === `reserve:${result.order.offer_revision_id}`) {
      retry = undefined;
    }
    active.value = result;
    options.received(result);
    if (previous?.order.id !== result?.order.id || previous?.order.status !== result?.order.status
      || previous?.participation !== result?.participation) {
      actionIssue.value = '';
    }
  }

  async function read() {
    const id = viewer.value;
    if (!id || readRequest || writeRequest || document.hidden) {
      return;
    }
    const trip = options.tripId();
    const revision = browserSession?.revision();
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(requestTimeout)]);
    readRequest = controller;
    reading.value = true;
    readIssue.value = false;
    lastRead = Date.now();
    try {
      const result = await tripPurchaseApi.current(trip, signal);
      signal.throwIfAborted();
      if (viewer.value === id && browserSession?.revision() === revision && trip === options.tripId()) {
        accept(result, id);
      }
    }
    catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof IdentityResponseError && error.status === 401) {
          recover();
        }
        else if (error instanceof IdentityResponseError && error.status === 404 && !options.offer()) {
          accept(null, id);
        }
        else {
          readIssue.value = true;
        }
      }
    }
    finally {
      if (readRequest === controller) {
        readRequest = undefined;
        reading.value = false;
      }
    }
  }

  function tick() {
    const previous = now.value;
    now.value = Date.now();
    if (confirming.value || (order.value?.status === 'awaiting_payment'
      && (now.value - lastRead >= reservationRefresh || (previous < expiresAt.value && now.value >= expiresAt.value)))) {
      void read();
    }
  }

  async function perform(action: Action) {
    const trip = options.tripId();
    const id = viewer.value;
    const offer = options.offer();
    const current = active.value;
    if (action === 'reserve' && !canReserve.value) {
      return;
    }
    if (!id) {
      if (action === 'reserve') {
        await router.push({ path: '/register', query: { returnTo: '/catalog/' + trip + '#participation' } });
      }
      return;
    }
    if (writeRequest || (action === 'pay' && !current?.can_pay) || (action === 'cancel' && !current?.can_cancel)) {
      return;
    }
    const scope = action === 'reserve' ? `${action}:${offer?.offer_revision_id}` : `${action}:${current?.order.id}`;
    const key = retry?.scope === scope ? retry.key : crypto.randomUUID();
    retry = { scope, key };
    readRequest?.abort();
    readRequest = undefined;
    reading.value = false;
    readIssue.value = false;
    actionIssue.value = '';
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(requestTimeout)]);
    const revision = browserSession?.revision();
    writeRequest = controller;
    busy.value = action;
    let reconcile = false;
    try {
      const profile = await identityApi.me(signal);
      signal.throwIfAborted();
      if (viewer.value !== id || browserSession?.revision() !== revision || trip !== options.tripId()) {
        return;
      }
      if (profile.id !== id) {
        recover();
        return;
      }
      const command = { csrf: profile.csrf_token, key, signal };
      const result = action === 'reserve' && offer
        ? await tripPurchaseApi.reserve(trip, offer, command)
        : current ? await tripPurchaseApi[action === 'pay' ? 'pay' : 'cancel'](current.order.id, command) : undefined;
      signal.throwIfAborted();
      if (result && viewer.value === id && browserSession?.revision() === revision && trip === options.tripId()) {
        retry = undefined;
        now.value = Date.now();
        lastRead = now.value;
        accept(result, id);
        const route = router.currentRoute.value;
        if (action === 'reserve' && route.path === '/catalog/' + trip && route.hash !== '#participation') {
          void router.replace({ path: route.path, query: route.query, hash: '#participation' });
        }
        options.changed();
      }
    }
    catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      if (error instanceof IdentityResponseError && (error.status === 401 || error.code === 'CSRF_REJECTED')) {
        recover();
        return;
      }
      const message = error instanceof IdentityResponseError && conflictMessages[error.code];
      actionIssue.value = message || (action === 'pay' ? 'tripPurchase.paymentIssue' : 'tripPurchase.actionIssue');
      if (error instanceof IdentityResponseError && error.status < 500) {
        retry = undefined;
      }
      reconcile = true;
      options.changed();
    }
    finally {
      if (writeRequest === controller) {
        writeRequest = undefined;
        busy.value = undefined;
        if (reconcile) {
          void read();
        }
      }
    }
  }

  function reset() {
    readRequest?.abort();
    writeRequest?.abort();
    readRequest = undefined;
    writeRequest = undefined;
    active.value = undefined;
    reading.value = false;
    busy.value = undefined;
    readIssue.value = false;
    actionIssue.value = '';
    retry = undefined;
    lastRead = 0;
  }

  onMounted(() => {
    watch([viewer, options.tripId], () => {
      reset();
      void read();
    }, { immediate: true, flush: 'sync' });
    tick();
    timer = setInterval(tick, confirmationRefresh);
    document.addEventListener('visibilitychange', read);
    window.addEventListener('focus', read);
  });
  onBeforeUnmount(() => {
    reset();
    clearInterval(timer);
    if (import.meta.client) {
      document.removeEventListener('visibilitychange', read);
      window.removeEventListener('focus', read);
    }
  });

  return {
    viewer,
    active,
    order,
    reading,
    readIssue,
    actionIssue,
    busy,
    remaining,
    canReserve,
    confirming,
    read,
    perform,
  };
}
