import type { PublicTripSummary } from '@fsd/shared/api';
import type { IconName } from '@fsd/shared/ui/icon';
import { transportIcons } from '@fsd/shared/ui/route-scheme';

export const tripTypeIcons = {
  foot: transportIcons.foot,
  bicycle: transportIcons.bicycle,
  car: transportIcons.car,
  combined: 'routeCombined',
} as const satisfies Record<NonNullable<PublicTripSummary['trip_type']>, IconName>;
