import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { PoiService } from '../geo/pois/poi.service.js';
import { IdentityService } from '../identity/identity.service.js';
import { PoiDiscussionActivity } from '../social/poi-discussion-activity.js';
import { NotificationDatabase } from './notification-database.js';

export interface PoiActivityTarget {
  id: string;
  poi_id: string;
  public_epoch: string;
  comment_id: string | null;
  position_revision_id: string | null;
  author_user_id: string | null;
}

export interface AccessiblePoiActivity {
  id: string;
  poi_name: string;
}

const authorPreference = 'notification.poi_author_subscription_preferences';

@Injectable()
export class PoiActivityInbox {
  constructor(
    @Inject(NotificationDatabase) private readonly database: NotificationDatabase,
    @Inject(PoiService) private readonly pois: PoiService,
    @Inject(PoiDiscussionActivity) private readonly discussion: PoiDiscussionActivity,
    @Inject(IdentityService) private readonly identity: IdentityService,
  ) {}

  preferences(recipient: string) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<{ enabled: boolean }>(
        'SELECT enabled FROM notification.poi_activity_preferences WHERE recipient_user_id = $1', [recipient],
      );
      return rows[0] ?? { enabled: true };
    });
  }

  updatePreferences(recipient: string, enabled: boolean, confirmSession: () => Promise<unknown>) {
    return this.database.transaction(async (client) => {
      await client.query(
        'INSERT INTO notification.poi_activity_preferences (recipient_user_id) VALUES ($1) ON CONFLICT DO NOTHING', [recipient],
      );
      await client.query('SELECT FROM notification.poi_activity_preferences WHERE recipient_user_id = $1 FOR UPDATE', [recipient]);
      await confirmSession();
      const { rows: [updated] } = await client.query<{ enabled: boolean }>(
        `UPDATE notification.poi_activity_preferences
         SET enabled = $2, enabled_since = CASE WHEN NOT enabled AND $2 THEN clock_timestamp() ELSE enabled_since END
         WHERE recipient_user_id = $1 RETURNING enabled`,
        [recipient, enabled],
      );
      return updated!;
    });
  }

  authorSubscriptionPreferences(recipient: string) {
    return this.database.transaction(async (client) => {
      const { rows: [preferences] } = await client.query<{ enabled: boolean }>(
        `SELECT enabled FROM ${authorPreference} WHERE recipient_user_id = $1`, [recipient],
      );
      return preferences ?? { enabled: true };
    });
  }

  updateAuthorSubscriptionPreferences(recipient: string, enabled: boolean, confirmSession: () => Promise<unknown>) {
    return this.database.transaction(async (client) => {
      await client.query(`INSERT INTO ${authorPreference} (recipient_user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [recipient]);
      await client.query(`SELECT FROM ${authorPreference} WHERE recipient_user_id = $1 FOR UPDATE`, [recipient]);
      await confirmSession();
      const { rows: [updated] } = await client.query<{ enabled: boolean }>(
        `UPDATE ${authorPreference}
         SET enabled = $2, enabled_position = CASE WHEN NOT enabled AND $2 THEN platform.next_poi_author_subscription_position() ELSE enabled_position END
         WHERE recipient_user_id = $1 RETURNING enabled`, [recipient, enabled],
      );
      return updated!;
    });
  }

  targets(recipient: string, id: string | null, includeActivity = true, includeAuthors = false) {
    return this.database.transaction(async client => (await client.query<PoiActivityTarget>(
      `SELECT id, poi_id, public_epoch, comment_id, position_revision_id, author_user_id FROM notification.poi_notifications
       WHERE recipient_user_id = $1 AND ($2::uuid IS NULL OR id = $2)
         AND (($3::boolean AND author_user_id IS NULL) OR ($4::boolean AND author_user_id IS NOT NULL))`,
      [recipient, id, includeActivity, includeAuthors],
    )).rows);
  }

  async accessible(recipient: string, targets: readonly PoiActivityTarget[]): Promise<AccessiblePoiActivity[]> {
    if (!targets.length) {
      return [];
    }
    const places = await this.pois.publicNotificationTargets([...new Set(targets.map(target => target.poi_id))]);
    const accessible = targets.filter((target) => {
      const place = places.get(target.poi_id);
      return place?.authorId === (target.author_user_id ?? recipient) && place.publicEpoch === target.public_epoch
        && (target.comment_id === null || place.positionRevisionId === target.position_revision_id);
    });
    const comments = await this.discussion.visibleComments(accessible.flatMap(({ poi_id, comment_id, position_revision_id }) =>
      comment_id && position_revision_id ? [{ poiId: poi_id, positionRevisionId: position_revision_id, commentId: comment_id }] : []),
    ids => this.identity.publicOrganizers(ids));
    return accessible.flatMap(target => target.comment_id === null || comments.has(target.comment_id)
      ? [{ id: target.id, poi_name: places.get(target.poi_id)!.name }]
      : []);
  }
}
