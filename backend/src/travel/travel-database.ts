import { EventEmitter } from 'node:events';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { ServiceDatabase } from '../database/service-database.js';
import { TRAVEL_DATABASE_URL } from './travel.config.js';

@Injectable()
export class TravelDatabase extends ServiceDatabase {
  public readonly chatAccessChanged = new EventEmitter<{ changed: [tripId: string] }>();

  constructor(@Inject(TRAVEL_DATABASE_URL) databaseUrl?: string) {
    super(databaseUrl, 'tropio_travel_runtime');
  }
}
