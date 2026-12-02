import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { ServiceDatabase } from '../database/service-database.js';

export const MESSAGING_DATABASE_URL = Symbol('messaging database URL');

@Injectable()
export class MessagingDatabase extends ServiceDatabase {
  constructor(@Inject(MESSAGING_DATABASE_URL) databaseUrl?: string) {
    super(databaseUrl, 'tropio_messaging_runtime');
  }
}
