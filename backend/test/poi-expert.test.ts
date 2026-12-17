import type { NodeRequest } from '@nestjs/platform-node';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { BffProblem } from '../src/http/bff-problem.js';
import { ProfilePlaceExpert } from '../src/profile/profile-place-expert.js';
import { ProfileController } from '../src/profile/profile.controller.js';
import { placeExpertGrade } from '../src/social/place-expert-social.js';

const authorId = 'a65739e5-4748-49e0-8ff1-f4dde6c429f2';
const visitorId = '2a83940a-ce32-43bb-8e88-40a487ae6f76';
const timestamp = '2026-12-17T10:00:00Z';

function profileFixture() {
  const observation = {
    author_id: authorId,
    eligible_count: 3,
    source_version: '1',
    observed_at: timestamp,
  };
  const readPlaceExpertCount = vi.fn(async () => ({ ...observation }));
  const savedProgress = {
    progress: 3,
    grade: 1,
    next_threshold: 10,
    calculated_at: timestamp,
    source_version: '1',
  };
  const readPlaceExpertProgress = vi.fn(async () => ({ ...savedProgress }));
  const expert = new ProfilePlaceExpert(...[
    { readPlaceExpertCount, readPlaceExpertVersion: async () => observation.source_version },
    { readPlaceExpertProgress },
  ] as unknown as ConstructorParameters<typeof ProfilePlaceExpert>);
  const overview = {
    trips: { created: 0 },
    rating: { count: 0 },
    level: { code: 'novice' },
    achievements: [],
  };
  const audience = { achievements: true, trips: true, profile: { id: authorId } };
  const getVisitingProfile = vi.fn(async () => audience);
  const controller = new ProfileController(...[
    {
      authenticate: async () => visitorId,
      markSessionActive: async () => undefined,
      getPublicProfile: async () => audience.profile,
      getVisitingProfile,
      activeTravelers: async () => new Set<string>(),
    },
    {},
    { publicProfileFacts: async () => ({ trips: overview.trips, progress: {}, visibleIds: [] }) },
    {},
    { publicOverview: async () => overview, areFriends: async () => false },
    { publicTravelCount: async () => 0 },
    {},
    {},
    expert,
    {},
    {},
  ] as unknown as ConstructorParameters<typeof ProfileController>);
  const request = { headers: { cookie: `tropio_session=${'v'.repeat(43)}` } } as NodeRequest;
  return {
    observation,
    audience,
    overview,
    controller,
    request,
    expert,
    readPlaceExpertCount,
    readPlaceExpertProgress,
    getVisitingProfile,
  };
}

it.each([
  [2, null], [3, 1], [4, 1], [9, 1], [10, 2], [11, 2], [24, 2], [25, 3], [26, 3],
])('maps %i eligible places to grade %s', (count, grade) => {
  expect(placeExpertGrade(count)).toBe(grade);
});

it('drops grade I in the first public and visiting overviews after the count changes while Social still has grade I', async () => {
  const fixture = profileFixture();
  const grade = { code: 'poi_expert', grade: 1 };
  expect(await fixture.controller.publicOverview(authorId)).toEqual({ ...fixture.overview, poi_expert: grade });
  expect((await fixture.controller.visiting(authorId, fixture.request)).overview).toEqual({ ...fixture.overview, poi_expert: grade });
  fixture.observation.eligible_count = 2;
  fixture.observation.source_version = '2';

  expect(await fixture.controller.publicOverview(authorId)).toEqual(fixture.overview);
  expect((await fixture.controller.visiting(authorId, fixture.request)).overview).toEqual(fixture.overview);
  expect(fixture.readPlaceExpertProgress).not.toHaveBeenCalled();
  expect(await fixture.expert.ownProgress(authorId)).toMatchObject({ ...grade, state: 'stale', progress: 3 });
});

it('omits the grade when Geo cannot confirm it and when the audience changes during Geo read', async () => {
  const fixture = profileFixture();
  fixture.readPlaceExpertCount.mockRejectedValueOnce(new BffProblem('DEPENDENCY_UNAVAILABLE'));
  expect(await fixture.controller.publicOverview(authorId)).toEqual(fixture.overview);

  fixture.readPlaceExpertCount.mockImplementationOnce(async () => {
    fixture.audience.achievements = false;
    return fixture.observation;
  });
  expect(await fixture.controller.publicOverview(authorId)).toEqual({ ...fixture.overview, level: null, achievements: null });
});

it('omits a grade read before the Geo author withdrawal when Identity is still active', async () => {
  const fixture = profileFixture();
  fixture.getVisitingProfile.mockImplementationOnce(async () => fixture.audience).mockImplementationOnce(async () => {
    fixture.observation.eligible_count = 0;
    fixture.observation.source_version = '2';
    return fixture.audience;
  });
  expect(await fixture.controller.publicOverview(authorId)).toEqual(fixture.overview);
  expect(fixture.getVisitingProfile).toHaveBeenCalledTimes(2);
});
