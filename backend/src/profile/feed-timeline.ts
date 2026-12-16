import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../http/bff-problem.js';
import { IdentityService } from '../identity/identity.service.js';
import { CatalogService } from '../publication/catalog.service.js';
import type { feedInput } from '../publication/feed-input.js';
import { FeedProgress } from '../publication/feed-progress.js';
import type { FeedProgressEntry } from '../publication/feed-progress.js';
import { FeedContent } from '../social/feed-content.js';
import { FeedEngagement } from '../social/feed-engagement.js';
import { FeedEntryReports } from '../social/feed-entry-reports.js';
import type { FeedEntry } from '../social/feed-queries.js';
import { FeedRankSnapshots } from '../social/feed-rank-snapshots.js';
import type { FeedRankRef } from '../social/feed-rank-snapshots.js';
import type { FeedPosition } from '../travel/public-catalog.js';

type Input = ReturnType<typeof feedInput>;
type RawTrip = Awaited<ReturnType<CatalogService['listFeedTrips']>>[number];
type RawPost = Awaited<ReturnType<FeedContent['posts']>>[number];
type Entry
  = | { kind: 'trip'; id: string; published_at: string; item: RawTrip }
    | { kind: 'post'; id: string; published_at: string; item: RawPost }
    | { kind: 'progress'; id: string; published_at: string; item: FeedProgressEntry };
type Rank = { id?: string; items: FeedRankRef[] };

const batchSize = 64;
const zeroMetrics = {
  views: 0,
  likes: 0,
  comments: 0,
  liked: false,
};

function positionOf({ candidate }: RawTrip) {
  return { id: candidate.entry_id, published_at: candidate.published_at };
}

function laterFirst(a: FeedPosition, b: FeedPosition) {
  return b.published_at.localeCompare(a.published_at) || b.id.localeCompare(a.id);
}

function targetKey({ kind, id }: FeedEntry) {
  return kind + ':' + id;
}

function ids(items: FeedEntry[], kind: FeedEntry['kind']) {
  return items.filter(item => item.kind === kind).map(item => item.id);
}

function clock() {
  return new Date().toISOString().replace(/Z$/, '999Z');
}

