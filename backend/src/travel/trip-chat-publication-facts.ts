import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { TravelDatabase } from './travel-database.js';

interface PublicationFact {
  publication_id: string;
  trip_id: string;
}

@Injectable()
export class TripChatPublicationFacts {
  constructor(@Inject(TravelDatabase) private readonly database: TravelDatabase) {}

  async claim(): Promise<PublicationFact | undefined> {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<PublicationFact>(
        `WITH due AS (
           SELECT publication_id FROM travel.trip_chat_publication_facts
           WHERE acknowledged_at IS NULL AND next_attempt_at <= statement_timestamp()
           ORDER BY next_attempt_at, publication_id LIMIT 1 FOR UPDATE SKIP LOCKED
         )
         UPDATE travel.trip_chat_publication_facts f SET next_attempt_at = statement_timestamp() + interval '10 seconds'
         FROM due WHERE f.publication_id = due.publication_id RETURNING f.publication_id, f.trip_id`,
      );
      return rows[0];
    });
  }

  async acknowledge(publicationId: string): Promise<void> {
    await this.database.transaction(client => client.query(
      `UPDATE travel.trip_chat_publication_facts SET acknowledged_at = statement_timestamp()
       WHERE publication_id = $1 AND acknowledged_at IS NULL`, [publicationId],
    ));
  }
}
