import process from 'node:process';
import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import {
  COMMERCE_DATABASE_URL,
  CommerceDatabase,
} from './commerce-database.js';
import { DepartureOrders } from './departure-orders.js';
import { DeparturePayments } from './departure-payments.js';
import { DepartureSeriesStore } from './departure-series.js';
import { LocalCheckoutPaymentAdapter } from './local-checkout-payment-adapter.js';
import { OrganizationsController } from './organizations.controller.js';
import { Organizations } from './organizations.js';
import { PartnerVerificationsController } from './partner-verifications.controller.js';
import { PartnerVerifications } from './partner-verifications.js';
import { PublishedDepartureOffers } from './published-departure-offers.js';
import { SeatConfirmationOutbox } from './seat-confirmation-outbox.js';

@Module({})
export class CommerceModule {
  static configure(identity: DynamicModule, databaseUrl = process.env.TROPIO_COMMERCE_DATABASE_URL, checkout = false): DynamicModule {
    return {
      module: CommerceModule,
      imports: [identity],
      controllers: [OrganizationsController, PartnerVerificationsController],
      providers: [
        { provide: COMMERCE_DATABASE_URL, useValue: databaseUrl },
        CommerceDatabase,
        DepartureOrders,
        DepartureSeriesStore,
        Organizations,
        PartnerVerifications,
        PublishedDepartureOffers,
        SeatConfirmationOutbox,
        ...(checkout
          ? [
              LocalCheckoutPaymentAdapter,
              {
                provide: DeparturePayments,
                inject: [CommerceDatabase, LocalCheckoutPaymentAdapter],
                useFactory: (database: CommerceDatabase, adapter: LocalCheckoutPaymentAdapter) => new DeparturePayments(database, adapter),
              },
            ]
          : []),
      ],
      exports: [
        Organizations, PartnerVerifications, DepartureOrders, DepartureSeriesStore, PublishedDepartureOffers, SeatConfirmationOutbox,
        ...(checkout ? [DeparturePayments, LocalCheckoutPaymentAdapter] : []),
      ],
    };
  }
}
