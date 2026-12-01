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
  publicOrganizerRatings,
  unratedOrganizer,
} from './public-organizer-ratings.js';

function directoryInput(query: unknown) {
  const { kind = 'all', q = '', cursor, limit = '24' } = fields(query, ['kind', 'q', 'cursor', 'limit']);
  if ((kind !== 'all' && kind !== 'friends') || typeof q !== 'string' || q.length > 100
    || typeof limit !== 'string' || !/^(?:[1-9]|[1-4]\d|50)$/.test(limit)) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return {
    kind,
    q: q.trim(),
    cursor: cursor === undefined ? undefined : travelUuid(cursor),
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

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async list(@Req() request: NodeRequest, @Query() query: unknown) {
    const token = requireSession(request);
    const viewerId = await this.identity.authenticate(token);
    const { kind, q, cursor, limit } = directoryInput(query);
    await this.identity.markSessionActive(token);
    const owners = kind === 'friends' ? await this.friendships.activeFriendIds(viewerId) : null;
    const people = await this.identity.findTravelers(viewerId, q, owners, cursor, limit + 1);
    const users = people.slice(0, limit);
    const ids = users.map(user => user.id);
    const ratings = await publicOrganizerRatings(this.catalog, this.social, ids);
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
        rating: ratings.get(user.id) ?? unratedOrganizer,
      }];
    });
    return { viewer_id: viewerId, items, next_cursor: people.length > limit ? users.at(-1)!.id : null };
  }
}
