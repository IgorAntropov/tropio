export interface PaidDepartureOffer {
  trip_id: string;
  organization_id: string;
  publication_id: string;
  offer_revision_id: string;
  capacity: number;
  price_minor: number;
  currency: 'RUB' | 'EUR' | 'USD';
  sales_from: string;
  sales_until: string;
}

export type PublicPaidOffer = Pick<PaidDepartureOffer, 'publication_id' | 'offer_revision_id' | 'price_minor' | 'currency' | 'sales_from' | 'sales_until'> & {
  available_seats: number;
  sales_state: 'open' | 'not_started' | 'closed' | 'sold_out';
};
