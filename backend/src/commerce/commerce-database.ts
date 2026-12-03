import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { ServiceDatabase } from '../database/service-database.js';

export const COMMERCE_DATABASE_URL = Symbol('COMMERCE_DATABASE_URL');

@Injectable()
export class CommerceDatabase extends ServiceDatabase {
  readonly configured: boolean;

  constructor(@Inject(COMMERCE_DATABASE_URL) databaseUrl: string | undefined) {
    super(databaseUrl, 'tropio_commerce_runtime');
    this.configured = Boolean(databaseUrl);
  }
}
