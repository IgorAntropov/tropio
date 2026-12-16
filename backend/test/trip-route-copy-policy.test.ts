import { randomUUID } from 'node:crypto';
import {
  describe,
  expect,
  it,
} from 'vitest';
import {
  assertRouteCopyPois,
  selectTripCopyPois,
} from '../src/geo/routes/route-copy-poi-policy.js';

const author = randomUUID();
const other = randomUUID();
const trip = randomUUID();
const position = randomUUID();
const place = {
  author_user_id: author,
  author_publicly_available: true,
  visibility: 'global' as const,
  moderation_status: 'approved' as const,
  deleted: false,
  position_revision_id: position,
  approved_position_revision_id: position,
  scope_trip_id: null,
};

describe('copying a trip POI layer', () => {
  it('reuses allowed visible POI and counts only incompatible POI visible in the source', () => {
    const places = new Map([
      ['global', { ...place, author_user_id: other }],
      ['private', { ...place, visibility: 'private' as const }],
      ['trip', { ...place, visibility: 'trip' as const, scope_trip_id: trip }],
      ['pending', { ...place, moderation_status: 'pending' as const }],
      ['unavailable', { ...place, deleted: true }],
      ['withdrawn-author', { ...place, author_publicly_available: false }],
      ['foreign-private', { ...place, visibility: 'private' as const, author_user_id: other }],
      ['foreign-scope', { ...place, visibility: 'trip' as const, scope_trip_id: randomUUID() }],
    ]);
    expect(selectTripCopyPois([...places.keys()], places, author, trip)).toEqual({
      copiedIds: ['global', 'private'],
      omittedPoiCount: 2,
    });
  });

  it('checks a mandatory POI independently of the visible selection and reports only the blocked day', () => {
    const dependencies = [{ poi_id: 'dependency', position_revision_id: position }];
    expect(() => assertRouteCopyPois(dependencies, new Map([['dependency', place]]), author, 3)).not.toThrow();
    expect(() => assertRouteCopyPois(dependencies, new Map([['dependency', { ...place, visibility: 'trip' }]]), author, 3))
      .toThrow(expect.objectContaining({ code: 'ROUTE_GEOMETRY_RESTRICTED', details: { blockedDayNumber: 3 } }));
  });
});
