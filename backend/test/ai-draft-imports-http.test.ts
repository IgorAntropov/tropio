import { randomUUID } from 'node:crypto';
import process from 'node:process';
import {
  afterAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { BffProblem } from '../src/http/bff-problem.js';
import { AiDraftImports } from '../src/travel/ai-draft-imports.js';
import { TravelDatabase } from '../src/travel/travel-database.js';

const databaseUrl = process.env.TROPIO_TRAVEL_TEST_DATABASE_URL;
if (!databaseUrl) {
  throw new Error('Provide an isolated Travel test database');
}
const database = new TravelDatabase(databaseUrl);
const imports = new AiDraftImports(database);

function routeDays() {
  return ['Первый день', 'Второй день', 'Третий день'].map(description => ({
    description,
    routeRevisionId: randomUUID(),
  }));
}

async function tripTitle(tripId: string): Promise<string | undefined> {
  return database.transaction(async (client) => {
    const { rows } = await client.query<{ title: string }>('SELECT title FROM travel.trips WHERE id = $1', [tripId]);
    return rows[0]?.title;
  });
}

describe('Travel ledger for confirmed previews', () => {
  afterAll(async () => {
    await database.onModuleDestroy();
  });

  it('reserves one hidden import, finalizes three routes once and keeps manual changes on retry', async () => {
    const versionId = randomUUID();
    const editor = { userId: randomUUID(), confirmSession: async () => {} };
    const [reserved, replayed] = await Promise.all([
      imports.reserve(editor, versionId),
      imports.reserve(editor, versionId),
    ]);

    expect(replayed).toEqual(reserved);
    expect(reserved.ready).toBe(false);
    expect(reserved.days).toHaveLength(3);
    expect(new Set(reserved.days.map(day => day.routeId)).size).toBe(3);
    expect(await tripTitle(reserved.tripId)).toBeUndefined();
    const anotherEditor = { userId: randomUUID(), confirmSession: async () => {} };
    await expect(imports.find(anotherEditor.userId, versionId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(imports.reserve(anotherEditor, versionId)).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const days = routeDays();
    await expect(imports.finish(anotherEditor, versionId, 'Другой владелец', days))
      .rejects.toMatchObject({ code: 'NOT_FOUND' });
    const results = await Promise.all([
      imports.finish(editor, versionId, 'Три дня в Томске', days),
      imports.finish(editor, versionId, 'Три дня в Томске', days),
    ]);

    expect(results).toEqual([reserved.tripId, reserved.tripId]);
    expect(await imports.find(editor.userId, versionId)).toEqual({ ...reserved, ready: true });

    await database.transaction(async (client) => {
      const { rows } = await client.query(
        `SELECT d.id AS day_id, d.description, r.id AS route_id, r.geometry_status,
                i.route_revision_id
           FROM travel.trip_days d
           JOIN travel.routes r ON (r.trip_id, r.trip_day_id) = (d.trip_id, d.id)
           JOIN travel.ai_draft_import_days i ON i.day_id = d.id
          WHERE d.trip_id = $1 ORDER BY d.position`,
        [reserved.tripId],
      );
      expect(rows).toEqual(reserved.days.map(({ dayId, routeId }, index) => ({
        day_id: dayId,
        route_id: routeId,
        geometry_status: 'ready',
        description: days[index]!.description,
        route_revision_id: days[index]!.routeRevisionId,
      })));
      const published = await client.query(
        'SELECT visibility, first_route_ready_at IS NOT NULL AS ready, publication_id FROM travel.trips WHERE id = $1',
        [reserved.tripId],
      );
      expect(published.rows).toEqual([{ visibility: 'private', ready: true, publication_id: null }]);
      const audit = await client.query('SELECT action FROM travel.trip_audit_events WHERE trip_id = $1', [reserved.tripId]);
      expect(audit.rows).toEqual([{ action: 'trip.ai-preview.confirm' }]);
      await client.query('UPDATE travel.trips SET title = $2 WHERE id = $1', [reserved.tripId, 'Ручная правка']);
    });

    expect(await imports.finish(editor, versionId, 'Старый заголовок', days)).toBe(reserved.tripId);
    expect(await tripTitle(reserved.tripId)).toBe('Ручная правка');
  });

  it('rolls back a revoked confirmation and retries on the reserved UUID', async () => {
    const versionId = randomUUID();
    const authenticated = { userId: randomUUID(), confirmSession: async () => {} };
    const reserved = await imports.reserve(authenticated, versionId);
    const confirmSession = vi.fn(async () => {})
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new BffProblem('SESSION_REQUIRED'));
    const days = routeDays();

    await expect(imports.finish({ ...authenticated, confirmSession }, versionId, 'Томск', days))
      .rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await tripTitle(reserved.tripId)).toBeUndefined();
    expect(await imports.find(authenticated.userId, versionId)).toEqual(reserved);
    expect(await imports.finish(authenticated, versionId, 'Томск', days)).toBe(reserved.tripId);
  });

  it('does not expose a draft when the route revision receipts are incomplete or duplicated', async () => {
    const editor = { userId: randomUUID(), confirmSession: async () => {} };
    const versionId = randomUUID();
    const reserved = await imports.reserve(editor, versionId);
    const days = routeDays();

    await expect(imports.finish(editor, versionId, 'Томск', days.slice(0, 2)))
      .rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(imports.finish(editor, versionId, 'Томск', [days[0]!, days[0]!, days[1]!]))
      .rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await tripTitle(reserved.tripId)).toBeUndefined();
  });

  it('uses the database clock to reject an expired ferry before opening the draft', async () => {
    const editor = { userId: randomUUID(), confirmSession: async () => {} };
    const versionId = randomUUID();
    const reserved = await imports.reserve(editor, versionId);
    const days = routeDays();
    const deadline = Date.now() - 10_000;
    const appClock = vi.spyOn(Date, 'now').mockReturnValue(deadline - 1_000);
    try {
      await expect(imports.finish(editor, versionId, 'Томск', days, deadline))
        .rejects.toMatchObject({ code: 'AI_PREVIEW_STALE' });
    }
    finally {
      appClock.mockRestore();
    }
    expect(await tripTitle(reserved.tripId)).toBeUndefined();
    expect(await imports.find(editor.userId, versionId)).toEqual(reserved);
    await expect(imports.finish(editor, versionId, 'Томск', days, Date.now() + 60_000)).resolves.toBe(reserved.tripId);
    await expect(imports.finish(editor, versionId, 'Томск', days, deadline)).resolves.toBe(reserved.tripId);
  });

  it.each([1, 2, 4, 14])('reserves and imports %i days once, including retries after rejection', async (dayCount) => {
    const versionId = randomUUID();
    const editor = { userId: randomUUID(), confirmSession: async () => {} };
    const [reserved, replayed] = await Promise.all([
      imports.reserve(editor, versionId, dayCount),
      imports.reserve(editor, versionId, dayCount),
    ]);
    expect(replayed).toEqual(reserved);
    expect(reserved.days).toHaveLength(dayCount);
    expect(new Set(reserved.days.map(({ dayId }) => dayId)).size).toBe(dayCount);
    expect(new Set(reserved.days.map(({ routeId }) => routeId)).size).toBe(dayCount);
    await expect(imports.reserve(editor, versionId, 3)).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    await expect(imports.reserve({ ...editor, userId: randomUUID() }, versionId, dayCount))
      .rejects.toMatchObject({ code: 'NOT_FOUND' });

    const days = Array.from({ length: dayCount }, (_, index) => ({
      description: `День ${index + 1}`,
      routeRevisionId: randomUUID(),
    }));
    await expect(imports.finish(editor, versionId, 'Путешествие', days.slice(0, -1)))
      .rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    const confirmSession = vi.fn(async () => {})
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new BffProblem('SESSION_REQUIRED'));
    await expect(imports.finish({ ...editor, confirmSession }, versionId, 'Путешествие', days))
      .rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    expect(await tripTitle(reserved.tripId)).toBeUndefined();
    expect(await imports.find(editor.userId, versionId)).toEqual(reserved);

    expect(await Promise.all([
      imports.finish(editor, versionId, 'Путешествие', days),
      imports.finish(editor, versionId, 'Путешествие', days),
    ])).toEqual([reserved.tripId, reserved.tripId]);
    expect(await imports.find(editor.userId, versionId)).toEqual({ ...reserved, ready: true });
    await database.transaction(async (client) => {
      const { rows } = await client.query(
        `SELECT p.position, p.description, d.route_revision_id
           FROM travel.ai_draft_import_days d JOIN travel.trip_days p ON p.id = d.day_id
          WHERE p.trip_id = $1 ORDER BY p.position`,
        [reserved.tripId],
      );
      expect(rows).toEqual(days.map(({ description, routeRevisionId }, index) => ({
        position: index + 1,
        description,
        route_revision_id: routeRevisionId,
      })));
    });
  });

  it.each([0, 3.5, 15])('rejects invalid reservation size %s without creating a ledger row', async (dayCount) => {
    const versionId = randomUUID();
    const editor = { userId: randomUUID(), confirmSession: async () => {} };
    await expect(imports.reserve(editor, versionId, dayCount)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await imports.find(editor.userId, versionId)).toBeUndefined();
  });
});
