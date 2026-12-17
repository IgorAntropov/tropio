import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { PlaceExpertGeo } from '../geo/pois/place-expert-geo.js';
import {
  placeExpertGrade,
  PlaceExpertSocial,
} from '../social/place-expert-social.js';

const code = 'poi_expert' as const;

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
export class ProfilePlaceExpert {
  constructor(
    @Inject(PlaceExpertGeo) private readonly geo: PlaceExpertGeo,
    @Inject(PlaceExpertSocial) private readonly social: PlaceExpertSocial,
  ) {}

  async ownProgress(authorId: string) {
    try {
      let snapshot = await this.social.readPlaceExpertProgress(authorId);
      if (!snapshot) {
        const observed = await this.geo.readPlaceExpertCount(authorId).catch(() => undefined);
        if (observed?.source_version !== '0' || observed.eligible_count !== 0) {
          return emptyProgress('pending');
        }
        await this.social.applyPlaceExpertCount(observed);
        snapshot = await this.social.readPlaceExpertProgress(authorId);
        if (!snapshot) {
          return emptyProgress('pending');
        }
      }
      const { source_version, ...progress } = snapshot;
      const currentVersion = await this.geo.readPlaceExpertVersion(authorId).catch(() => undefined);
      return { code, state: source_version === currentVersion ? 'current' as const : 'stale' as const, ...progress };
    }
    catch {
      return emptyProgress('unavailable');
    }
  }

  async publicGrade(authorId: string) {
    const observed = await this.geo.readPlaceExpertCount(authorId).catch(() => undefined);
    if (!observed || observed.author_id !== authorId) {
      return undefined;
    }
    const grade = placeExpertGrade(observed.eligible_count);
    return grade === null ? undefined : { value: { code, grade }, sourceVersion: observed.source_version };
  }

  async confirmsPublicGrade(authorId: string, sourceVersion: string) {
    const currentVersion = await this.geo.readPlaceExpertVersion(authorId).catch(() => undefined);
    return currentVersion === sourceVersion;
  }
}
