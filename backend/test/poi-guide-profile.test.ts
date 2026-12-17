import type { NodeRequest } from '@nestjs/platform-node';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { BffProblem } from '../src/http/bff-problem.js';
import { ProfilePoiGuide } from '../src/profile/profile-poi-guide.js';
import { ProfileController } from '../src/profile/profile.controller.js';

const authorId = '697c84bd-7dde-4f06-908d-a966e4d8ed80';
const visitorId = '2a83940a-ce32-43bb-8e88-40a487ae6f76';
const closedTrip = {
  trip_id: 'fa498db0-92a5-4904-a57c-5554d80216a2',
  name: 'Закрытая поездка НГ-4',
  position: [82.337981, 55.658719],
  url: '/trips/closed-guide-check',
  participant_id: '445e9b33-9215-4bdd-9332-bc97b86fc975',
};
const calculatedAt = '2027-01-03T00:00:00.000000Z';
const firstGrade = {
  state: 'current',
  progress: 5,
  grade: 1,
  next_threshold: 20,
  calculated_at: calculatedAt,
};

function fixture() {
  const readPoiGuideProgress = vi.fn().mockResolvedValue({ ...firstGrade, source: closedTrip });
  const guide = new ProfilePoiGuide({ readPoiGuideProgress });
  const summary = {
    rating: { count: 0 },
    level: { code: 'novice' },
    achievements: [],
  };
  const trips = { planned: 0, in_progress: 0, completed: 0 };
  const access = { achievements: true, trips: true, profile: { id: authorId } };
  const authenticate = vi.fn().mockResolvedValue(authorId);
  const areFriends = vi.fn().mockResolvedValue(false);
  const controller = new ProfileController(...[
    {
      authenticate,
      markSessionActive: async () => undefined,
      getPublicProfile: async () => access.profile,
      getVisitingProfile: async () => access,
      activeTravelers: async () => new Set<string>(),
    },
    { ownFacts: async () => ({ stats: trips, routes: [], completions: {} }) },
    {
      joinedTripCounts: async () => trips,
      publicProfileFacts: async () => ({ trips, progress: {}, visibleIds: [] }),
    },
    { countMappedTrips: async () => 0 },
    { overview: async () => summary, publicOverview: async () => summary, areFriends },
    { publicTravelCount: async () => 0 },
    {},
    { observe: vi.fn() },
    { ownProgress: async () => undefined, publicGrade: async () => undefined },
    { ownProgress: async () => undefined },
    guide,
  ] as unknown as ConstructorParameters<typeof ProfileController>);
  const request = { headers: { cookie: `tropio_session=${'v'.repeat(43)}` } } as NodeRequest;
  return {
    controller,
    request,
    authenticate,
    areFriends,
    readPoiGuideProgress,
    guide,
  };
}

it('projects only the guide aggregate into the authenticated owner overview', async () => {
  const { controller, request, readPoiGuideProgress, authenticate } = fixture();
  const overview = await controller.overview(request);
  expect(overview.poi_guide_progress).toEqual({ code: 'poi_guide', ...firstGrade });
  expect(readPoiGuideProgress).toHaveBeenCalledExactlyOnceWith(authorId);
  expect(authenticate).toHaveBeenCalledTimes(2);
  for (const value of Object.values(closedTrip)) {
    expect(JSON.stringify(overview)).not.toContain(Array.isArray(value) ? JSON.stringify(value) : value);
  }
});

it('omits the guide for guests, strangers, friends and the owner through a visiting route', async () => {
  const { controller, request, readPoiGuideProgress, authenticate, areFriends } = fixture();
  expect(await controller.publicOverview(authorId)).not.toHaveProperty('poi_guide_progress');
  expect((await controller.visiting(authorId, request)).overview).not.toHaveProperty('poi_guide_progress');
  authenticate.mockResolvedValue(visitorId);
  for (const friend of [false, true]) {
    areFriends.mockResolvedValue(friend);
    expect((await controller.visiting(authorId, request)).overview).not.toHaveProperty('poi_guide_progress');
  }
  expect(readPoiGuideProgress).not.toHaveBeenCalled();
});

it('discards the private overview when the session is revoked before the response', async () => {
  const { controller, request, authenticate, readPoiGuideProgress } = fixture();
  authenticate.mockResolvedValueOnce(authorId).mockRejectedValueOnce(new BffProblem('SESSION_REQUIRED'));
  await expect(controller.overview(request)).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
  expect(readPoiGuideProgress).toHaveBeenCalledExactlyOnceWith(authorId);
});

it('distinguishes confirmed zero, stale progress, an initial snapshot and a read failure', async () => {
  const { guide, readPoiGuideProgress } = fixture();
  readPoiGuideProgress.mockResolvedValueOnce({
    ...firstGrade,
    progress: 0,
    grade: null,
    next_threshold: 5,
  });
  expect(await guide.ownProgress(authorId)).toMatchObject({
    state: 'current',
    progress: 0,
    grade: null,
    next_threshold: 5,
  });
  readPoiGuideProgress.mockResolvedValueOnce({ ...firstGrade, state: 'stale' });
  expect(await guide.ownProgress(authorId)).toEqual({ ...firstGrade, code: 'poi_guide', state: 'stale' });
  const empty = {
    code: 'poi_guide',
    progress: null,
    grade: null,
    next_threshold: null,
    calculated_at: null,
  };
  readPoiGuideProgress.mockResolvedValueOnce(undefined);
  expect(await guide.ownProgress(authorId)).toEqual({ ...empty, state: 'pending' });
  readPoiGuideProgress.mockRejectedValueOnce(new Error('Social is unavailable'));
  expect(await guide.ownProgress(authorId)).toEqual({ ...empty, state: 'unavailable' });
});
