import type { CreateOrganizationDeparture } from '@fsd/shared/api';

export const organizationCurrencies: { value: CreateOrganizationDeparture['currency']; label: string }[] = [
  { value: 'RUB', label: '₽ RUB' },
  { value: 'EUR', label: '€ EUR' },
  { value: 'USD', label: '$ USD' },
];

export function organizationPriceMinor(price: string) {
  const value = price.trim();
  if (!/^(?:\d{1,14}|\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,4})(?:[.,]\d{1,2})?$/.test(value)) {
    return;
  }
  const [whole, fraction = ''] = value.replace(/[ \u00a0\u202f]/g, '').split(/[.,]/);
  const minor = Number(whole + fraction.padEnd(2, '0'));
  return Number.isSafeInteger(minor) ? minor : undefined;
}

export function organizationPriceInput(priceMinor: number) {
  const minor = BigInt(priceMinor);
  const fraction = minor % 100n;
  return `${minor / 100n}${fraction ? ',' + String(fraction).padStart(2, '0') : ''}`;
}
