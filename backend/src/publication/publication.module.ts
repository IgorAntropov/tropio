import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import { CatalogService } from './catalog.service.js';
import { FriendInvitationCatalog } from './friend-invitation-catalog.js';
import { FriendInvitationsController } from './friend-invitations.controller.js';
import {
  PUBLICATION_WORKER_ENABLED,
  PublicationWorker,
} from './publication-worker.js';
import { PublicationController } from './publication.controller.js';

@Module({})
export class PublicationModule {
  static configure(identity: DynamicModule, travel: DynamicModule, geo: DynamicModule, social: DynamicModule, commerce: DynamicModule, workerEnabled: boolean): DynamicModule {
    return {
      module: PublicationModule,
      imports: [identity, travel, geo, social, commerce],
      exports: [CatalogService, FriendInvitationCatalog],
      controllers: [PublicationController, FriendInvitationsController],
      providers: [CatalogService, FriendInvitationCatalog, PublicationWorker, { provide: PUBLICATION_WORKER_ENABLED, useValue: workerEnabled }],
    };
  }
}
