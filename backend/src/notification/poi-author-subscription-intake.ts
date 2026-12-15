import {
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type {
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { NotificationDatabase } from './notification-database.js';

export const POI_AUTHOR_SUBSCRIPTION_WORKER_ENABLED = Symbol('POI author subscription notifications worker enabled');

const pageSize = 32;
const lifetime = 'interval \'168 hours\'';

interface PublicationJob {
  fact_id: string;
  poi_id: string;
  author_id: string;
  public_epoch: string;
  publication_position: string;
  after_subscriber_id: string | null;
  attempts: number;
  expired: boolean;
}

interface SubscriptionCandidate {
  subscriber_user_id: string;
  subscription_id: string;
}

async function finish(client: PoolClient, job: PublicationJob, outcome: 'completed' | 'suppressed' | 'expired') {
  await client.query('UPDATE notification.poi_author_publication_jobs SET outcome = $2 WHERE fact_id = $1', [job.fact_id, outcome]);
}

async function activeSubscribers(client: PoolClient, job: PublicationJob, candidates: SubscriptionCandidate[], deadline: AbortSignal) {
  const active = [];
  for (const { subscriber_user_id, subscription_id } of candidates) {
    deadline.throwIfAborted();
    const { rows: [result] } = await client.query<{ active: boolean }>(
      'SELECT notification.lock_poi_author_subscription_if_active($1::uuid, $2::uuid, $3::uuid, $4::bigint) AS active',
      [subscriber_user_id, job.author_id, subscription_id, job.publication_position],
    );
    if (result?.active) {
      active.push(subscriber_user_id);
    }
  }
  return active;
}

async function writeNotifications(client: PoolClient, job: PublicationJob, recipients: string[], deadline: AbortSignal) {
  if (!recipients.length) {
    return;
  }
  await client.query(
    `INSERT INTO notification.poi_author_subscription_preferences (recipient_user_id)
     SELECT id FROM unnest($1::uuid[]) AS id ORDER BY id ON CONFLICT DO NOTHING`,
    [recipients],
  );
  deadline.throwIfAborted();
  await client.query(
    `SELECT FROM notification.poi_author_subscription_preferences
     WHERE recipient_user_id = ANY($1::uuid[]) ORDER BY recipient_user_id FOR UPDATE`,
    [recipients],
  );
  deadline.throwIfAborted();
  await client.query(
    `INSERT INTO notification.poi_notifications (recipient_user_id, poi_id, public_epoch, kind, author_user_id)
     SELECT p.recipient_user_id, j.poi_id, j.public_epoch, 'poi_author_first_publication', j.author_id
     FROM notification.poi_author_publication_jobs j
     JOIN notification.poi_author_subscription_preferences p ON p.recipient_user_id = ANY($1::uuid[])
     WHERE j.fact_id = $2::uuid AND p.recipient_user_id <> j.author_id AND p.enabled
       AND p.enabled_position < j.publication_position AND clock_timestamp() < j.first_published_at + ${lifetime}
     ORDER BY p.recipient_user_id ON CONFLICT DO NOTHING`,
    [recipients, job.fact_id],
  );
}

@Injectable()
export class PoiAuthorSubscriptionIntake implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PoiAuthorSubscriptionIntake.name);
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private stopped = false;

  constructor(
    @Inject(NotificationDatabase) private readonly database: NotificationDatabase,
    @Inject(POI_AUTHOR_SUBSCRIPTION_WORKER_ENABLED) private readonly enabled: boolean,
  ) {}

  onApplicationBootstrap() {
    if (this.enabled) {
      this.schedule(0);
    }
  }

  async onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  private schedule(delay: number) {
    if (this.stopped) {
      return;
    }
    this.timer = setTimeout(() => {
      this.running = this.run()
        .catch(() => this.logger.warn('Place publication notification intake unavailable, retrying'))
        .then(() => this.schedule(15_000));
    }, delay);
    this.timer.unref();
  }

  async run() {
    try {
      await this.importFacts();
    }
    finally {
      for (let page = 0; page < 8; page++) {
        if (!await this.deliverNextPage()) {
          break;
        }
      }
    }
  }

  private async importFacts() {
    const facts = await this.database.transaction(async (client) => {
      const { rows } = await client.query<{ fact_id: string }>(
        `WITH facts AS MATERIALIZED (SELECT * FROM notification.pending_poi_author_publication_facts($1::integer)),
         persisted AS (
           INSERT INTO notification.poi_author_publication_jobs
             (fact_id, poi_id, author_id, public_epoch, first_published_at, publication_position)
           SELECT fact_id, poi_id, author_id, public_epoch, first_published_at, publication_position FROM facts
           ORDER BY fact_id ON CONFLICT (fact_id) DO NOTHING
         )
         SELECT fact_id FROM facts`,
        [pageSize],
      );
      return rows.map(({ fact_id }) => fact_id);
    });
    if (facts.length) {
      await this.database.transaction(client => client.query('SELECT notification.acknowledge_poi_author_publication_facts($1::uuid[])', [facts]));
    }
  }

  private async deliverNextPage() {
    let activeJob: PublicationJob | undefined;
    const deadline = AbortSignal.timeout(3500);
    try {
      return await this.database.transaction(async (client) => {
        await client.query('SET LOCAL lock_timeout = \'2s\'');
        const { rows: [job] } = await client.query<PublicationJob>(
          `SELECT fact_id, poi_id, author_id, public_epoch, publication_position, after_subscriber_id, attempts,
                  first_published_at + ${lifetime} <= clock_timestamp() AS expired
           FROM notification.poi_author_publication_jobs
           WHERE outcome IS NULL AND next_attempt_at <= clock_timestamp()
           ORDER BY next_attempt_at, fact_id LIMIT 1 FOR UPDATE SKIP LOCKED`,
        );
        if (!job) {
          return false;
        }
        activeJob = job;
        if (job.expired) {
          await finish(client, job, 'expired');
          return true;
        }
        const { rows: [place] } = await client.query<{ current: boolean }>(
          'SELECT notification.lock_poi_author_publication($1::uuid, $2::uuid, $3::uuid) AS current',
          [job.poi_id, job.author_id, job.public_epoch],
        );
        if (!place?.current) {
          await finish(client, job, 'suppressed');
          return true;
        }
        const { rows: candidates } = await client.query<SubscriptionCandidate>(
          'SELECT * FROM notification.poi_author_subscription_candidates($1::uuid, $2::bigint, $3::uuid, $4::integer)',
          [job.author_id, job.publication_position, job.after_subscriber_id, pageSize],
        );
        await writeNotifications(client, job, await activeSubscribers(client, job, candidates, deadline), deadline);
        deadline.throwIfAborted();
        await client.query(
          `UPDATE notification.poi_author_publication_jobs
           SET after_subscriber_id = COALESCE($2::uuid, after_subscriber_id), next_attempt_at = clock_timestamp(), attempts = 0,
               outcome = CASE WHEN first_published_at + ${lifetime} <= clock_timestamp() THEN 'expired'
                 WHEN $3::boolean THEN 'completed' END
           WHERE fact_id = $1`,
          [job.fact_id, candidates.at(-1)?.subscriber_user_id ?? null, candidates.length < pageSize],
        );
        return true;
      });
    }
    catch (error) {
      if (!activeJob) {
        throw error;
      }
      const { fact_id, after_subscriber_id, attempts } = activeJob;
      await this.database.transaction(client => client.query(
        `UPDATE notification.poi_author_publication_jobs
         SET attempts = attempts + 1,
             next_attempt_at = LEAST(first_published_at + ${lifetime},
               clock_timestamp() + make_interval(secs => LEAST(900, 15 * (1 << LEAST(attempts, 6)))))
         WHERE fact_id = $1 AND outcome IS NULL AND attempts = $3
           AND after_subscriber_id IS NOT DISTINCT FROM $2::uuid`,
        [fact_id, after_subscriber_id, attempts],
      ));
      this.logger.warn('Place publication notification delivery deferred');
      return true;
    }
  }
}
