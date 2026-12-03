import {
  Controller,
  Get,
  Header,
  Inject,
  Query,
  Req,
} from '@nestjs/common';
import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { requireSession } from '../identity/identity-session.js';
import { IdentityService } from '../identity/identity.service.js';
import { CatalogService } from '../publication/catalog.service.js';
import { SocialFriendships } from '../social/friendships.js';
import { ProfileSocial } from '../social/profile-social.js';
import {
  fields,
  travelUuid,
} from '../travel/travel-input.js';
import {
  organizerRatingCursor,
  organizerRatingRanks,
} from './organizer-rating-order.js';
import {
  organizerRating,
  publicOrganizerRatingTotals,
} from './public-organizer-ratings.js';

function directoryInput(query: unknown) {
  const { kind = 'all', q = '', cursor, limit = '24', sort = 'recent' } = fields(query, ['kind', 'q', 'cursor', 'limit', 'sort']);
  if ((kind !== 'all' && kind !== 'friends') || typeof q !== 'string' || q.length > 100
    || (sort !== 'recent' && sort !== 'rating') || (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 256))
    || typeof limit !== 'string' || !/^(?:[1-9]|[1-4]\d|50)$/.test(limit)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    kind,
    q: q.trim(),
    sort,
    cursor: sort === 'recent' && cursor !== undefined ? travelUuid(cursor) : cursor,
    limit: Number(limit),
  } as const;
}

@Controller('feed/people')
export class FeedPeopleController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(SocialFriendships) private readonly friendships: SocialFriendships,
    @Inject(ProfileSocial) private readonly social: ProfileSocial,
    @Inject(CatalogService) private readonly catalog: CatalogService,
  ) {}

  private async rankedPage(viewerId: string, kind: 'all' | 'friends', q: string, owners: string[] | null, cursor: string | undefined, limit: number) {
    const position = organizerRatingCursor(viewerId, kind, q, cursor);
    const eligible = owners && new Set(owners);
    const rated = await this.social.ratedOrganizerIds();
    const candidates = await this.identity.matchingTravelerIds(viewerId, q, eligible ? rated.filter(id => eligible.has(id)) : rated);
    const ratings = await publicOrganizerRatingTotals(this.catalog, this.social, candidates);
    const { after, encode } = position(owners, ratings);
    const people = await this.identity.findTravelers(viewerId, q, owners, after, limit, organizerRatingRanks(ratings));
    return { people, ratings, encode };
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async list(@Req() request: NodeRequest, @Query() query: unknown) {
    const token = requireSession(request);
    const viewerId = await this.identity.authenticate(token);
    const { kind, q, cursor, limit, sort } = directoryInput(query);
    await this.identity.markSessionActive(token);
    const owners = kind === 'friends' ? await this.friendships.activeFriendIds(viewerId) : null;
    const ranked = sort === 'rating' ? await this.rankedPage(viewerId, kind, q, owners, cursor, limit + 1) : undefined;
    const people = ranked?.people ?? await this.identity.findTravelers(viewerId, q, owners, cursor, limit + 1);
    const users = people.slice(0, limit);
    const ids = users.map(user => user.id);
    const ratings = ranked?.ratings ?? await publicOrganizerRatingTotals(this.catalog, this.social, ids);
    const states = ids.length ? await this.friendships.states(viewerId, ids) : new Map();
    const matches = await this.identity.activeTravelers(ids.filter(id => states.get(id) === 'friends'));
    const current = ids.length ? await this.friendships.states(viewerId, ids) : states;
    await this.identity.authenticate(token);
    const items = users.flatMap((user) => {
      const state = current.get(user.id) ?? 'none';
      if (kind === 'friends' && state !== 'friends') {
        return [];
      }
      const presence = state === 'friends' && states.get(user.id) === 'friends' ? (matches.has(user.id) ? 'online' : 'offline') : undefined;
      return [{
        user,
        state,
        presence,
        rating: organizerRating(ratings.get(user.id)),
      }];
    });
    const last = users.at(-1);
    const next_cursor = last && people.length > limit ? ranked?.encode(last.id) ?? last.id : null;
    return { viewer_id: viewerId, items, next_cursor };
  }
}
