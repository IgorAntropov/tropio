import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { ServiceDatabase } from '../database/service-database.js';

export const NOTIFICATION_DATABASE_URL = Symbol('notification database URL');

@Injectable()
export class NotificationDatabase extends ServiceDatabase {
  constructor(@Inject(NOTIFICATION_DATABASE_URL) databaseUrl?: string) {
    super(databaseUrl, 'tropio_notification_runtime');
  }
}
