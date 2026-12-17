import type { DynamicModule } from '@nestjs/common';
import { Module } from '@nestjs/common';
import {
  ACCOUNT_DELETION_WORKER_ENABLED,
  AccountDeletionFlow,
} from './account-deletion-flow.js';
import { AccountDeletionController } from './account-deletion.controller.js';

@Module({})
export class AccountDeletionModule {
  static configure(identity: DynamicModule, geo: DynamicModule, workerEnabled: boolean): DynamicModule {
    return {
      module: AccountDeletionModule,
      imports: [identity, geo],
      controllers: [AccountDeletionController],
      providers: [AccountDeletionFlow, { provide: ACCOUNT_DELETION_WORKER_ENABLED, useValue: workerEnabled }],
    };
  }
}
