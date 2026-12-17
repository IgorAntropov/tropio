import type { PublicProfileOverview } from '@fsd/shared/api';

export function publicOrganizerPoiExpert(
  sessionConfirmed: boolean | null,
  signedOverview?: PublicProfileOverview | null,
  anonymousOverview?: PublicProfileOverview | null,
) {
  return (sessionConfirmed ? signedOverview : anonymousOverview)?.poi_expert;
}
