import { createHash } from 'node:crypto';
import type { AiImportDay } from './ai-preview-versions.js';
import type { RoadTripContext } from './road-trip-context.js';

export function roadTripExpenseContextDigest(context: RoadTripContext) {
  const { origin, destination, round_trip, duration_days, destination_country, stops, sightseeing, suggest_stops,
    max_detour_km, max_city_days, skip_uninteresting_cities, party_size, ferry } = context;
  const conditions = [
    origin, destination, round_trip, duration_days, destination_country,
    stops?.map(({ name, visit_minutes }) => [name, visit_minutes]),
    sightseeing, suggest_stops, max_detour_km, max_city_days, skip_uninteresting_cities, party_size, ...(ferry ? [ferry] : []),
  ];
  return createHash('sha256').update(JSON.stringify(conditions)).digest('base64url');
}

export function roadTripExpenseScope(days: readonly AiImportDay[]) {
  const route = createHash('sha256');
  for (const day of days) {
    route.update(JSON.stringify({
      stops: day.stops.map(({ name, sourceUrl, position, visitMinutes }) => [name, sourceUrl, position.lon, position.lat, visitMinutes]),
      sections: day.sections.map(({ geometry, toll, ferry }) => [geometry, toll, ...(ferry ? [ferry.proofId, ferry.serviceDate] : [])]),
    }));
  }
  return route.digest('base64url');
}
