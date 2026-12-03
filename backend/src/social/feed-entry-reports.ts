import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { timestamp } from './feed-queries.js';
import type { FeedEntry } from './feed-queries.js';
import type {
  FeedAchievement,
  travelMilestone,
} from './profile-rules.js';
import { SocialDatabase } from './profile-social.js';

export type FeedEntrySnapshot = { text: string | null; caption: string | null };
export type FeedEntryReportAction = 'hide' | 'reject' | 'close';
export type FeedEntryReportPosition = { id: string; reported_at: string };
export type FeedEntryReport = FeedEntryReportPosition & {
  entry_kind: FeedEntry['kind'];
  entry_id: string;
  reason: string;
  snapshot: FeedEntrySnapshot | null;
  hidden: boolean;
  decision: { action: FeedEntryReportAction; basis: string; decided_at: string; decided_by: string } | null;
};

const progressLabels: Readonly<Record<string, string>> = {
  first_trip: 'Первое путешествие',
  on_the_road_1: 'В дороге I',
  on_the_road_2: 'В дороге II',
  on_the_road_3: 'В дороге III',
  on_the_road_4: 'В дороге IV',
  first_friend: 'Первый друг',
  sociable: 'Общительный',
  life_of_the_party: 'Душа компании',
  cartographer_1: 'Картограф I',
  cartographer_2: 'Картограф II',
  cartographer_3: 'Картограф III',
  cartographer_4: 'Картограф IV',
  guide_1: 'Проводник I',
  guide_2: 'Проводник II',
  guide_3: 'Проводник III',
  guide_4: 'Проводник IV',
  seeker: 'Искатель',
  traveler: 'Путешественник',
  seasoned: 'Бывалый',
  pro: 'Профи',
  expert: 'Эксперт',
};

const countFormat = new Intl.NumberFormat('ru');
const tripPlural = new Intl.PluralRules('ru');
const completedTrips: Readonly<Record<Intl.LDMLPluralRule, string>> = {
  zero: 'завершённых поездок',
  one: 'завершённую поездку',
  two: 'завершённые поездки',
  few: 'завершённые поездки',
  many: 'завершённых поездок',
  other: 'завершённой поездки',
};

function achievementReason(group: FeedAchievement['group'], count: string) {
  switch (group) {
    case 'friends':
      return `Взаимные друзья — ${count}.`;
    case 'cartography':
      return `Свои поездки с сохранённым валидным маршрутом — ${count}.`;
    case 'organizing':
      return `Проведённые поездки — ${count}. В каждой завершение должен подтвердить другой участник.`;
  }
}

export function postReportSnapshot(text: string, hasPhotos: boolean): FeedEntrySnapshot {
  return hasPhotos ? { text: null, caption: text || null } : { text: text || null, caption: null };
}

export function tripReportSnapshot(description: string | null, title: string): FeedEntrySnapshot {
  return { text: description, caption: title };
}

export function progressReportSnapshot(progress: FeedAchievement | ReturnType<typeof travelMilestone>) {
  const achievement = progress.achievement && progressLabels[progress.achievement];
  if ('group' in progress) {
    const reason = achievementReason(progress.group, countFormat.format(progress.threshold));
    return { text: `${achievement || 'Достижение'}\n${reason}`, caption: null };
  }
  const level = progress.level && progressLabels[progress.level];
  const trips = `${countFormat.format(progress.completed)} ${completedTrips[tripPlural.select(progress.completed)]}`;
  const rows = [
    achievement && [
      achievement,
      progress.achievement === 'first_trip'
        ? 'Первый маршрут позади. Достижение за первое завершённое путешествие.'
        : `Новое достижение за ${trips}.`,
    ].join('\n'),
    level && [level, `Новый уровень за ${trips}.`].join('\n'),
  ];
  return { text: rows.filter(Boolean).join('\n\n') || 'Достижение', caption: null };
}

const reportFields = `r.id, r.entry_kind, r.entry_id, r.reason, r.snapshot,
  ${timestamp('r.reported_at')} AS reported_at, h.entry_id IS NOT NULL AS hidden,
  CASE WHEN d.report_id IS NOT NULL THEN json_build_object(
    'action', d.action, 'basis', d.basis, 'decided_at', ${timestamp('d.decided_at')}, 'decided_by', d.decided_by
  ) END AS decision`;
const reportTables = `FROM social.feed_reports r
  LEFT JOIN social.feed_entry_report_decisions d ON d.report_id = r.id
  LEFT JOIN social.hidden_feed_entries h ON (h.entry_kind,h.entry_id) = (r.entry_kind,r.entry_id)`;

function key({ kind, id }: FeedEntry) {
  return `${kind}:${id}`;
}

async function lockEntry(client: PoolClient, entry: FeedEntry, shared: boolean) {
  await client.query(shared
    ? 'SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))'
    : 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`feed-report:${key(entry)}`]);
}

