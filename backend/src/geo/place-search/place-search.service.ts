import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { BffProblem } from '../../http/bff-problem.js';
import { GeoAccess } from '../geo-access.js';
import type { PlaceSearchInput } from '../pois/poi-input.js';
import { PoiService } from '../pois/poi.service.js';
import { PhotonPlaceSearch } from './photon-place-search.js';

const windowMs = 5000;
const searchesPerWindow = 25;

@Injectable()
export class PlaceSearchService {
  private readonly windows = new Map<string, { count: number; expiresAt: number }>();

  constructor(
    @Inject(GeoAccess) private readonly access: GeoAccess,
    @Inject(PoiService) private readonly pois: PoiService,
    @Inject(PhotonPlaceSearch) private readonly photon: PhotonPlaceSearch,
  ) {}

  async search(actorId: string, tripId: string, input: PlaceSearchInput, signal: AbortSignal) {
    await this.access.requireTrip(actorId, tripId);
    signal.throwIfAborted();
    this.takeSearchSlot(actorId);
    const external = await this.photon.search(input.q, input.near, signal);
    signal.throwIfAborted();
    const { items } = await this.pois.search(actorId, {
      ...input,
      trip_id: tripId,
      scope: 'all',
      limit: 10,
    });
    signal.throwIfAborted();
    const poiResults = items.map(({ poi, category_label, in_trip }) => ({
      kind: 'poi' as const,
      place_type: 'other' as const,
      poi_id: poi.poi_id,
      name: poi.name,
      category_label,
      in_trip,
      position: poi.position,
    }));
    return {
      items: [...poiResults.slice(0, 2), ...external.items, ...poiResults.slice(2)].slice(0, 10),
      external_status: external.external_status,
    };
  }

  private takeSearchSlot(actorId: string) {
    const now = performance.now();
    for (const [id, window] of this.windows) {
      if (window.expiresAt > now) {
        break;
      }
      this.windows.delete(id);
    }

    const window = this.windows.get(actorId);
    if (!window) {
      this.windows.set(actorId, { count: 1, expiresAt: now + windowMs });
      return;
    }
    if (window.count >= searchesPerWindow) {
      throw new BffProblem('RATE_LIMITED', { retryAfter: Math.ceil((window.expiresAt - now) / 1000) });
    }
    window.count += 1;
  }
}
