import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import type { PoolClient } from 'pg';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import {
  mutationSession,
  requireSession,
} from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { CatalogService } from '../publication/catalog.service.js';
import { FeedProgress } from '../publication/feed-progress.js';
import { FeedContent } from '../social/feed-content.js';
import {
  FeedEntryReports,
  postReportSnapshot,
  progressReportSnapshot,
  tripReportSnapshot,
} from '../social/feed-entry-reports.js';
import type {
  FeedEntryReport,
  FeedEntrySnapshot,
} from '../social/feed-entry-reports.js';
import { readablePost } from '../social/feed-queries.js';
import type { FeedEntry } from '../social/feed-queries.js';
import { travelUuid } from '../travel/travel-input.js';
import {
  feedReportDecisionInput,
  feedReportListInput,
  feedReportOwner,
  privateFeedReports,
} from './feed-report-http.js';

type Source = {
  kind: FeedEntry['kind'];
  id: string;
  authorName: string;
  title: string;
  text: string | null;
  snapshot: FeedEntrySnapshot;
  photos: { id: string; url: string }[];
};

function target(row: FeedEntryReport): FeedEntry {
  return { kind: row.entry_kind, id: row.entry_id };
}

function key(entry: FeedEntry) {
  return `${entry.kind}:${entry.id}`;
}

function ids(rows: FeedEntry[], kind: FeedEntry['kind']) {
  return [...new Set(rows.filter(row => row.kind === kind).map(row => row.id))];
}

function postTitle(text: string) {
  return Array.from(text.split(/\r?\n/, 1)[0]!.trim()).slice(0, 120).join('') || 'Запись в ленте';
}

function present(row: FeedEntryReport, source: Source | undefined, hidden: boolean) {
  const snapshot = row.snapshot;
  const edited = source && snapshot && (snapshot.text !== source.snapshot.text || snapshot.caption !== source.snapshot.caption);
  return {
    id: row.id,
    entry_kind: row.entry_kind,
    entry_id: row.entry_id,
    author_name: source?.authorName ?? null,
    entry_title: source?.title ?? null,
    reported_at: row.reported_at,
    entry_state: hidden ? 'hidden' : !source ? 'unavailable' : edited ? 'edited' : 'visible',
    decision: row.decision,
  } as const;
}

