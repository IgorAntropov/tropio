<script setup lang="ts">
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import type {
  CheckoutStatus,
  PaidOffer,
} from './purchase-api';
import {
  checkoutPrice,
  useOfferAvailability,
} from './presentation';
import { useTripPurchase } from './use-trip-purchase';

const props = defineProps<{ tripId: string; offer?: PaidOffer }>();
const emit = defineEmits<{ order: [checkout: CheckoutStatus | null]; changed: [] }>();
const { t, locale } = useI18n();
const panel = useTemplateRef<HTMLElement>('panel');
const { viewer, active, order, reading, readIssue, actionIssue, busy, remaining, canReserve, confirming, read, perform } = useTripPurchase({
  tripId: () => props.tripId,
  offer: () => props.offer,
  received: checkout => emit('order', checkout),
  changed: () => emit('changed'),
});
const amount = computed(() => {
  const checkout = order.value;
  const quote = checkout && (!props.offer || !['expired', 'cancelled'].includes(checkout.status))
    ? { price: checkout.amount_minor, currency: checkout.currency }
    : props.offer && { price: props.offer.price_minor, currency: props.offer.currency };
  return quote && checkoutPrice(quote.price, quote.currency, locale.value);
});
const showTotal = computed(() => order.value && (!props.offer || !['expired', 'cancelled'].includes(order.value.status)));
const countdown = computed(() => Math.floor(remaining.value / 60) + ':' + String(remaining.value % 60).padStart(2, '0'));
const waitingForOrder = computed(() => viewer.value && active.value === undefined && !readIssue.value);
const paymentClosed = computed(() => order.value?.status === 'awaiting_payment' && !active.value?.can_pay);
const hasHold = computed(() => order.value?.status === 'awaiting_payment' && active.value?.can_cancel);
const offerAvailability = useOfferAvailability(() => props.offer);
const status = computed(() => {
  if (active.value?.participation === 'confirmed') {
    return { tone: 'success', text: 'participation.joined' } as const;
  }
  if (order.value?.status === 'needs_reconciliation' || active.value?.participation === 'needs_reconciliation') {
    return { tone: 'warning', text: 'tripPurchase.reconciliation' } as const;
  }
  if (confirming.value) {
    return { tone: 'pending', text: 'tripPurchase.confirming' } as const;
  }
  if (busy.value === 'pay') {
    return { tone: 'pending', text: 'tripPurchase.paymentPending' } as const;
  }
  if (order.value?.status === 'expired') {
    return { tone: 'warning', text: 'tripPurchase.expired' } as const;
  }
  if (order.value?.status === 'cancelled') {
    return { tone: 'muted', text: 'tripPurchase.cancelled' } as const;
  }
  if (paymentClosed.value) {
    return { tone: 'warning', text: 'tripPurchase.availability.closed' } as const;
  }
  return undefined;
});

watch([status, reading, canReserve, busy], async () => {
  const focused = document.activeElement;
  const inside = focused && panel.value?.contains(focused);
  if (!inside && focused?.id !== 'participation') {
    return;
  }
  await nextTick();
  if (document.activeElement !== document.body && document.activeElement?.id !== 'participation') {
    return;
  }
  const action = panel.value?.querySelector<HTMLElement>('button[data-variant="primary"]:not(:disabled)')
    ?? panel.value?.querySelector<HTMLElement>('button:not(:disabled)')
    ?? panel.value;
  action?.focus({ preventScroll: true });
});
</script>

