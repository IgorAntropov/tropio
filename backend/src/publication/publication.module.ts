import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { SeatConfirmationOutbox } from '../commerce/seat-confirmation-outbox.js';
import { LocalSeatConfirmationDelivery } from '../events/local-seat-confirmation-delivery.js';
import { PaidParticipation } from '../travel/paid-participation.js';
import { CatalogService } from './catalog.service.js';
import {
  CHECKOUT_DELIVERY_WORKER_ENABLED,
  CheckoutDeliveryWorker,
} from './checkout-delivery-worker.js';
import { CheckoutTravelCatalog } from './checkout-travel-catalog.js';
import { CheckoutController } from './checkout.controller.js';
import { DepartureChangesController } from './departure-changes.controller.js';
import { DepartureRescheduleWorker } from './departure-reschedule-worker.js';
import { FriendInvitationCatalog } from './friend-invitation-catalog.js';
import { FriendInvitationsController } from './friend-invitations.controller.js';
import { LOCAL_CHECKOUT_ENABLED } from './local-checkout-config.js';
import type { LocalCheckoutOptions } from './local-checkout-config.js';
import { OrganizationProfileController } from './organization-profile.controller.js';
import { OrganizationProfileService } from './organization-profile.service.js';
import {
  PUBLICATION_WORKER_ENABLED,
  PublicationWorker,
} from './publication-worker.js';
import { PublicationController } from './publication.controller.js';
import { RouteDayCopyController } from './route-day-copy.controller.js';
import { TripDraftCopyController } from './trip-draft-copy.controller.js';

@Module({})
export class PublicationModule {
  static configure(
    identity: DynamicModule, travel: DynamicModule, geo: DynamicModule, social: DynamicModule, commerce: DynamicModule,
    workerEnabled: boolean, checkout: LocalCheckoutOptions, checkoutTravelUrl: string | undefined,
  ): DynamicModule {
    return {
      module: PublicationModule,
      imports: [identity, travel, geo, social, commerce],
      exports: [CatalogService, FriendInvitationCatalog],
      controllers: [PublicationController, DepartureChangesController, FriendInvitationsController, OrganizationProfileController, RouteDayCopyController, TripDraftCopyController, ...(checkout.enabled ? [CheckoutController] : [])],
      providers: [
        CatalogService, DepartureRescheduleWorker, FriendInvitationCatalog, OrganizationProfileService, PublicationWorker,
        { provide: PUBLICATION_WORKER_ENABLED, useValue: workerEnabled },
        { provide: LOCAL_CHECKOUT_ENABLED, useValue: checkout.enabled === true },
        ...(checkout.enabled
          ? [
              CheckoutDeliveryWorker,
              { provide: CheckoutTravelCatalog, useFactory: () => new CheckoutTravelCatalog(checkoutTravelUrl) },
              { provide: CHECKOUT_DELIVERY_WORKER_ENABLED, useValue: checkout.worker !== false },
              {
                provide: LocalSeatConfirmationDelivery,
                inject: [SeatConfirmationOutbox, PaidParticipation],
                useFactory: (outbox: SeatConfirmationOutbox, participation: PaidParticipation) => new LocalSeatConfirmationDelivery(outbox, participation),
              },
            ]
          : []),
      ],
    };
  }
}
