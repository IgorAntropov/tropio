import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { AccountTrips } from './account-trips.js';
import { AiDraftImports } from './ai-draft-imports.js';
import { DepartureChanges } from './departure-changes.js';
import { DepartureReschedules } from './departure-reschedules.js';
import { DepartureSeries } from './departure-series.js';
import {
  DEPARTURE_SERIES_WORKER_ENABLED,
  DepartureSeriesWorker,
} from './departure-series-worker.js';
import { EquipmentLibraryController } from './equipment/equipment-library.controller.js';
import { EquipmentLibrary } from './equipment/equipment-library.service.js';
import { OrganizationCompletionEvidence } from './organization-completion-evidence.js';
import { OrganizationTravelController } from './organization-travel.controller.js';
import { OrganizationTravel } from './organization-travel.js';
import { PaidParticipation } from './paid-participation.js';
import { ProfileTrips } from './profile-trips.js';
import { PublicCatalog } from './public-catalog.js';
import { PublicationService } from './publication.service.js';
import { RouteDraftCopies } from './route-draft-copies.js';
import { TravelDatabase } from './travel-database.js';
import { TravelController } from './travel.controller.js';
import {
  COMPLETION_REVOCATION_ENABLED,
  completionRevocationEnabled,
  ORGANIZATION_COMPLETION_ENABLED,
  PAID_DEPARTURE_PUBLICATION_ENABLED,
  TRAVEL_DATABASE_URL,
  travelDatabaseUrl,
} from './travel.config.js';
import type { TravelOptions } from './travel.config.js';
import { TravelService } from './travel.service.js';
import { TripApplications } from './trip-applications.js';
import { TripChatAccess } from './trip-chat-access.js';
import { TripChatPublicationFacts } from './trip-chat-publication-facts.js';
import { TripCompletionRevocations } from './trip-completion-revocations.js';
import { TripDraftCopies } from './trip-draft-copies.js';
import { TripFriendInvitations } from './trip-friend-invitations.js';
import { TripInvitations } from './trip-invitations.js';
import {
  TRIP_LIFECYCLE_WORKER_ENABLED,
  TripLifecycleWorker,
} from './trip-lifecycle-worker.js';
import { TripMeetingReminders } from './trip-meeting-reminders.js';

@Module({})
export class TravelModule {
  static configure(options: TravelOptions, identity: DynamicModule, commerce: DynamicModule): DynamicModule {
    const databaseUrl = travelDatabaseUrl(options);
    return {
      module: TravelModule,
      imports: [identity, commerce],
      controllers: [TravelController, EquipmentLibraryController, OrganizationTravelController],
      providers: [
        { provide: TRAVEL_DATABASE_URL, useValue: databaseUrl },
        { provide: PAID_DEPARTURE_PUBLICATION_ENABLED, useValue: options.paidDeparturePublication === true },
        { provide: COMPLETION_REVOCATION_ENABLED, useValue: completionRevocationEnabled(options) },
        { provide: ORGANIZATION_COMPLETION_ENABLED, useValue: options.organizationCompletionEnabled === true },
        { provide: DEPARTURE_SERIES_WORKER_ENABLED, useValue: Boolean(databaseUrl) && options.departureSeriesWorker !== false },
        { provide: TRIP_LIFECYCLE_WORKER_ENABLED, useValue: Boolean(databaseUrl) && options.tripLifecycleWorker !== false },
        TravelDatabase,
        AccountTrips,
        AiDraftImports,
        DepartureChanges,
        DepartureReschedules,
        DepartureSeries,
        DepartureSeriesWorker,
        EquipmentLibrary,
        OrganizationCompletionEvidence,
        OrganizationTravel,
        PaidParticipation,
        TravelService,
        PublicationService,
        ProfileTrips,
        PublicCatalog,
        RouteDraftCopies,
        TripApplications,
        TripChatAccess,
        TripChatPublicationFacts,
        TripCompletionRevocations,
        TripDraftCopies,
        TripFriendInvitations,
        TripInvitations,
        TripLifecycleWorker,
        TripMeetingReminders,
      ],
      exports: [AccountTrips, AiDraftImports, DepartureChanges, DepartureReschedules, OrganizationCompletionEvidence, OrganizationTravel, PaidParticipation, ProfileTrips, TravelService, PublicationService, PublicCatalog, RouteDraftCopies, TripApplications, TripChatAccess, TripChatPublicationFacts, TripCompletionRevocations, TripDraftCopies, TripFriendInvitations, TripInvitations, TripMeetingReminders],
    };
  }
}
