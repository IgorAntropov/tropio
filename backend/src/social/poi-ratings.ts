import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { SocialDatabase } from './profile-social.js';

export interface PoiRatingContext {
  poiId: string;
  tripId?: string;
}

export interface PoiRatingCommand {
  score: number;
  positionRevisionId: string;
  publicEpoch?: string;
  expectedRatingRevisionId: string | null;
  key: string;
}

type Visibility = 'public' | 'private';
interface PoiRating {
  score: number;
  visibility: Visibility;
  revision_id: string;
}

interface RatingSummary {
  average: number | null;
  count: number;
}

interface LockedContext {
  author_id: string;
  position_revision_id: string;
  public_epoch: string | null;
}

export interface PoiRatingView {
  position_revision_id: string;
  public_epoch: string | null;
  summary: RatingSummary | null;
  my_rating: PoiRating | null;
  can_rate: boolean;
}

async function lockContext(client: PoolClient, context: PoiRatingContext, actorId: string | null): Promise<LockedContext> {
  const { rows: [scope] } = await client.query<LockedContext>(
    'SELECT * FROM geo.lock_poi_rating_context($1::uuid, $2::uuid, $3::uuid)',
    [context.poiId, context.tripId ?? null, actorId],
  );
  if (!scope || (!context.tripId && !scope.public_epoch)) {
    throw new BffProblem('NOT_FOUND');
  }
  return scope;
}

async function view(
  client: PoolClient, poiId: string, scope: LockedContext, actorId: string | null,
): Promise<PoiRatingView> {
  const { rows: [result] } = await client.query<Pick<PoiRatingView, 'summary' | 'my_rating'>>(
    `SELECT
       (SELECT row_to_json(aggregate)
        FROM (
          SELECT round(avg(score), 1)::float8 AS average, count(*)::int AS count
          FROM social.poi_ratings
          WHERE (poi_id, position_revision_id) = ($1, $2) AND visibility = 'public'
        ) aggregate WHERE $4::boolean) AS summary,
       (SELECT row_to_json(own)
        FROM (
          SELECT score, visibility, revision_id FROM social.poi_ratings
          WHERE (actor_user_id, poi_id, position_revision_id) = ($3, $1, $2)
        ) own) AS my_rating`,
    [poiId, scope.position_revision_id, actorId, scope.public_epoch !== null],
  );
  return {
    ...result!,
    position_revision_id: scope.position_revision_id,
    public_epoch: scope.public_epoch,
    can_rate: actorId !== null && actorId !== scope.author_id,
  };
}

async function lockCommand(client: PoolClient, actorId: string, key: string[]) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [JSON.stringify(['social.poi_rating', actorId, ...key])]);
}

function commandFingerprint(context: PoiRatingContext, command: PoiRatingCommand) {
  return createHash('sha256').update(JSON.stringify([
    context.poiId, context.tripId ?? null, command.positionRevisionId, command.publicEpoch ?? null,
    command.expectedRatingRevisionId, command.score,
  ])).digest('hex');
}

async function updateRating(
  client: PoolClient, actorId: string, poiId: string, position: string, visibility: Visibility, command: PoiRatingCommand,
) {
  const { rows: [previous] } = await client.query<PoiRating>(
    `SELECT score, visibility, revision_id FROM social.poi_ratings
     WHERE (actor_user_id, poi_id, position_revision_id) = ($1, $2, $3)`,
    [actorId, poiId, position],
  );
  if ((previous?.revision_id ?? null) !== command.expectedRatingRevisionId) {
    throw new BffProblem('POI_RATING_STATE_CHANGED');
  }
  if (previous?.score === command.score && previous.visibility === visibility) {
    return;
  }
  await client.query(
    `INSERT INTO social.poi_ratings (actor_user_id, poi_id, position_revision_id, score, visibility)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (actor_user_id, poi_id, position_revision_id) DO UPDATE
     SET score = EXCLUDED.score, visibility = EXCLUDED.visibility, revision_id = gen_random_uuid(), updated_at = clock_timestamp()`,
    [actorId, poiId, position, command.score, visibility],
  );
}

@Injectable()
export class PoiRatings {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  read(context: PoiRatingContext, actorId: string | null): Promise<PoiRatingView> {
    return this.database.transaction(async (client) => {
      const scope = await lockContext(client, context, actorId);
      return view(client, context.poiId, scope, actorId);
    });
  }

  write(context: PoiRatingContext, actorId: string, command: PoiRatingCommand, confirmActor?: () => Promise<void>): Promise<PoiRatingView> {
    if (!Number.isInteger(command.score) || command.score < 1 || command.score > 5) {
      throw new BffProblem('INVALID_REQUEST');
    }
    return this.database.transaction(async (client) => {
      const scope = await lockContext(client, context, actorId);
      if (actorId === scope.author_id) {
        throw new BffProblem('POI_RATING_OWN');
      }
      if (scope.position_revision_id !== command.positionRevisionId || scope.public_epoch !== (command.publicEpoch ?? null)) {
        throw new BffProblem('POI_RATING_CONTEXT_CHANGED');
      }
      await lockCommand(client, actorId, ['command', command.key]);
      const fingerprint = commandFingerprint(context, command);
      const { rows: [receipt] } = await client.query<{ fingerprint: string }>(
        'SELECT fingerprint FROM social.poi_rating_commands WHERE (actor_user_id, idempotency_key) = ($1, $2)',
        [actorId, command.key],
      );
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) {
          throw new BffProblem('IDEMPOTENCY_KEY_REUSED');
        }
        await confirmActor?.();
        return view(client, context.poiId, scope, actorId);
      }
      await lockCommand(client, actorId, ['vote', context.poiId, scope.position_revision_id]);
      await confirmActor?.();
      await updateRating(client, actorId, context.poiId, scope.position_revision_id, context.tripId ? 'private' : 'public', command);
      await client.query(
        'INSERT INTO social.poi_rating_commands (actor_user_id, idempotency_key, fingerprint) VALUES ($1, $2, $3)',
        [actorId, command.key, fingerprint],
      );
      return view(client, context.poiId, scope, actorId);
    });
  }
}
