import { randomUUID } from 'node:crypto';
import {
  describe,
  expect,
  it,
} from 'vitest';
import { canCopyRoutePoi } from '../src/geo/routes/route-copy-poi-policy.js';

const owner = randomUUID();
const other = randomUUID();
const poiRevision = randomUUID();
const place = {
  author_user_id: owner,
  author_publicly_available: true,
  visibility: 'global' as const,
  moderation_status: 'approved' as const,
  deleted: false,
  position_revision_id: poiRevision,
  approved_position_revision_id: poiRevision,
};

describe('copying route POI dependencies', () => {
  it('accepts a currently approved global position across ownership and rejects a replaced or unapproved position', () => {
    expect(canCopyRoutePoi(place, other, poiRevision)).toBe(true);
    expect(canCopyRoutePoi(place, owner, randomUUID())).toBe(false);
    expect(canCopyRoutePoi({ ...place, moderation_status: 'pending' }, owner, poiRevision)).toBe(false);
    expect(canCopyRoutePoi({ ...place, approved_position_revision_id: randomUUID() }, owner, poiRevision)).toBe(false);
    expect(canCopyRoutePoi({ ...place, author_publicly_available: false }, owner, poiRevision)).toBe(false);
  });

  it('accepts only the actor’s private place and rejects trip-scoped and revoked places', () => {
    const privatePlace = { ...place, visibility: 'private' as const };
    expect(canCopyRoutePoi(privatePlace, owner, poiRevision)).toBe(true);
    expect(canCopyRoutePoi(privatePlace, other, poiRevision)).toBe(false);
    expect(canCopyRoutePoi({ ...place, visibility: 'trip' }, owner, poiRevision)).toBe(false);
    expect(canCopyRoutePoi({ ...privatePlace, deleted: true }, owner, poiRevision)).toBe(false);
  });
});
