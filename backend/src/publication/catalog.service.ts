import {
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { Organizations } from '../commerce/organizations.js';
import { PublishedDepartureOffers } from '../commerce/published-departure-offers.js';
import type { PublicPaidOffer } from '../contracts/paid-departure-offer.js';
import { GeoPublicationService } from '../geo/publication/geo-publication.service.js';
import type { GeoManifest } from '../geo/publication/geo-publication.service.js';
import { BffProblem } from '../http/bff-problem.js';
import { IdentityService } from '../identity/identity.service.js';
import type { PublicOrganizer } from '../identity/identity.service.js';
import { AccountTrips } from '../travel/account-trips.js';
import type { AccountTripFilter } from '../travel/account-trips.js';
import { PublicCatalog } from '../travel/public-catalog.js';
import type {
  Candidate,
  FeedCandidate,
  TravelFeedQuery,
} from '../travel/public-catalog.js';
import type { AdmissionMode } from '../travel/travel-input.js';
import type { TravelEditor } from '../travel/travel.service.js';
import { CheckoutTravelCatalog } from './checkout-travel-catalog.js';
import type { RosterAction } from '../travel/trip-applications.js';
import { TripApplications } from '../travel/trip-applications.js';
import { TripInvitations } from '../travel/trip-invitations.js';
import type {
  catalogInput,
  routeGeometryInput,
  routeReadInput,
} from './publication-input.js';
import { LOCAL_CHECKOUT_ENABLED } from './local-checkout-config.js';

function accountFields({ tripId, publication_id, cover_id, snapshot, confirmed_participants, current_lifecycle }: Candidate, organizer: PublicOrganizer | null) {
  return {
    trip_id: tripId,
    publication_id,
    cover_id,
    organizer,
    title: snapshot.title,
    description: snapshot.description ?? '',
    start_date: snapshot.start_date,
    end_date: snapshot.end_date,
    day_count: snapshot.days.length,
    free_capacity: current_lifecycle === 'cancelled' ? null : snapshot.free_capacity,
    difficulty: snapshot.difficulty,
    trip_type: snapshot.trip_type,
    lifecycle: current_lifecycle,
    confirmed_participants,
  };
}

function fields(candidate: Candidate, organizer: PublicOrganizer | null, organization?: { id: string; name: string }) {
  return {
    ...accountFields(candidate, organizer),
    ...(organization ? { organization } : {}),
    applications_open: candidate.applications_open,
    admission_mode: candidate.snapshot.admission_mode ?? 'request',
  };
}

function feedCard(candidate: FeedCandidate, organizer: PublicOrganizer) {
  const { title, start_date, end_date, difficulty, trip_type } = candidate.snapshot;
  return {
    id: candidate.entry_id,
    kind: 'trip' as const,
    audience: 'world' as const,
    published_at: candidate.published_at,
    text: '',
    organizer,
    trip: {
      trip_id: candidate.tripId,
      publication_id: candidate.publication_id,
      title,
      start_date,
      end_date,
      difficulty,
      trip_type,
      confirmed_participants: candidate.confirmed_participants,
      cover_id: candidate.cover_id,
      completed: candidate.completed,
    },
  };
}

function manifest({ tripId, operationId, routes, poiIds }: Candidate) {
  return {
    tripId,
    operationId,
    routes,
    poiIds,
  };
}

function matches(candidate: Candidate, row: { publication_id: string; access_generation: string; ownerId: string }) {
  return candidate.publication_id === row.publication_id && candidate.access_generation === row.access_generation
    && candidate.ownerId === row.ownerId;
}

type CatalogInput = ReturnType<typeof catalogInput>;
type Summary = ReturnType<typeof fields> & { route_count: number; total_distance_m: number; distance_m?: number; start: { lon: number; lat: number }; paid_offer?: PublicPaidOffer };
type TripGeoDetail = NonNullable<Awaited<ReturnType<GeoPublicationService['read']>>>;
type RouteContext = ReturnType<typeof routeReadInput> & { route_id: string };
type GeometryRequest = ReturnType<typeof routeGeometryInput>['request'];

function tripDays<Day, Details extends object>(candidate: Candidate, days: Day[], routeFields: (day: Day) => Details) {
  if (days.length !== candidate.snapshot.days.length) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  return days.map((day, index) => {
    const { position, local_date, description } = candidate.snapshot.days[index]!;
    return {
      position,
      local_date,
      description,
      ...routeFields(day),
    };
  });
}

function fullRouteFields({ lines, legs }: TripGeoDetail['days'][number]) {
  return { lines, legs };
}

@Injectable()
export class CatalogService {
  constructor(
    @Inject(PublicCatalog) private readonly travel: PublicCatalog,
    @Inject(GeoPublicationService) private readonly geo: GeoPublicationService,
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(TripApplications) private readonly applications: TripApplications,
    @Inject(TripInvitations) private readonly invitations: TripInvitations,
    @Inject(AccountTrips) private readonly account: AccountTrips,
    @Inject(PublishedDepartureOffers) private readonly departureOffers: PublishedDepartureOffers,
    @Inject(Organizations) private readonly organizations: Organizations,
    @Inject(LOCAL_CHECKOUT_ENABLED) private readonly checkoutEnabled: boolean,
    @Optional() @Inject(CheckoutTravelCatalog) private readonly checkoutTravel?: CheckoutTravelCatalog,
  ) {}

  async checkoutVisible(tripId: string, publicationId: string, offerRevisionId: string, buyerId: string) {
    if (!this.checkoutTravel) {
      return false;
    }
    try {
      await this.readCurrent(tripId, async (candidate) => {
        if (candidate.publication_id !== publicationId || candidate.operationId !== offerRevisionId
          || !candidate.organization_id || candidate.current_lifecycle !== 'planned' || candidate.ownerId === buyerId) {
          return null;
        }
        const [summary] = await this.geo.readSummaries([manifest(candidate)]);
        return summary ?? null;
      }, undefined, this.checkoutTravel);
      return true;
    }
    catch (error) {
      if (error instanceof BffProblem && error.code === 'NOT_FOUND') {
        return false;
      }
      throw error;
    }
  }

  private offersFor(candidates: Candidate[]) {
    return this.departureOffers.publicOffers(this.checkoutEnabled
      ? candidates.flatMap(candidate => candidate.organization_id
          ? [{
              trip_id: candidate.tripId,
              publication_id: candidate.publication_id,
              offer_revision_id: candidate.operationId,
              organization_id: candidate.organization_id,
            }]
          : [])
      : []);
  }

  private organizationCards(candidates: Candidate[], required = false) {
    const ids = new Set(candidates.flatMap(candidate => candidate.organization_id ? [candidate.organization_id] : []));
    const lookup = this.organizations.publicNames([...ids]);
    return required ? lookup : lookup.catch(() => new Map<string, { id: string; name: string }>());
  }

  private offerField(candidate: Candidate, offers: Map<string, PublicPaidOffer>) {
    const offer = offers.get(candidate.publication_id);
    return offer ? { paid_offer: candidate.current_lifecycle === 'planned' ? offer : { ...offer, sales_state: 'closed' as const } } : {};
  }

  filterOptions() {
    return this.travel.filterOptions();
  }

  async organizationHasPublicDeparture(organizationId: string) {
    const size = 32;
    let after: string | null = null;
    do {
      const { candidates, visible } = await this.visibleCandidates(
        () => this.travel.organizationCandidates(organizationId, null, after, size),
        { skipOrganizerProfiles: true },
      );
      if (visible.length) {
        return true;
      }
      after = candidates.length === size ? candidates.at(-1)!.tripId : null;
    } while (after);
    return false;
  }

  async organizationVisibleTripIds(organizationId: string, refs: readonly { trip_id: string; publication_id: string }[]) {
    const publications = new Map<string, Set<string>>();
    for (const { trip_id, publication_id } of refs) {
      const selected = publications.get(trip_id) ?? new Set<string>();
      selected.add(publication_id);
      publications.set(trip_id, selected);
    }
    const ids = [...publications.keys()];
    const visibleIds = new Set<string>();
    for (let offset = 0; offset < ids.length; offset += 32) {
      const batch = ids.slice(offset, offset + 32);
      const { visible } = await this.visibleCandidates(async () => {
        const candidates = await this.travel.organizationCandidates(organizationId, batch, null, batch.length);
        return candidates.filter(candidate => publications.get(candidate.tripId)?.has(candidate.publication_id));
      }, { skipOrganizerProfiles: true });
      for (const { candidate } of visible) {
        visibleIds.add(candidate.tripId);
      }
    }
    return visibleIds;
  }

  apply(tripId: string, applicant: TravelEditor, mode: AdmissionMode) {
    return this.applyParticipation(() => this.travel.candidate(tripId), applicant, mode);
  }

  acceptInvitation(invitationId: string, applicant: TravelEditor, mode: AdmissionMode) {
    return this.applyParticipation(() => this.travel.invitation(invitationId, null), applicant, mode, invitationId);
  }

  private async applyParticipation(load: () => Promise<Candidate | undefined>, applicant: TravelEditor, mode: AdmissionMode, invitationId?: string) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const candidate = await load();
      if (!candidate) {
        throw new BffProblem('NOT_FOUND');
      }
      const status = await this.applications.submit(candidate, applicant, mode, async () => {
        const [summary] = await this.geo.readSummaries([manifest(candidate)]);
        if (!summary) {
          throw new BffProblem('NOT_FOUND');
        }
      }, invitationId);
      if (status) {
        return { status };
      }
    }
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  async invitationForOwner(tripId: string, userId: string) {
    const state = await this.invitations.ownerState(tripId, userId);
    return { ...state, viewer_id: userId, can_create: state.can_create && await this.visibleRoute(tripId) };
  }

  async createInvitation(tripId: string, editor: TravelEditor, key: string) {
    const candidate = await this.travel.candidate(tripId);
    const state = await this.invitations.create(tripId, editor, key, async (publicationId) => {
      if (!candidate || candidate.publication_id !== publicationId) {
        return false;
      }
      const [summary] = await this.geo.readSummaries([manifest(candidate)]);
      return !!summary;
    });
    return { ...state, viewer_id: editor.userId };
  }

  revokeInvitation(tripId: string, invitationId: string, editor: TravelEditor) {
    return this.invitations.revoke(tripId, invitationId, editor);
  }

  async invitation(invitationId: string, viewerId: string | null) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const candidate = await this.travel.invitation(invitationId, viewerId);
      if (!candidate) {
        throw new BffProblem('NOT_FOUND');
      }
      const [summary] = await this.geo.readSummaries([manifest(candidate)]);
      const organizer = summary ? (await this.identity.publicOrganizers([candidate.ownerId])).get(candidate.ownerId) ?? null : null;
      const current = await this.travel.invitation(invitationId, viewerId);
      if (!current) {
        throw new BffProblem('NOT_FOUND');
      }
      if (!matches(candidate, current)) {
        continue;
      }
      if (!summary) {
        throw new BffProblem('NOT_FOUND');
      }
      const capacity = current.snapshot.free_capacity;
      return {
        trip_id: current.tripId,
        title: current.snapshot.title,
        start_date: current.snapshot.start_date,
        end_date: current.snapshot.end_date,
        ...(current.meeting ? { meeting: current.meeting } : {}),
        cover_id: current.cover_id,
        trip_type: current.snapshot.trip_type,
        organizer,
        available_seats: capacity === null ? null : Math.max(0, capacity - current.confirmed_participants),
        admission_mode: current.snapshot.admission_mode ?? 'request',
        viewer_id: viewerId,
        participation_status: current.participation_status,
      };
    }
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  async roster(tripId: string, userId: string) {
    const roster = await this.applications.roster(userId, tripId);
    const profiles = await this.identity.publicOrganizers([...new Set(roster.items.map(item => item.user_id))]);
    const can_accept = roster.can_accept && await this.visibleRoute(tripId);
    return {
      ...roster,
      viewer_id: userId,
      can_accept,
      items: roster.items.map(item => ({ ...item, profile: profiles.get(item.user_id) ?? null })),
    };
  }

  async decideRoster(tripId: string, editor: TravelEditor, entryId: string, action: RosterAction) {
    const candidate = action === 'accept' ? await this.travel.candidate(tripId) : null;
    return this.applications.decide(editor, tripId, entryId, action, async (publicationId, generation) => {
      if (!candidate || candidate.publication_id !== publicationId || candidate.access_generation !== generation) {
        throw new BffProblem('TRIP_APPLICATION_UNAVAILABLE');
      }
      const [summary] = await this.geo.readSummaries([manifest(candidate)]);
      if (!summary) {
        throw new BffProblem('TRIP_APPLICATION_UNAVAILABLE');
      }
    });
  }

  private async visibleRoute(tripId: string) {
    const candidate = await this.travel.candidate(tripId);
    if (!candidate) {
      return false;
    }
    const [summary] = await this.geo.readSummaries([manifest(candidate)]);
    return !!summary;
  }

  async participation(userId: string, tripIds: string[]) {
    const candidates = await this.travel.participationForViewer(userId, tripIds);
    const trip_ids: string[] = [];
    const joined_trip_ids: string[] = [];
    const owned_trip_ids: string[] = [];
    const saved_trip_ids: string[] = [];
    const result = {
      trip_ids,
      joined_trip_ids,
      owned_trip_ids,
      saved_trip_ids,
    };
    if (!candidates.length) {
      return result;
    }
    const summaries = await this.geo.readSummaries(candidates.map(manifest));
    const confirmed = await this.travel.confirm(candidates);
    for (const [index, candidate] of candidates.entries()) {
      const current = confirmed.get(candidate.tripId);
      if (summaries[index] && current && matches(candidate, current)) {
        if (candidate.pending && current.current_lifecycle !== 'cancelled') {
          trip_ids.push(candidate.tripId);
        }
        if (candidate.joined && current.current_lifecycle !== 'cancelled') {
          joined_trip_ids.push(candidate.tripId);
        }
        if (candidate.ownerId === userId) {
          owned_trip_ids.push(candidate.tripId);
        }
        else if (candidate.saved) {
          saved_trip_ids.push(candidate.tripId);
        }
      }
    }
    return result;
  }

  async cover(id: string, coverId: string) {
    return this.geo.withStablePoiAuthorVisibility(() => this.readCover(id, coverId));
  }

  withStableAuthorVisibility<T>(read: () => Promise<T>): Promise<T> {
    return this.geo.withStablePoiAuthorVisibility(read);
  }

  private async readCover(id: string, coverId: string) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const candidate = await this.travel.candidate(id);
      if (!candidate || candidate.cover_id !== coverId) {
        throw new BffProblem('NOT_FOUND');
      }
      const [summary] = await this.geo.readSummaries([manifest(candidate)]);
      if (!summary) {
        throw new BffProblem('NOT_FOUND');
      }
      const image = await this.travel.cover(candidate, coverId);
      if (image) {
        return image;
      }
    }
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  private readCurrent<T extends object>(
    id: string, read: (candidate: Candidate) => Promise<T | null>, context?: RouteContext, travel = this.travel,
  ) {
    return this.geo.withStablePoiAuthorVisibility(() => this.readCurrentCandidate(id, read, context, travel));
  }

  private async readCurrentCandidate<T extends object>(
    id: string, read: (candidate: Candidate) => Promise<T | null>, context?: RouteContext, travel = this.travel,
  ) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const candidate = await travel.candidate(id);
      if (!candidate || (context && (candidate.publication_id !== context.publication_id
        || !candidate.routes.some(route => route.route_id === context.route_id && route.route_revision_id === context.route_revision_id)))) {
        throw new BffProblem('NOT_FOUND');
      }
      let result: T | null = null;
      let readIssue: BffProblem | undefined;
      try {
        result = await read(candidate);
      }
      catch (error) {
        if (!(error instanceof BffProblem) || error.code !== 'DEPENDENCY_UNAVAILABLE') {
          throw error;
        }
        readIssue = error;
      }
      const current = (await travel.confirm([candidate])).get(id);
      if (!current || (context && current.publication_id !== context.publication_id)) {
        throw new BffProblem('NOT_FOUND');
      }
      if (!matches(candidate, current) || candidate.current_lifecycle !== current.current_lifecycle) {
        continue;
      }
      if (readIssue) {
        throw readIssue;
      }
      if (!result) {
        throw new BffProblem('NOT_FOUND');
      }
      return result;
    }
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  private async detailFields(candidate: Candidate, geo: Pick<TripGeoDetail, 'start' | 'route_count' | 'total_distance_m' | 'pois'>) {
    const [organizers, organizations] = await Promise.all([
      this.identity.publicOrganizers([candidate.ownerId]),
      this.organizationCards([candidate]),
    ]);
    const organization = candidate.organization_id ? organizations.get(candidate.organization_id) : undefined;
    return {
      ...fields(candidate, organizers.get(candidate.ownerId) ?? null, organization),
      ...this.offerField(candidate, await this.offersFor([candidate])),
      ...(candidate.organization_id ? { organization_id: candidate.organization_id } : {}),
      ...(candidate.meeting ? { meeting: candidate.meeting } : {}),
      equipment: candidate.snapshot.equipment ?? [],
      start: geo.start,
      route_count: geo.route_count,
      total_distance_m: geo.total_distance_m,
      pois: geo.pois,
    };
  }

  detail(id: string) {
    return this.readCurrent(id, async (candidate) => {
      const geo = await this.geo.read(manifest(candidate));
      if (!geo) {
        return null;
      }
      const fields = await this.detailFields(candidate, geo);
      return { ...fields, days: tripDays(candidate, geo.days, fullRouteFields) };
    });
  }

  private async tripReviewsVisible(candidate: Candidate) {
    if (candidate.organization_id) {
      return false;
    }
    const [geo, people] = await Promise.all([
      this.geo.readSummaries([manifest(candidate)]),
      this.identity.publicOrganizers([candidate.ownerId]),
    ]);
    return Boolean(geo[0] && people.has(candidate.ownerId));
  }

  withTripReviewContext<T>(tripId: string, operate: (visible: () => Promise<boolean>, organizerId: string | undefined) => Promise<T>) {
    return this.travel.withTripReviewContext(tripId, candidate =>
      operate(async () => Boolean(candidate && await this.tripReviewsVisible(candidate)), candidate?.ownerId));
  }

  async tripReviewTitle(tripId: string) {
    try {
      return await this.readCurrent(tripId, async candidate =>
        candidate.current_lifecycle === 'completed' && await this.tripReviewsVisible(candidate)
          ? { title: candidate.snapshot.title }
          : null);
    }
    catch (error) {
      if (error instanceof BffProblem && error.code === 'NOT_FOUND') {
        return null;
      }
      throw error;
    }
  }

  readTripReviews<T extends object>(tripId: string, reviewerId: string | null, read: () => Promise<T>) {
    return this.readCurrent(tripId, async (candidate) => {
      const data = await read();
      const participant = reviewerId && reviewerId !== candidate.ownerId && candidate.current_lifecycle === 'completed'
        ? (await this.travel.confirm([candidate], reviewerId)).get(tripId)
        : undefined;
      if (!await this.tripReviewsVisible(candidate)) {
        return null;
      }
      return { data, organizerId: candidate.ownerId, canReview: participant?.current_lifecycle === 'completed' && matches(candidate, participant) };
    });
  }

  async submitTripReview<T>(tripId: string, editor: TravelEditor, save: (confirmWrite: () => Promise<void>) => Promise<T>): Promise<T> {
    const candidate = await this.travel.candidate(tripId);
    if (!candidate) {
      throw new BffProblem('NOT_FOUND');
    }
    const confirmWrite = async () => {
      if (!await this.tripReviewsVisible(candidate)) {
        throw new BffProblem('NOT_FOUND');
      }
      await editor.confirmSession();
    };
    return this.travel.withReviewAccess(candidate, editor.userId, async () => {
      await confirmWrite();
      return save(confirmWrite);
    });
  }

  routeView(id: string) {
    return this.readCurrent(id, async (candidate) => {
      const geo = await this.geo.readRouteView(manifest(candidate));
      if (!geo) {
        return null;
      }
      const trip = await this.detailFields(candidate, geo);
      if (geo.mode === 'complete') {
        return { mode: geo.mode, trip: { ...trip, days: tripDays(candidate, geo.days, fullRouteFields) } };
      }
      const days = tripDays(candidate, geo.days, ({ route_id, route_revision_id, bounds, start, finish, overview }) => ({
        route_id,
        route_revision_id,
        bounds,
        start,
        finish,
        overview,
      }));
      return { mode: geo.mode, trip: { ...trip, days } };
    });
  }

  private readPinnedRoute<T extends object>(id: string, context: RouteContext, read: (scope: GeoManifest) => Promise<T | null>) {
    return this.readCurrent(id, async (candidate) => {
      const data = await read(manifest(candidate));
      return data && { ...data, ...context };
    }, context);
  }

  routeScheme(id: string, context: RouteContext) {
    return this.readPinnedRoute(id, context, scope => this.geo.readRouteScheme(scope, context.route_id, context.route_revision_id));
  }

  routeGeometry(id: string, context: RouteContext, request: GeometryRequest) {
    return this.readPinnedRoute(id, context, scope => this.geo.readRouteGeometry(scope, context.route_id, context.route_revision_id, request));
  }

  routeTrack(id: string, context: RouteContext, trackId: string) {
    return this.readPinnedRoute(id, context, scope => this.geo.readRouteTrack(scope, context.route_id, context.route_revision_id, trackId));
  }

  async favorite(userId: string, tripId: string) {
    if (!await this.account.isFavorite(userId, tripId)) {
      return false;
    }
    const { visible } = await this.visibleCandidates(async () => {
      const candidate = await this.travel.candidate(tripId);
      return candidate ? [candidate] : [];
    });
    return visible.length > 0;
  }

  async setFavorite(tripId: string, editor: TravelEditor, saved: boolean) {
    if (!saved) {
      return this.account.removeFavorite(editor, tripId);
    }
    const candidate = await this.travel.candidate(tripId);
    if (!candidate) {
      throw new BffProblem('NOT_FOUND');
    }
    return this.account.addFavorite(editor, candidate, async () => {
      const [summary] = await this.geo.readSummaries([manifest(candidate)]);
      if (!summary) {
        throw new BffProblem('NOT_FOUND');
      }
    });
  }

  async accountTrips(userId: string, input: AccountTripFilter) {
    const owned = input.collection === 'created' || input.collection === 'all'
      ? await this.account.created(userId, input)
      : [];
    const [organizers, summaries] = await Promise.all([
      this.identity.publicOrganizers(owned.length ? [userId] : []),
      this.geo.readOwnedSummaries(userId, owned),
    ]);
    const organizer = organizers.get(userId) ?? null;
    const items = owned.map(({ route_ids, ...item }) => {
      const summary = summaries.get(item.trip_id);
      return {
        ...item,
        route_count: route_ids.length,
        total_distance_m: route_ids.length ? summary?.total_distance_m ?? null : 0,
        trip_type: summary?.trip_type ?? null,
        is_owner: true,
        participation_status: null as 'pending' | 'joined' | null,
        organizer,
      };
    });
    if (input.collection !== 'created' && input.status !== 'draft' && input.status !== 'archived') {
      let after = input.cursor;
      const size = Math.max(16, input.limit + 1);
      let visibleCount = 0;
      do {
        const page = await this.visibleCandidates(() => this.account.candidates(userId, input, after, size));
        for (const { candidate, summary, organizer: foreignOrganizer } of page.visible) {
          items.push({
            ...accountFields(candidate, foreignOrganizer),
            route_count: summary.route_count,
            total_distance_m: summary.total_distance_m,
            is_owner: false,
            saved: candidate.saved,
            participation_status: candidate.participation_status,
            starting_soon: candidate.starting_soon,
            pending_count: 0,
            archived: false,
          });
          visibleCount++;
        }
        after = page.candidates.length === size ? page.candidates.at(-1)!.tripId : null;
      } while (after && visibleCount <= input.limit);
    }
    items.sort((a, b) => a.trip_id < b.trip_id ? -1 : a.trip_id > b.trip_id ? 1 : 0);
    const page = items.slice(0, input.limit);
    return { viewer_id: userId, items: page, next_cursor: items.length > input.limit ? page.at(-1)!.trip_id : null };
  }

  async joinedTripCounts(userId: string) {
    const counts = { planned: 0, in_progress: 0, completed: 0 };
    let cursor: string | null = null;
    const size = 100;
    do {
      const input: AccountTripFilter = {
        collection: 'joined',
        status: 'all',
        query: '',
        limit: size,
        cursor,
      };
      const page = await this.visibleCandidates(() => this.account.candidates(userId, input, cursor, size), { participantId: userId });
      for (const { candidate } of page.visible) {
        if (candidate.current_lifecycle !== 'cancelled') {
          counts[candidate.current_lifecycle]++;
        }
      }
      cursor = page.candidates.length === size ? page.candidates.at(-1)!.tripId : null;
    } while (cursor);
    return counts;
  }

  async publicProfileFacts(organizerId: string) {
    const trips = {
      created: 0,
      planned: 0,
      in_progress: 0,
      completed: 0,
      archived: 0,
    };
    const progress = { cartography: 0, organizing: 0, travel: 0 };
    const visibleIds: string[] = [];
    let cursor: string | null = null;
    const limit = 100;
    do {
      const page = await this.visibleCandidates(() => this.travel.organizerCandidates(organizerId, cursor, limit));
      for (const { candidate, summary } of page.visible) {
        visibleIds.push(candidate.tripId);
        trips.created++;
        if (candidate.current_lifecycle !== 'cancelled') {
          trips[candidate.current_lifecycle]++;
        }
        if (candidate.authored && summary.total_distance_m > 0) {
          progress.cartography++;
        }
        if (candidate.guided) {
          progress.organizing++;
        }
        if (candidate.finished) {
          progress.travel++;
        }
      }
      cursor = page.candidates.length === limit ? page.candidates.at(-1)!.tripId : null;
    } while (cursor);
    return { trips, progress, visibleIds };
  }

  private async visibleCandidates<T extends Candidate>(load: () => Promise<T[]>, options: {
    participantId?: string;
    participantEntry?: (candidate: T) => string;
    skipOrganizerProfiles?: boolean;
  } = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const candidates = await load();
      if (!candidates.length) {
        return { candidates, visible: [] };
      }
      const summaries = await this.geo.readSummaries(candidates.map(manifest));
      if (summaries.length !== candidates.length) {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      const owners = new Set(candidates.filter((_, index) => summaries[index]).map(item => item.ownerId));
      const organizers = options.participantId || options.skipOrganizerProfiles
        ? new Map<string, PublicOrganizer>()
        : await this.identity.publicOrganizers([...owners]);
      const confirmed = await this.travel.confirm(candidates, options.participantId, options.participantEntry
        ? candidates.map(options.participantEntry)
        : undefined);
      if (candidates.some((item) => {
        const current = confirmed.get(item.tripId);
        return current && (!matches(item, current) || item.current_lifecycle !== current.current_lifecycle);
      })) {
        continue;
      }
      const visible = candidates.flatMap((candidate, index) => {
        const summary = summaries[index];
        return summary && confirmed.has(candidate.tripId) ? [{ candidate, summary, organizer: organizers.get(candidate.ownerId) ?? null }] : [];
      });
      return { candidates, visible };
    }
    throw new BffProblem('DEPENDENCY_UNAVAILABLE');
  }

  async meetingReminderTrips(recipient: string, ids: string[]) {
    const { visible } = await this.visibleCandidates(
      () => this.travel.meetingReminderCandidates(recipient, ids),
      { participantId: recipient, participantEntry: candidate => candidate.participant_entry_id },
    );
    return visible.map(({ candidate }) => ({
      trip_id: candidate.tripId,
      trip_title: candidate.snapshot.title,
      lifecycle: candidate.current_lifecycle,
      participant_entry_id: candidate.participant_entry_id,
      meeting_at: candidate.meeting.at,
      meeting_timezone: candidate.meeting.timezone,
    }));
  }

  async participationConfirmationTrips(recipient: string, ids: string[]) {
    const { visible } = await this.visibleCandidates(
      () => this.travel.participationConfirmationCandidates(recipient, ids),
      { participantId: recipient, participantEntry: candidate => candidate.participant_entry_id },
    );
    return visible.map(({ candidate }) => ({
      trip_id: candidate.tripId,
      trip_title: candidate.snapshot.title,
      participant_entry_id: candidate.participant_entry_id,
    }));
  }

  async applicationDeclineTrips(recipient: string, ids: string[]) {
    const { visible } = await this.visibleCandidates(
      () => this.travel.applicationDeclineCandidates(recipient, ids),
      { skipOrganizerProfiles: true },
    );
    return visible.flatMap(({ candidate }) => candidate.application_ids.map(application_id => ({
      application_id,
      trip_id: candidate.tripId,
      trip_title: candidate.snapshot.title,
    })));
  }

  async participantRemovalTrips(recipient: string, ids: string[]) {
    const { visible } = await this.visibleCandidates(
      () => this.travel.participantRemovalCandidates(recipient, ids),
      { skipOrganizerProfiles: true },
    );
    return visible.flatMap(({ candidate }) => candidate.participant_entry_ids.map(participant_entry_id => ({
      participant_entry_id,
      trip_id: candidate.tripId,
      trip_title: candidate.snapshot.title,
    })));
  }

  async departureChangeTrips(ids: string[]) {
    const { visible } = await this.visibleCandidates(
      () => this.travel.departureChangeCandidates(ids),
      { skipOrganizerProfiles: true },
    );
    return visible.map(({ candidate }) => ({
      trip_id: candidate.tripId,
      publication_id: candidate.publication_id,
      access_generation: candidate.access_generation,
      lifecycle: candidate.current_lifecycle,
    }));
  }

  list(input: CatalogInput) {
    return this.geo.withStablePoiAuthorVisibility(() => this.listCurrentCandidates(input));
  }

  private async listCurrentCandidates(input: CatalogInput) {
    let after = input.after;
    const items: Summary[] = [];
    const seen = new Set<string>();
    const size = Math.max(16, input.limit + 1);
    do {
      const { candidates, visible } = await this.visibleCandidates(() => this.travel.candidates(input.filters, after, size));
      const [offers, organizations] = await Promise.all([
        this.offersFor(visible.map(item => item.candidate)),
        this.organizationCards(visible.map(item => item.candidate), Boolean(input.filters.organizationId)),
      ]);
      for (const { candidate, summary, organizer } of visible) {
        const organization = candidate.organization_id ? organizations.get(candidate.organization_id) : undefined;
        if (input.filters.organizationId && !organization) {
          continue;
        }
        const item = {
          ...fields(candidate, organizer, organization),
          ...summary,
          ...this.offerField(candidate, offers),
          ...(input.filters.near ? { distance_m: candidate.distance_m } : {}),
        };
        if (seen.has(item.trip_id)) {
          continue;
        }
        if (items.length === input.limit) {
          const last = items[items.length - 1]!;
          return { items, next_cursor: input.encode({ id: last.trip_id, distance: last.distance_m ?? 0 }) };
        }
        seen.add(item.trip_id);
        items.push(item);
      }
      const last = candidates.at(-1);
      after = last && candidates.length === size ? { id: last.tripId, distance: last.distance_m } : null;
    } while (after);
    return { items, next_cursor: null };
  }

  async ratableTrips(owners: string[]) {
    const items: { ownerId: string; tripId: string }[] = [];
    if (owners.length) {
      let after: string | null = null;
      do {
        const { candidates, visible } = await this.visibleCandidates(() => this.travel.ratingCandidates(owners, after, 32));
        items.push(...visible.map(({ candidate: { ownerId, tripId } }) => ({ ownerId, tripId })));
        after = candidates.length === 32 ? candidates.at(-1)!.tripId : null;
      } while (after);
    }
    return items;
  }

  async feedTripPositions(query: TravelFeedQuery) {
    return await this.travel.feedTripPositions(query.includeIds ?? [], query.asOf);
  }

  async listFeedTrips(query: TravelFeedQuery) {
    let { after } = query;
    const items: { candidate: FeedCandidate; organizer: PublicOrganizer }[] = [];
    const size = Math.max(16, query.limit);
    do {
      const { candidates, visible } = await this.visibleCandidates(() => this.travel.feedCandidates({ ...query, after, limit: size }));
      for (const { candidate, organizer } of visible) {
        if (organizer) {
          items.push({ candidate, organizer });
        }
      }
      const last = candidates.at(-1);
      after = last && candidates.length === size ? { id: last.entry_id, published_at: last.published_at } : null;
    } while (after && items.length < query.limit);
    return items.slice(0, query.limit);
  }

  async hydrateFeedTrip(candidate: FeedCandidate, organizer: PublicOrganizer) {
    const entry = feedCard(candidate, organizer);
    const center = { focus_x: 50, focus_y: 50 };
    const photos = [{
      id: candidate.cover_id ?? candidate.entry_id,
      url: candidate.cover_id ? `/api/v1/feed/travel-media/${candidate.entry_id}/${candidate.cover_id}` : '/default-trip-cover.webp',
      ...center,
    }];
    if (candidate.completed) {
      const media = await this.geo.readFeedMedia(manifest(candidate));
      for (const image of media) {
        photos.push({ id: image.id, url: `/api/v1/feed/travel-media/${candidate.entry_id}/${image.id}`, ...center });
      }
    }
    return { ...entry, photos };
  }

  async confirmFeedTrips(candidates: FeedCandidate[]) {
    if (!candidates.length) {
      return new Set<string>();
    }
    const summaries = await this.geo.readSummaries(candidates.map(manifest));
    const current = await this.travel.confirm(candidates);
    return new Set(candidates.flatMap((candidate, index) => {
      const active = current.get(candidate.tripId);
      return summaries[index] && active && matches(candidate, active) && candidate.current_lifecycle === active.current_lifecycle
        ? [candidate.entry_id]
        : [];
    }));
  }

  async canAccessFeedTrip(id: string) {
    return (await this.listFeedTrips({ owners: null, includeIds: [id], limit: 1 })).length === 1;
  }

  async feedImage(id: string, mediaId: string) {
    const [source] = await this.listFeedTrips({ owners: null, includeIds: [id], limit: 1 });
    if (!source) {
      throw new BffProblem('NOT_FOUND');
    }
    const { candidate } = source;
    const file = candidate.cover_id === mediaId
      ? await this.travel.cover(candidate, mediaId)
      : candidate.completed && await this.geo.readFeedImage(manifest(candidate), mediaId);
    const [current] = await this.listFeedTrips({ owners: null, includeIds: [id], limit: 1 });
    if (!file || !current || !matches(candidate, current.candidate) || candidate.completed !== current.candidate.completed) {
      throw new BffProblem('NOT_FOUND');
    }
    return { bytes: file.bytes, contentType: 'contentType' in file ? file.contentType : file.content_type };
  }
}
