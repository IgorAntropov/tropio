import {
  Inject,
  Injectable,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import thresholds from '../../events/organization-achievement-grades.json' with { type: 'json' };
import { SocialDatabase } from './profile-social.js';

type GradeGroup = keyof typeof thresholds;

interface Grade {
  code: string;
  group: GradeGroup;
  threshold: number;
}

interface ActiveGrade extends Grade {
  id: string;
}

function gradesFor(group: GradeGroup): Grade[] {
  return thresholds[group].map(threshold => ({ code: `organization_${group}_${threshold}`, group, threshold }));
}

const departureGrades = gradesFor('departures');
const participantGrades = gradesFor('participants');

async function activeGrades(client: PoolClient, organizationId: string): Promise<ActiveGrade[]> {
  const { rows } = await client.query<{ id: string; code: string }>(
    `SELECT id, code FROM social.organization_achievement_grants WHERE organization_id = $1 AND active`,
    [organizationId],
  );
  const active = new Map(rows.map(({ code, id }) => [code, id]));
  return [...departureGrades, ...participantGrades].flatMap((grade) => {
    const id = active.get(grade.code);
    return id ? [{ ...grade, id }] : [];
  });
}

@Injectable()
export class OrganizationAchievements {
  constructor(@Inject(SocialDatabase) private readonly database: SocialDatabase) {}

  activeGrades(organizationId: string) {
    return this.database.transaction(client => activeGrades(client, organizationId));
  }

  progress(organizationId: string) {
    return this.database.transaction(async (client) => {
      await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
      const { rows: [progress] } = await client.query<Record<GradeGroup, number>>(
        `SELECT trip_count AS departures, participant_count AS participants
         FROM social.organization_achievement_progress WHERE organization_id = $1`,
        [organizationId],
      );
      const counts = progress ?? { departures: 0, participants: 0 };
      return {
        counts,
        achievements: await activeGrades(client, organizationId),
        next: {
          departures: departureGrades.find(grade => grade.threshold > counts.departures) ?? null,
          participants: participantGrades.find(grade => grade.threshold > counts.participants) ?? null,
        },
      };
    });
  }
}
