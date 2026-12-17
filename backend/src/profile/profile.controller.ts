import {
  Controller,
  Get,
  Header,
  Inject,
  Param,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import type {
  NodeRequest,
  NodeResponse,
} from '@nestjs/platform-node';
import { GeoPublicationService } from '../geo/publication/geo-publication.service.js';
import { uuid } from '../identity/identity-input.js';
import { requireSession } from '../identity/identity-session.js';
import { IDENTITY_SETTINGS } from '../identity/identity.config.js';
import type { IdentitySettings } from '../identity/identity.config.js';
import { IdentityService } from '../identity/identity.service.js';
import { CatalogService } from '../publication/catalog.service.js';
import { FeedProgress } from '../publication/feed-progress.js';
import { ProfileSocial } from '../social/profile-social.js';
import { ProfileTrips } from '../travel/profile-trips.js';

import { travelActor } from '../travel/travel-command-context.js';
import { CompletionProgressShadow } from './completion-progress-shadow.js';
import { ProfilePlaceExpert } from './profile-place-expert.js';
import { ProfilePoiFavorite } from './profile-poi-favorite.js';
import { ProfilePoiGuide } from './profile-poi-guide.js';

@Controller()
export class ProfileController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(ProfileTrips) private readonly trips: ProfileTrips,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(GeoPublicationService) private readonly geo: GeoPublicationService,
    @Inject(ProfileSocial) private readonly social: ProfileSocial,
    @Inject(FeedProgress) private readonly milestones: FeedProgress,
    @Inject(IDENTITY_SETTINGS) private readonly identitySettings: IdentitySettings,
    @Inject(CompletionProgressShadow) private readonly completionShadow: CompletionProgressShadow,
    @Inject(ProfilePlaceExpert) private readonly placeExpert: ProfilePlaceExpert,
    @Inject(ProfilePoiFavorite) private readonly poiFavorite: ProfilePoiFavorite,
    @Inject(ProfilePoiGuide) private readonly poiGuide: ProfilePoiGuide,
  ) {}

  @Get('trips/:id/completion')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async completion(@Req() request: NodeRequest, @Param('id') rawId: string) {
    const token = requireSession(request);
    const viewer_id = await this.identity.authenticate(token);
    const state = await this.trips.completionState(viewer_id, uuid(rawId).toLowerCase());
    await this.identity.authenticate(token);
    return { viewer_id, state };
  }

  @Put('trips/:id/completion')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async confirmCompletion(
    @Req() request: NodeRequest,
    @Param('id') rawId: string,
    @Res({ passthrough: true }) response: NodeResponse,
  ) {
    const actor = await travelActor(request, this.identity, this.identitySettings.browserOrigin);
    const requestId = response.getHeader('x-request-id');
    await this.trips.confirmCompletion(actor, uuid(rawId).toLowerCase(), typeof requestId === 'string' ? requestId : undefined);
    return { viewer_id: actor.userId, state: 'confirmed' as const };
  }

  @Get('me/overview')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async overview(@Req() request: NodeRequest) {
    const token = requireSession(request);
    const userId = await this.identity.authenticate(token);
    const [summary, poi_expert_progress, poi_favorite_progress, poi_guide_progress] = await Promise.all([
      this.ownOverview(userId),
      this.placeExpert.ownProgress(userId),
      this.poiFavorite.ownProgress(userId),
      this.poiGuide.ownProgress(userId),
      this.identity.markSessionActive(token),
    ]);
    await this.identity.authenticate(token);
    return {
      viewer_id: userId,
      ...summary,
      poi_expert_progress,
      poi_favorite_progress,
      poi_guide_progress,
    };
  }

  private async ownOverview(userId: string) {
    const [own, joined] = await Promise.all([this.trips.ownFacts(userId), this.catalog.joinedTripCounts(userId)]);
    this.completionShadow.observe(userId, own.completions);
    const cartography = await this.geo.countMappedTrips(own.routes);
    const summary = await this.social.overview(userId, { ...own.completions, cartography });
    return {
      trips: {
        ...own.stats,
        planned: own.stats.planned + joined.planned,
        in_progress: own.stats.in_progress + joined.in_progress,
        completed: own.stats.completed + joined.completed,
      },
      ...summary,
    };
  }

  @Get('users/:id/overview')
  @Header('Cache-Control', 'no-store')
  async publicOverview(@Param('id') id: string) {
    return (await this.visitorView(uuid(id).toLowerCase())).overview;
  }

  @Get('me/visiting/:id')
  @Header('Cache-Control', 'private, no-store')
  @Header('Vary', 'Cookie')
  async visiting(@Param('id') id: string, @Req() request: NodeRequest) {
    const userId = uuid(id).toLowerCase();
    const token = requireSession(request);
    const viewerId = await this.identity.authenticate(token);
    await this.identity.markSessionActive(token);
    const result = viewerId === userId
      ? { overview: await this.ownOverview(userId), profile: (await this.identity.getVisitingProfile(userId, 'owner')).profile }
      : await this.visitorView(userId, viewerId);
    await this.identity.authenticate(token);
    return { viewer_id: viewerId, ...result };
  }

  private async visitorView(userId: string, viewerId?: string) {
    await this.identity.getPublicProfile(userId);
    const [{ trips, progress, visibleIds }, travel] = await Promise.all([
      this.catalog.publicProfileFacts(userId),
      this.milestones.publicTravelCount(userId),
    ]);
    const summary = await this.social.publicOverview(userId, visibleIds, { ...progress, travel });
    const active = viewerId ? await this.identity.activeTravelers([userId]) : undefined;
    const initialAccess = await this.visitingAccess(userId, viewerId);
    const observed = initialAccess.achievements ? await this.placeExpert.publicGrade(userId) : undefined;
    const access = initialAccess.achievements ? await this.visitingAccess(userId, viewerId) : initialAccess;
    const poiExpert = access.achievements && observed && await this.placeExpert.confirmsPublicGrade(userId, observed.sourceVersion)
      ? observed.value
      : undefined;
    const presence = active ? active.has(userId) ? 'online' : 'offline' : undefined;
    return {
      profile: access.profile,
      presence,
      overview: {
        trips: access.trips ? trips : null,
        rating: summary.rating,
        level: access.achievements ? summary.level : null,
        achievements: access.achievements ? summary.achievements : null,
        ...(poiExpert ? { poi_expert: poiExpert } : {}),
      },
    };
  }

  private async visitingAccess(userId: string, viewerId?: string) {
    const friend = viewerId && await this.social.areFriends(userId, viewerId);
    const access = await this.identity.getVisitingProfile(userId, friend ? 'friends' : 'public');
    if (friend && !await this.social.areFriends(userId, viewerId)) {
      return this.identity.getVisitingProfile(userId, 'public');
    }
    return access;
  }
}