<template>
  <section
    v-if="offer || order"
    ref="panel"
    :aria-label="t('tripPurchase.title')"
    class="trip-purchase-panel"
    tabindex="-1"
  >
    <div v-if="amount" class="trip-purchase-panel__total">
      <div>
        <strong>{{ t(showTotal ? 'tripPurchase.total' : 'tripPurchase.price') }}</strong>
        <span v-if="!showTotal && offerAvailability">{{ offerAvailability }}</span>
      </div>
      <strong class="trip-purchase-panel__amount">{{ amount }}</strong>
    </div>
    <div v-if="status || hasHold" class="trip-purchase-panel__feedback">
      <UiStatus v-if="status" :tone="status.tone">{{ t(status.text) }}</UiStatus>
      <span v-if="hasHold" class="trip-purchase-panel__clock">
        <UiIcon name="clock" />
        {{ t('tripPurchase.reserveTime') }} <strong>{{ countdown }}</strong>
      </span>
      <p v-if="order?.status === 'needs_reconciliation' || active?.participation === 'needs_reconciliation'">
        {{ t('tripPurchase.reconciliationHint') }}
      </p>
    </div>
    <UiSkeleton v-if="waitingForOrder" class="trip-purchase-panel__skeleton" />
    <div v-else-if="readIssue" class="trip-purchase-panel__feedback">
      <p role="alert">{{ t('tripPurchase.readIssue') }}</p>
      <UiButton :loading="reading" size="sm" @click="read">{{ t('catalog.retry') }}</UiButton>
    </div>
    <div v-else-if="canReserve || active?.can_pay || active?.can_cancel || active?.participation === 'confirmed'" class="trip-purchase-panel__actions">
      <UiButton
        v-if="canReserve"
        :loading="busy === 'reserve'"
        variant="primary"
        @click="perform('reserve')"
      >
        {{ t('tripPurchase.reserve') }}
      </UiButton>
      <UiButton
        v-if="active?.can_cancel"
        :disabled="busy === 'pay'"
        :loading="busy === 'cancel'"
        @click="perform('cancel')"
      >
        {{ t('tripPurchase.cancel') }}
      </UiButton>
      <UiButton
        v-if="active?.can_pay"
        :disabled="busy === 'cancel'"
        :loading="busy === 'pay'"
        variant="primary"
        @click="perform('pay')"
      >
        {{ t('tripPurchase.pay') }}
      </UiButton>
      <UiButton v-if="active?.participation === 'confirmed'" variant="primary" @click="navigateTo({ path: '/trips', query: { collection: 'joined' } })">
        {{ t('workspace.trips') }}
      </UiButton>
    </div>
    <p v-if="actionIssue" class="tk-field-error" role="alert">{{ t(actionIssue) }}</p>
  </section>
</template>

<style scoped>
.trip-purchase-panel { display: grid; gap: var(--tk-space-3); inline-size: 100%; min-inline-size: 0; padding-block-start: var(--tk-space-3); border-block-start: 1px solid var(--tk-line); text-align: start; }
.trip-purchase-panel__total { display: flex; justify-content: space-between; gap: var(--tk-space-2); align-items: flex-start; }
.trip-purchase-panel__total > div { display: grid; gap: var(--tk-space-1); }
.trip-purchase-panel__total span { color: var(--tk-muted); font-size: var(--tk-text-sm); }
.trip-purchase-panel__amount { color: var(--tk-ink); font-size: clamp(1.1rem, 2.1vw, 1.5rem); font-variant-numeric: tabular-nums; white-space: nowrap; }
.trip-purchase-panel__feedback { display: grid; justify-items: start; gap: var(--tk-space-1); color: var(--tk-muted); font-size: var(--tk-text-sm); }
.trip-purchase-panel__feedback > p, .trip-purchase-panel > p { margin: 0; }
.trip-purchase-panel__clock { display: flex; align-items: center; flex-wrap: wrap; gap: var(--tk-space-1); }
.trip-purchase-panel__clock strong { color: var(--tk-ink); font-variant-numeric: tabular-nums; }
.trip-purchase-panel__actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: var(--tk-space-2); }
.trip-purchase-panel__actions button { inline-size: auto; }
.trip-purchase-panel__skeleton { block-size: var(--tk-target); inline-size: min(100%, 12rem); justify-self: end; }
@media (max-width: 699px) {
  .trip-purchase-panel__actions { display: grid; grid-template-columns: minmax(0, 1fr); }
  .trip-purchase-panel__actions button { inline-size: 100%; }
}
</style>
