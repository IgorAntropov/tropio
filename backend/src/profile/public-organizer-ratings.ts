import type { CatalogService } from '../publication/catalog.service.js';
import type { ProfileSocial } from '../social/profile-social.js';

export const unratedOrganizer = { average: null, count: 0 };

export async function publicOrganizerRatings(catalog: CatalogService, social: ProfileSocial, ids: string[]) {
  const trips = await catalog.ratableTrips(ids);
  return trips.length ? social.publicRatings(trips) : new Map<string, { average: number; count: number }>();
}
