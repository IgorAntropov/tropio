<script setup lang="ts">
import { UiButton } from '@fsd/shared/ui/kit';
import type {
  CheckoutStatus,
  PaidOffer,
} from './purchase-api';
import {
  checkoutPrice,
  useOfferAvailability,
} from './presentation';

const props = defineProps<{ offer: PaidOffer; checkout?: CheckoutStatus; own: boolean }>();
const emit = defineEmits<{ open: [] }>();
const { t, locale } = useI18n();
const placePrice = computed(() => checkoutPrice(props.offer.price_minor, props.offer.currency, locale.value));
const availability = useOfferAvailability(() => props.offer);
const action = computed(() => {
  if (props.checkout?.can_pay) {
    return 'tripPurchase.continuePayment';
  }
  if (props.checkout?.order.status === 'awaiting_payment' || props.checkout?.order.status === 'needs_reconciliation'
    || (props.checkout?.order.status === 'paid' && props.checkout.participation !== 'confirmed')) {
    return 'tripPurchase.openOrder';
  }
  return props.own || props.offer.sales_state !== 'open' || props.checkout?.participation === 'confirmed'
    ? 'tripPurchase.openTrip'
    : 'tripPurchase.buy';
});
</script>

<template>
  <div class="trip-purchase-offer">
    <div class="trip-purchase-offer__amount">
      <strong>{{ placePrice }}</strong>
      <span>{{ t('tripPurchase.perSeat') }}</span>
    </div>
    <div class="trip-purchase-offer__availability">
      {{ availability }}
    </div>
    <UiButton class="catalog-purchase-link" variant="primary" @click="emit('open')">{{ t(action) }}</UiButton>
  </div>
</template>

<style scoped>
.trip-purchase-offer { display: grid; min-inline-size: 0; gap: var(--tk-space-1) var(--tk-space-2); justify-items: end; }
.trip-purchase-offer__amount { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: flex-end; gap: 0 var(--tk-space-1); }
.trip-purchase-offer__amount > strong { color: var(--tk-ink); font-size: 1.02rem; white-space: nowrap; }
.trip-purchase-offer__amount > span, .trip-purchase-offer__availability { color: var(--tk-muted); font-size: var(--tk-text-sm); }
.trip-purchase-offer__availability { text-align: end; }
.trip-purchase-offer > button { inline-size: auto; }
@container (min-width: 32rem) {
  .trip-purchase-offer { grid-template-columns: minmax(0, 1fr) max-content; align-items: center; }
  .trip-purchase-offer > button { grid-column: 2; grid-row: 1 / span 2; }
}
@media (min-width: 700px) and (max-width: 1000px) {
  .trip-purchase-offer { grid-template-columns: 1fr 1fr; justify-items: stretch; align-items: center; }
  .trip-purchase-offer__amount { justify-content: start; }
  .trip-purchase-offer > button { grid-area: 2 / 1 / auto / span 2; inline-size: 100%; }
}
</style>
