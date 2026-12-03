import type { CatalogService } from '../publication/catalog.service.js';
import type { ProfileSocial } from '../social/profile-social.js';

export const unratedOrganizer = { average: null, count: 0 };

export async function publicOrganizerRatingTotals(catalog: CatalogService, social: ProfileSocial, ids: string[]) {
  const trips = await catalog.ratableTrips(ids);
  return trips.length ? social.publicRatingTotals(trips) : new Map<string, { total: number; count: number }>();
}

export function organizerRating(value: { total: number; count: number } | undefined) {
  return value ? { average: value.total / value.count, count: value.count } : unratedOrganizer;
}

export async function publicOrganizerRatings(catalog: CatalogService, social: ProfileSocial, ids: string[]) {
  const totals = await publicOrganizerRatingTotals(catalog, social, ids);
  return new Map([...totals].map(([id, value]) => [id, organizerRating(value)]));
}
