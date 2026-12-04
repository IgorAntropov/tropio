import process from 'node:process';

export interface TravelOptions {
  databaseUrl?: string;
  publicationWorker?: boolean;
  paidDeparturePublication?: boolean;
  departureSeriesWorker?: boolean;
  tripLifecycleWorker?: boolean;
  completionRevocationEnabled?: boolean;
}

export const PAID_DEPARTURE_PUBLICATION_ENABLED = Symbol('paid departure publication enabled');
export const TRAVEL_DATABASE_URL = Symbol('travel database url');
export const COMPLETION_REVOCATION_ENABLED = Symbol('completion revocation enabled');

export function travelDatabaseUrl(options: TravelOptions) {
  return options.databaseUrl ?? process.env.TROPIO_TRAVEL_DATABASE_URL;
}

export function completionRevocationEnabled(options: TravelOptions) {
  return options.completionRevocationEnabled ?? process.env.TROPIO_TRAVEL_COMPLETION_REVOCATION_ENABLED === 'true';
}