@Injectable()
export class FeedTimeline {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(FeedContent) private readonly content: FeedContent,
    @Inject(FeedEngagement) private readonly engagement: FeedEngagement,
    @Inject(FeedRankSnapshots) private readonly snapshots: FeedRankSnapshots,
    @Inject(FeedProgress) private readonly progress: FeedProgress,
    @Inject(FeedEntryReports) private readonly reports: FeedEntryReports,
  ) {}

  private sources(viewerId: string, input: Input, owners: string[] | null, asOf: string) {
    const trip = { owners, asOf };
    const post = { audience: input.authorId ? 'profile' as const : input.audience, authorId: input.authorId, asOf };
    return {
      trips: (limit: number, after?: FeedPosition, includeIds?: string[], excludeIds?: string[]) =>
        !includeIds || includeIds.length
          ? this.catalog.listFeedTrips({
              ...trip,
              limit,
              after,
              includeIds,
              excludeIds,
            })
          : Promise.resolve([]),
      posts: (limit: number, after?: FeedPosition, includeIds?: string[], excludeIds?: string[]) =>
        !includeIds || includeIds.length
          ? this.content.posts(viewerId, {
              ...post,
              limit,
              after,
              includeIds,
              excludeIds,
            })
          : Promise.resolve([]),
      progress: (limit: number, after?: FeedPosition, includeIds?: string[], excludeIds?: string[]) =>
        !includeIds || includeIds.length
          ? this.progress.list(viewerId, {
              owners,
              scope: post.audience,
              asOf,
              limit,
              after,
              includeIds,
              excludeIds,
            })
          : Promise.resolve([]),
    };
  }

  private async frozenRank(viewerId: string, input: Input, asOf: string): Promise<Rank> {
    if (input.snapshot) {
      return { id: input.snapshot, items: await this.snapshots.open(viewerId, input.snapshot, asOf) };
    }
    if (input.after) {
      throw new BffProblem('INVALID_REQUEST');
    }

    const targets = await this.engagement.rankedTargets();
    const tripIds = ids(targets, 'trip');
    const postIds = ids(targets, 'post');
    const progressIds = ids(targets, 'progress');
    const [trips, posts, progress] = await Promise.all([
      tripIds.length
        ? this.catalog.feedTripPositions({
            owners: null,
            includeIds: tripIds,
            asOf,
            limit: tripIds.length,
          })
        : [],
      postIds.length ? this.snapshots.worldPostPositions(postIds, asOf) : [],
      progressIds.length ? this.progress.positions(progressIds, asOf) : [],
    ]);
    const dates = new Map([
      ...trips.map(trip => [targetKey({ kind: 'trip', id: trip.entry_id }), trip.published_at] as const),
      ...posts.map(post => [targetKey({ kind: 'post', id: post.id }), post.published_at] as const),
      ...progress.map(event => [targetKey({ kind: 'progress', id: event.id }), event.published_at] as const),
    ]);
    const items = targets.flatMap((target) => {
      const published_at = dates.get(targetKey(target));
      return published_at ? [{ ...target, published_at }] : [];
    }).sort((a, b) => b.score - a.score || laterFirst(a, b));
    return { items };
  }

  private async entries(
    sources: ReturnType<FeedTimeline['sources']>,
    limit: number,
    after?: FeedPosition,
    included?: FeedEntry[],
    excluded?: FeedEntry[],
  ): Promise<Entry[]> {
    const [trips, posts, progress] = await Promise.all([
      sources.trips(limit, after, included && ids(included, 'trip'), excluded && ids(excluded, 'trip')),
      sources.posts(limit, after, included && ids(included, 'post'), excluded && ids(excluded, 'post')),
      sources.progress(limit, after, included && ids(included, 'progress'), excluded && ids(excluded, 'progress')),
    ]);
    return [
      ...trips.map(item => ({ kind: 'trip' as const, ...positionOf(item), item })),
      ...posts.map(item => ({
        kind: 'post' as const,
        id: item.id,
        published_at: item.published_at,
        item,
      })),
      ...progress.map(item => ({
        kind: item.kind,
        id: item.id,
        published_at: item.published_at,
        item,
      })),
    ];
  }

  private async chronologicalEntries(
    sources: ReturnType<FeedTimeline['sources']>,
    limit: number,
    after?: FeedPosition,
    excluded?: FeedEntry[],
  ) {
    const result: Entry[] = [];
    let size = limit;
    while (result.length < limit) {
      const candidates = (await this.entries(sources, size, after, undefined, excluded)).sort(laterFirst).slice(0, size);
      result.push(...await this.reports.visible(candidates));
      if (candidates.length < size) {
        break;
      }
      after = candidates.at(-1);
      size = Math.max(limit, batchSize);
    }
    return result.slice(0, limit);
  }

  private async orderedEntries(input: Input, viewerId: string, owners: string[] | null, asOf: string) {
    const limit = input.limit + 1;
    const sources = this.sources(viewerId, input, owners, asOf);
    if (input.audience === 'friends' || input.authorId) {
      if (input.snapshot) {
        throw new BffProblem('INVALID_REQUEST');
      }
      return { entries: await this.chronologicalEntries(sources, limit, input.after), rank: undefined };
    }

    const rank = await this.frozenRank(viewerId, input, asOf);
    const index = input.after ? rank.items.findIndex(item => item.id === input.after?.id && item.published_at === input.after?.published_at) : -1;
    const result: Entry[] = [];
    if (!input.after || index >= 0) {
      for (let start = index + 1; start < rank.items.length && result.length < limit; start += batchSize) {
        const next = rank.items.slice(start, start + batchSize);
        const available = await this.reports.visible(await this.entries(sources, batchSize, undefined, next));
        const indexed = new Map(available.map(item => [targetKey(item), item]));
        for (const target of next) {
          const item = indexed.get(targetKey(target));
          if (item?.published_at === target.published_at) {
            result.push(item);
          }
        }
      }
    }
    if (result.length < limit) {
      const remaining = limit - result.length;
      result.push(...await this.chronologicalEntries(sources, remaining, index >= 0 ? undefined : input.after, rank.items));
    }
    return { entries: result.slice(0, limit), rank };
  }

  async list(input: Input, viewerId: string, owners: string[] | null) {
    const asOf = input.asOf ?? clock();
    let snapshot = input.snapshot;
    const freeze = async (items: FeedRankRef[]) => {
      snapshot ??= await this.snapshots.freeze(viewerId, asOf, items);
      return snapshot;
    };
    return this.catalog.withStableAuthorVisibility(async () => {
      let current = { ...input, asOf, snapshot };
      for (;;) {
        const { page, continuation } = await this.page(current, viewerId, owners, freeze);
        if (page) {
          return page;
        }
        current = { ...current, ...continuation };
      }
    });
  }

  private async page(
    input: Input & { asOf: string }, viewerId: string, owners: string[] | null, freeze: (items: FeedRankRef[]) => Promise<string>,
  ) {
    const { asOf } = input;
    const { entries, rank } = await this.orderedEntries(input, viewerId, owners, asOf);
    const selected = entries.slice(0, input.limit);
    const posts = selected.flatMap(entry => entry.kind === 'post' ? [entry.item] : []);
    const trips = selected.flatMap(entry => entry.kind === 'trip' ? [entry.item] : []);
    const progressIds = ids(selected, 'progress');
    const next = entries.length > input.limit ? selected.at(-1) : undefined;
    const [organizers, metrics, hydrated, snapshot] = await Promise.all([
      this.identity.publicOrganizers([...new Set(posts.map(post => post.author_id))]),
      this.engagement.metrics(viewerId, selected.map(({ kind, id }) => ({ kind, id }))),
      Promise.all(trips.map(({ candidate, organizer }) => this.catalog.hydrateFeedTrip(candidate, organizer))),
      next && rank ? rank.id ?? freeze(rank.items) : undefined,
    ]);
    const [currentPosts, confirmedTrips, currentProgress] = await Promise.all([
      posts.length
        ? this.content.posts(viewerId, {
            audience: input.authorId ? 'profile' : input.audience,
            authorId: input.authorId,
            asOf,
            includeIds: posts.map(post => post.id),
          })
        : [],
      trips.length ? this.catalog.confirmFeedTrips(trips.map(trip => trip.candidate)) : new Set<string>(),
      progressIds.length
        ? this.progress.list(viewerId, {
            owners: [...new Set(selected.flatMap(entry => entry.kind === 'progress' ? [entry.item.organizer.id] : []))],
            scope: input.authorId ? 'profile' : input.audience,
            asOf,
            includeIds: progressIds,
            limit: progressIds.length,
          })
        : [],
    ]);
    const visiblePosts = new Map(currentPosts.map(post => [post.id, post]));
    const visibleTrips = new Map(hydrated.filter(trip => confirmedTrips.has(trip.id)).map(trip => [trip.id, trip]));
    const visibleProgress = new Map(currentProgress.map(entry => [entry.id, entry]));
    const confirmed = selected.map((entry) => {
      if (entry.kind === 'trip') {
        return visibleTrips.get(entry.id);
      }
      if (entry.kind === 'progress') {
        return visibleProgress.get(entry.id);
      }
      const post = visiblePosts.get(entry.id);
      if (post) {
        const { author_id, ...item } = post;
        const organizer = organizers.get(author_id);
        return organizer ? { ...item, organizer } : undefined;
      }
    });
    const items = confirmed.flatMap(item => item ? [{ ...item, metrics: metrics.get(targetKey(item)) ?? zeroMetrics }] : []);
    const lastVisible = items.at(-1);
    if (next && !lastVisible) {
      const { id, published_at } = next;
      return { continuation: { after: { id, published_at }, asOf, snapshot } };
    }
    return { page: {
      items,
      next_cursor: next && lastVisible ? input.encode(lastVisible, snapshot, asOf) : null,
    } };
  }
}
