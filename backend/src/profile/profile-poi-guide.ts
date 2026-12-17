import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { PoiGuideSocial } from '../social/poi-guide-social.js';

const code = 'poi_guide' as const;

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
export class ProfilePoiGuide {
  constructor(@Inject(PoiGuideSocial) private readonly social: Pick<PoiGuideSocial, 'readPoiGuideProgress'>) {}

  async ownProgress(authorId: string) {
    try {
      const snapshot = await this.social.readPoiGuideProgress(authorId);
      if (!snapshot) {
        return emptyProgress('pending');
      }
      return {
        code,
        state: snapshot.state,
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
