import type { PublicProfileOverview } from '@fsd/shared/api';
import {
  expect,
  it,
} from 'vitest';
import { publicOrganizerPoiExpert } from '../src/pages/public-catalog/model/public-organizer-poi-expert';

const emptyOverview: PublicProfileOverview = {
  trips: null,
  rating: { average: null, count: 0 },
  level: null,
  achievements: null,
};
const published: PublicProfileOverview = {
  ...emptyOverview,
  poi_expert: { code: 'poi_expert', grade: 1 },
};

it('keeps the previous anonymous grade hidden while the signed-in overview is being read', () => {
  expect(publicOrganizerPoiExpert(true, undefined, published)).toBeUndefined();
  expect(publicOrganizerPoiExpert(true, emptyOverview, published)).toBeUndefined();
  expect(publicOrganizerPoiExpert(true, published, emptyOverview)).toEqual(published.poi_expert);
});

it.each([false, null])('uses only the current anonymous overview for session status %s', (session) => {
  expect(publicOrganizerPoiExpert(session, published, undefined)).toBeUndefined();
  expect(publicOrganizerPoiExpert(session, published, emptyOverview)).toBeUndefined();
  expect(publicOrganizerPoiExpert(session, emptyOverview, published)).toEqual(published.poi_expert);
});