async function isHidden(client: PoolClient, target: FeedEntry) {
  const { rowCount } = await client.query(
    'SELECT 1 FROM social.hidden_feed_entries WHERE (entry_kind,entry_id) = ($1,$2)', [target.kind, target.id],
  );
  return rowCount !== 0;
}

async function reportById(client: PoolClient, id: string) {
  const { rows: [report] } = await client.query<FeedEntryReport>(
    `SELECT ${reportFields} ${reportTables} WHERE r.id = $1`, [id],
  );
  if (!report) {
    throw new BffProblem('NOT_FOUND');
  }
  return report;
}

@Injectable()
export class FeedEntryReports {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  hidden(target: FeedEntry, connection?: PoolClient) {
    return connection ? isHidden(connection, target) : this.database.transaction(client => isHidden(client, target));
  }

  async visible<T extends FeedEntry>(targets: T[]) {
    if (!targets.length) {
      return targets;
    }
    const hidden = await this.database.transaction(async (client) => {
      const { rows } = await client.query<FeedEntry>(
        `SELECT h.entry_kind AS kind, h.entry_id AS id FROM social.hidden_feed_entries h
         JOIN unnest($1::text[], $2::uuid[]) AS t(kind,id) ON (h.entry_kind,h.entry_id) = (t.kind,t.id)`,
        [targets.map(target => target.kind), targets.map(target => target.id)],
      );
      return new Set(rows.map(key));
    });
    return targets.filter(target => !hidden.has(key(target)));
  }

  lockShared(target: FeedEntry, connection: PoolClient) {
    return lockEntry(connection, target, true);
  }

  async lockVisible(target: FeedEntry, connection: PoolClient) {
    await this.lockShared(target, connection);
    if (await isHidden(connection, target)) {
      throw new BffProblem('NOT_FOUND');
    }
  }

  report(viewerId: string, target: FeedEntry, reason: string, buildSnapshot: (connection: PoolClient) => Promise<FeedEntrySnapshot>) {
    return this.database.transaction(async (client) => {
      await this.lockVisible(target, client);
      const snapshot = await buildSnapshot(client);
      await client.query(
        `INSERT INTO social.feed_reports (entry_kind,entry_id,reporter_id,reason,snapshot)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (entry_kind,entry_id,reporter_id) DO NOTHING`,
        [target.kind, target.id, viewerId, reason, snapshot],
      );
    });
  }

  list(resolved: boolean, after: FeedEntryReportPosition | null, limit: number) {
    return this.database.transaction(async (client) => {
      const { rows } = await client.query<FeedEntryReport>(
        `SELECT ${reportFields} ${reportTables}
         WHERE (d.report_id IS NOT NULL) = $1 AND ($2::timestamptz IS NULL OR (r.reported_at,r.id) < ($2,$3::uuid))
         ORDER BY r.reported_at DESC, r.id DESC LIMIT $4`,
        [resolved, after?.reported_at ?? null, after?.id ?? null, limit],
      );
      return rows;
    });
  }

  counts() {
    return this.database.transaction(async (client) => {
      const { rows: [counts] } = await client.query<{ pending: number; resolved: number }>(
        `SELECT (count(*) FILTER (WHERE d.report_id IS NULL))::int AS pending,
                (count(*) FILTER (WHERE d.report_id IS NOT NULL))::int AS resolved
         FROM social.feed_reports r LEFT JOIN social.feed_entry_report_decisions d ON d.report_id = r.id`,
      );
      return counts!;
    });
  }

  detail(id: string) {
    return this.database.transaction(client => reportById(client, id));
  }

  resolve(id: string, input: { action: FeedEntryReportAction; basis: string }, ownerId: string,
    confirmOwner: () => Promise<void>, canRead: (target: FeedEntry, connection: PoolClient) => Promise<boolean>) {
    return this.database.transaction(async (client) => {
      const before = await reportById(client, id);
      const target = { kind: before.entry_kind, id: before.entry_id };
      await lockEntry(client, target, false);
      const report = await reportById(client, id);
      if (report.decision) {
        await confirmOwner();
        return report;
      }
      const available = !report.hidden && await canRead(target, client);
      await confirmOwner();
      if ((input.action === 'close') === available) {
        throw new BffProblem('FEED_ENTRY_STATE_CHANGED');
      }
      if (input.action === 'hide') {
        await client.query(
          'INSERT INTO social.hidden_feed_entries (entry_kind,entry_id) VALUES ($1,$2)', [target.kind, target.id],
        );
        if (target.kind === 'post') {
          await client.query('UPDATE social.feed_posts SET hidden_at = clock_timestamp() WHERE id = $1', [target.id]);
        }
      }
      await client.query(
        'INSERT INTO social.feed_entry_report_decisions (report_id, action, basis, decided_by) VALUES ($1,$2,$3,$4)',
        [id, input.action, input.basis, ownerId],
      );
      return reportById(client, id);
    });
  }
}