@Controller('admin/feed-entry-reports')
export class AdminFeedEntryReportsController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(IDENTITY_SETTINGS) private readonly settings: IdentitySettings,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(FeedContent) private readonly content: FeedContent,
    @Inject(FeedProgress) private readonly progress: FeedProgress,
    @Inject(FeedEntryReports) private readonly reports: FeedEntryReports,
  ) {}

  private async sources(ownerId: string, targets: FeedEntry[], photos: boolean) {
    const tripIds = ids(targets, 'trip');
    const postIds = ids(targets, 'post');
    const progressIds = ids(targets, 'progress');
    const [trips, posts] = await Promise.all([
      tripIds.length ? this.catalog.listFeedTrips({ owners: null, includeIds: tripIds, limit: tripIds.length }) : [],
      postIds.length ? this.content.posts(ownerId, { audience: 'profile', includeIds: postIds }) : [],
    ]);
    const profiles = await this.identity.publicOrganizers([...new Set([
      ...posts.map(post => post.author_id),
      ...trips.map(({ candidate }) => candidate.ownerId),
    ])]);
    const readableTrips = trips.filter(({ candidate }) => profiles.has(candidate.ownerId));
    const tripMedia = new Map(photos
      ? await Promise.all(readableTrips.map(async ({ candidate, organizer }) => [
          candidate.entry_id,
          (await this.catalog.hydrateFeedTrip(candidate, organizer)).photos
            .filter(photo => photo.url !== '/default-trip-cover.webp'),
        ] as const))
      : []);
    const [confirmedTrips, currentPosts, progress] = await Promise.all([
      this.catalog.confirmFeedTrips(readableTrips.map(trip => trip.candidate)),
      posts.length ? this.content.posts(ownerId, { audience: 'profile', includeIds: posts.map(post => post.id) }) : [],
      progressIds.length
        ? this.progress.list(ownerId, {
            owners: null,
            scope: 'profile',
            includeIds: progressIds,
            limit: progressIds.length,
          })
        : [],
    ]);
    const current: Source[] = [
      ...readableTrips.flatMap(({ candidate }): Source[] => {
        const profile = profiles.get(candidate.ownerId);
        if (!profile || !confirmedTrips.has(candidate.entry_id)) {
          return [];
        }
        const { title, description } = candidate.snapshot;
        return [{
          kind: 'trip',
          id: candidate.entry_id,
          authorName: profile.display_name,
          title,
          text: description,
          snapshot: tripReportSnapshot(description, title),
          photos: tripMedia.get(candidate.entry_id) ?? [],
        }];
      }),
      ...currentPosts.flatMap((post): Source[] => {
        const profile = profiles.get(post.author_id);
        return profile
          ? [{
              kind: 'post',
              id: post.id,
              authorName: profile.display_name,
              title: postTitle(post.text),
              text: post.text || null,
              snapshot: postReportSnapshot(post.text, post.photos.length > 0),
              photos: photos ? post.photos : [],
            }]
          : [];
      }),
      ...progress.map((entry): Source => {
        const snapshot = progressReportSnapshot(entry.progress);
        return {
          kind: 'progress',
          id: entry.id,
          authorName: entry.organizer.display_name,
          title: snapshot.text.split('\n', 1)[0]!,
          text: snapshot.text,
          snapshot,
          photos: [],
        };
      }),
    ];
    return new Map(current.map(source => [key(source), source]));
  }

  private async presentation(owner: string, rows: FeedEntryReport[], photos: boolean) {
    const targets = rows.map(target);
    const current = await this.sources(owner, await this.reports.visible(targets), photos);
    const visible = new Set((await this.reports.visible(targets)).map(key));
    return (row: FeedEntryReport) => {
      const entry = key(target(row));
      const hidden = row.hidden || !visible.has(entry);
      const source = hidden ? undefined : current.get(entry);
      return { item: present(row, source, hidden), source };
    };
  }

  private async detailView(owner: string, report: FeedEntryReport) {
    const build = await this.presentation(owner, [report], true);
    const { item, source } = build(report);
    return {
      ...item,
      reason: report.reason,
      snapshot: report.snapshot,
      current_text: source?.text ?? null,
      photos: source?.photos.map(({ id, url }) => ({ id, url })) ?? [],
    };
  }

  private async canRead(ownerId: string, entry: FeedEntry, connection: PoolClient) {
    switch (entry.kind) {
      case 'trip':
        return this.catalog.canAccessFeedTrip(entry.id);
      case 'progress':
        return this.progress.canRead(entry.id, ownerId, connection);
      case 'post':
        try {
          const { author_id } = await readablePost(connection, entry.id, ownerId, true);
          return (await this.identity.publicOrganizers([author_id])).has(author_id);
        }
        catch (error) {
          if (error instanceof BffProblem && error.code === 'NOT_FOUND') {
            return false;
          }
          throw error;
        }
    }
  }

  @Get()
  @privateFeedReports()
  async list(@Req() request: NodeRequest, @Query() query: unknown) {
    const actor = await feedReportOwner(this.identity, requireSession(request));
    const { resolved, search, limit, encode, after: cursor } = feedReportListInput(query, actor.id, 'entry');
    const counts = await this.reports.counts();
    const batchSize = search ? Math.max(50, limit + 1) : limit + 1;
    const items: ReturnType<typeof present>[] = [];
    let after = cursor;
    do {
      const batch = await this.reports.list(resolved, after, batchSize);
      const build = await this.presentation(actor.id, batch, false);
      for (const row of batch) {
        const { item } = build(row);
        if (!search || [item.author_name, item.entry_title].some(field => field?.toLocaleLowerCase('ru').includes(search))) {
          items.push(item);
        }
      }
      after = batch.length === batchSize ? batch.at(-1)! : null;
    } while (after && items.length <= limit);
    await actor.confirm();
    const page = items.slice(0, limit);
    return { items: page, next_cursor: items.length > limit ? encode(page.at(-1)!) : null, counts };
  }

  @Get(':reportId')
  @privateFeedReports()
  async detail(@Req() request: NodeRequest, @Param('reportId') id: string) {
    const actor = await feedReportOwner(this.identity, requireSession(request));
    const view = await this.detailView(actor.id, await this.reports.detail(travelUuid(id)));
    await actor.confirm();
    return view;
  }

  @Post(':reportId/decision')
  @HttpCode(200)
  @privateFeedReports()
  async resolve(@Req() request: NodeRequest, @Param('reportId') id: string, @Body() body: unknown) {
    const actor = await feedReportOwner(this.identity, mutationSession(request, this.settings.browserOrigin));
    requireJson(request);
    const report = await this.reports.resolve(travelUuid(id), feedReportDecisionInput(body), actor.id, actor.confirm,
      (entry, connection) => this.canRead(actor.id, entry, connection));
    const view = await this.detailView(actor.id, report);
    await actor.confirm();
    return view;
  }
}
