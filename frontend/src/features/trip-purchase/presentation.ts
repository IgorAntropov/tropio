import { computed } from 'vue';
import type { PaidOffer } from './purchase-api';

export function useOfferAvailability(source: () => PaidOffer | undefined) {
  const { t, locale } = useI18n();
  const plural = computed(() => new Intl.PluralRules(locale.value));
  return computed(() => {
    const offer = source();
    if (!offer) {
      return undefined;
    }
    const count = offer.available_seats;
    return offer.sales_state === 'open'
      ? t('tripPurchase.availableSeats.' + plural.value.select(count), { count })
      : t('tripPurchase.availability.' + offer.sales_state);
  });
}

export function checkoutPrice(amount: number, currency: string, locale: string) {
  return Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount / 100);
}
