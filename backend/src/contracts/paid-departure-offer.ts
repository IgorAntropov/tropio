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
