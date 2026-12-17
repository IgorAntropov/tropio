import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { PoiFavoriteGeo } from '../geo/pois/poi-favorite-geo.js';
import { PoiFavoriteSocial } from '../social/poi-favorite-social.js';

const code = 'poi_favorite' as const;

function emptyProgress(state: 'pending' | 'unavailable') {
  return {
    code,
    state,
    progress: null,
    grade: null,
    next_threshold: null,
    calculated_at: null,
  };
}

@Injectable()
export class ProfilePoiFavorite {
  constructor(
    @Inject(PoiFavoriteGeo) private readonly geo: PoiFavoriteGeo,
    @Inject(PoiFavoriteSocial) private readonly social: PoiFavoriteSocial,
  ) {}

  async ownProgress(authorId: string) {
    try {
      const { snapshot, reaction_version } = await this.social.readPoiFavoriteProgress(authorId);
      if (!snapshot) {
        await this.social.requestInitialPoiFavoriteCalculation(authorId);
        return emptyProgress('pending');
      }
      const current = snapshot.reaction_version === reaction_version
        && snapshot.geo_version === await this.geo.readPoiFavoriteGeoVersion(authorId).catch(() => undefined);
      return {
        code,
        state: current ? 'current' as const : 'stale' as const,
        progress: snapshot.progress,
        grade: snapshot.grade,
        next_threshold: snapshot.next_threshold,
        calculated_at: snapshot.calculated_at,
      };
    }
    catch {
      return emptyProgress('unavailable');
    }
  }
}
