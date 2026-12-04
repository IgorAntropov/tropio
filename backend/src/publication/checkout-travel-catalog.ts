import { PublicCatalog } from '../travel/public-catalog.js';
import { TravelDatabase } from '../travel/travel-database.js';

export class CheckoutTravelCatalog extends PublicCatalog {
  private readonly checkoutDatabase: TravelDatabase;

  constructor(databaseUrl: string | undefined) {
    const database = new TravelDatabase(databaseUrl);
    super(database);
    this.checkoutDatabase = database;
  }

  onModuleDestroy() {
    return this.checkoutDatabase.onModuleDestroy();
  }
}
