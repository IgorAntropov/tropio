import {
  Inject,
  Injectable,
} from '@nestjs/common';
import { Organizations } from '../commerce/organizations.js';
import type { OrganizationActor } from '../commerce/organizations.js';
import { BffProblem } from '../http/bff-problem.js';
import { OrganizationAchievements } from '../social/organization-achievements.js';
import { OrganizationCompletionEvidence } from '../travel/organization-completion-evidence.js';
import { CatalogService } from './catalog.service.js';

@Injectable()
export class OrganizationProfileService {
  constructor(
    @Inject(Organizations) private readonly organizations: Organizations,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(OrganizationAchievements) private readonly achievements: OrganizationAchievements,
    @Inject(OrganizationCompletionEvidence) private readonly evidence: OrganizationCompletionEvidence,
  ) {}

  async publicProfile(organizationId: string) {
    const organization = (await this.organizations.publicNames([organizationId])).get(organizationId);
    if (!organization) {
      throw new BffProblem('NOT_FOUND');
    }
    const achievements = await this.publicAchievements(organizationId);
    if (!await this.catalog.organizationHasPublicDeparture(organizationId)) {
      throw new BffProblem('NOT_FOUND');
    }
    return { ...organization, achievements };
  }

  private async publicAchievements(organizationId: string) {
    try {
      const grades = await this.achievements.activeGrades(organizationId);
      if (!grades.length) {
        return [];
      }
      const counts = await this.evidence.publicCounts(organizationId, sources => this.catalog.organizationVisibleTripIds(organizationId, sources));
      return grades.filter(({ group, threshold }) => counts[group] >= threshold)
        .map(({ code, group, threshold }) => ({ code, group, threshold }));
    }
    catch {
      return null;
    }
  }

  async achievementProgress(organizationId: string, actor: OrganizationActor) {
    await this.organizations.ownerProfile(organizationId, actor.userId);
    const progress = await this.achievements.progress(organizationId);
    const organization = await this.organizations.ownerProfile(organizationId, actor.userId);
    await actor.confirmSession();
    return { viewer_id: actor.userId, organization, ...progress };
  }
}
