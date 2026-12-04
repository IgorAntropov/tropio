import { randomUUID } from 'node:crypto';
import {
  expect,
  it,
  vi,
} from 'vitest';
import { Organizations } from '../src/commerce/organizations.js';
import { PartnerVerifications } from '../src/commerce/partner-verifications.js';
import { createApplication } from '../src/create-application.js';
import { BffProblem } from '../src/http/bff-problem.js';
import { CatalogService } from '../src/publication/catalog.service.js';
import { OrganizationProfileService } from '../src/publication/organization-profile.service.js';
import { OrganizationAchievements } from '../src/social/organization-achievements.js';
import { OrganizationCompletionEvidence } from '../src/travel/organization-completion-evidence.js';

const organization = { id: randomUUID(), name: 'Турфирма' };
const grantedDeparture = {
  id: randomUUID(),
  code: 'organization_departures_1',
  group: 'departures' as const,
  threshold: 1,
};
const grantedParticipants = {
  id: randomUUID(),
  code: 'organization_participants_10',
  group: 'participants' as const,
  threshold: 10,
};

it('requires a session and prevents caching a rejected private progress request', async () => {
  const app = await createApplication({ logger: false }, {}, { publicationWorker: false });
  try {
    await app.init();
    const response = await app.inject({ method: 'GET', url: `/api/v1/organizations/${randomUUID()}/achievement-progress` });

    expect(response.statusCode).toBe(401);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(response.headers['vary']).toBe('Cookie');
  }
  finally {
    await app.close();
  }
});

it('publishes only active grades with enough exact public evidence', async () => {
  const app = await createApplication({ logger: false }, {}, { publicationWorker: false });
  try {
    const visible = { trip_id: randomUUID(), publication_id: randomUUID() };
    const stale = { trip_id: randomUUID(), publication_id: randomUUID() };
    vi.spyOn(app.get(Organizations), 'publicNames').mockResolvedValue(new Map([[organization.id, organization]]));
    vi.spyOn(app.get(CatalogService), 'organizationHasPublicDeparture').mockResolvedValue(true);
    vi.spyOn(app.get(PartnerVerifications), 'isVerified').mockResolvedValue(false);
    vi.spyOn(app.get(CatalogService), 'organizationVisibleTripIds')
      .mockImplementation(async (_id, refs) => new Set(refs.filter(ref => ref.publication_id === visible.publication_id).map(ref => ref.trip_id)));
    vi.spyOn(app.get(OrganizationAchievements), 'activeGrades').mockResolvedValue([grantedDeparture, grantedParticipants]);
    vi.spyOn(app.get(OrganizationCompletionEvidence), 'publicCounts').mockImplementation(async (_id, checkVisibility) => {
      const visibleIds = await checkVisibility([visible, stale]);
      return { departures: visibleIds.has(visible.trip_id) ? 1 : 0, participants: visibleIds.has(stale.trip_id) ? 10 : 9 };
    });

    expect(await app.get(OrganizationProfileService).publicProfile(organization.id)).toEqual({
      ...organization,
      verified_partner: false,
      achievements: [{ code: 'organization_departures_1', group: 'departures', threshold: 1 }],
    });
  }
  finally {
    await app.close();
  }
});

it('retains the public name when reading active achievements fails', async () => {
  const app = await createApplication({ logger: false }, {}, { publicationWorker: false });
  try {
    vi.spyOn(app.get(Organizations), 'publicNames').mockResolvedValue(new Map([[organization.id, organization]]));
    vi.spyOn(app.get(CatalogService), 'organizationHasPublicDeparture').mockResolvedValue(true);
    vi.spyOn(app.get(PartnerVerifications), 'isVerified').mockResolvedValue(false);
    vi.spyOn(app.get(OrganizationAchievements), 'activeGrades').mockRejectedValue(new BffProblem('DEPENDENCY_UNAVAILABLE'));

    expect(await app.get(OrganizationProfileService).publicProfile(organization.id)).toEqual({ ...organization, achievements: null, verified_partner: false });
  }
  finally {
    await app.close();
  }
});

it('denies private progress if the owner membership changed during the read', async () => {
  const app = await createApplication({ logger: false }, {}, { publicationWorker: false });
  try {
    const member = vi.spyOn(app.get(Organizations), 'ownerProfile').mockResolvedValue(organization);
    vi.spyOn(app.get(OrganizationAchievements), 'progress').mockImplementation(async () => {
      member.mockRejectedValue(new BffProblem('NOT_FOUND'));
      return {
        counts: { departures: 1, participants: 1 },
        achievements: [grantedDeparture],
        next: { departures: null, participants: null },
      };
    });

    await expect(app.get(OrganizationProfileService).achievementProgress(organization.id, {
      userId: randomUUID(),
      confirmSession: async () => {},
    })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  }
  finally {
    await app.close();
  }
});
