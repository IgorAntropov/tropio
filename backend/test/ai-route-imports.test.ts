import type { PoolClient } from 'pg';
import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { GeoDatabase } from '../src/geo/geo-database.js';
import { AiRouteImports } from '../src/geo/routes/ai-route-imports.js';
import type { AiRouteImport } from '../src/geo/routes/ai-route-imports.js';

const routeId = 'c95da22e-a604-489e-afbe-3eed28633604';
const ownerId = 'a008aa6d-2aae-4a14-9ecc-348dce8ccfc4';
const operationId = 'acac0db6-47db-481a-a31a-9cd6d8ca32da';
const originalRevision = '7ced9ab3-95c3-46fa-a043-ec4ad16684d6';
const editedRevision = 'b06c8331-2927-49ca-a63e-c64abc253686';

function importInput(): AiRouteImport {
  return {
    routeId,
    ownerId,
    operationId,
    graphVersion: 'test-graph/1',
    stops: [
      { name: 'Площадь', sourceUrl: 'https://www.openstreetmap.org/way/101', position: { lon: 84.95, lat: 56.48 } },
      { name: 'Музей', sourceUrl: 'https://www.openstreetmap.org/node/102', position: { lon: 84.951, lat: 56.481 } },
      { name: 'Сквер', sourceUrl: 'https://www.openstreetmap.org/relation/103', position: { lon: 84.952, lat: 56.482 } },
    ],
    segments: [
      { geometry: [[84.9501, 56.48], [84.9504, 56.4804], [84.9511, 56.481]], distance_m: 135.7, duration_s: 123.6 },
      { geometry: [[84.9511, 56.481], [84.9521, 56.482]], distance_m: 129.3, duration_s: 107.2 },
    ],
  };
}

function fixture() {
  const state: {
    head?: string;
    receipt?: { kind: string; request_hash: string; result_version: string };
  } = {};
  const query = vi.fn(async (sql: string, args?: unknown[]) => {
    if (sql.includes('LEFT JOIN geo.route_geometry_versions')) {
      return { rows: state.head ? [{ revision_id: state.head, version: state.head === originalRevision ? '1' : '2' }] : [] };
    }
    if (sql.includes('SELECT kind, request_hash')) {
      return { rows: state.receipt ? [state.receipt] : [] };
    }
    if (sql.includes('INSERT INTO geo.route_geometry_versions') || sql.includes('FROM geo.route_geometry_versions WHERE route_id = $1 AND version = $2 AND sealed')) {
      return { rows: [{ revision_id: originalRevision, version: '1' }] };
    }
    if (sql.includes('INSERT INTO geo.route_edit_operations')) {
      state.receipt = { kind: String(args?.[7]), request_hash: String(args?.[4]), result_version: String(args?.[6]) };
    }
    return { rows: [] };
  });
  const transaction = vi.fn(async <T>(run: (client: PoolClient) => Promise<T>) => run({ query } as unknown as PoolClient));
  const imports = new AiRouteImports({ transaction } as unknown as GeoDatabase);
  return {
    imports,
    query,
    state,
    transaction,
  };
}

describe('confirmed preview geometry import', () => {
  it('saves exact linework, snapped points and source URLs on a sealed initial revision', async () => {
    const { imports, query } = fixture();

    await expect(imports.write(importInput())).resolves.toBe(originalRevision);

    const points = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO geo.route_points'))?.[1];
    expect(JSON.parse(String(points?.[2]))).toEqual([
      expect.objectContaining({
        requested_geom: 'SRID=4326;POINT(84.95 56.48)',
        snapped_geom: 'SRID=4326;POINT(84.9501 56.48)',
        point_type: 'start',
        description: expect.stringContaining('https://www.openstreetmap.org/way/101'),
      }),
      expect.objectContaining({
        geom: 'SRID=4326;POINT(84.9511 56.481)',
        point_type: 'waypoint',
        description: expect.stringContaining('https://www.openstreetmap.org/node/102'),
      }),
      expect.objectContaining({ point_type: 'finish' }),
    ]);

    const tracks = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO geo.tracks'))?.[1];
    expect(JSON.parse(String(tracks?.[2]))).toEqual([
      expect.objectContaining({
        geom: 'SRID=4326;LINESTRING(84.9501 56.48,84.9504 56.4804,84.9511 56.481)',
        estimated_duration_s: 124,
        distance_m: 135.7,
        build_mode: 'automatic',
        transport_mode: 'foot',
        status: 'ready',
        routing_provider: 'valhalla',
        route_source_version: 'test-graph/1',
        elevation_profile: null,
      }),
      expect.objectContaining({ estimated_duration_s: 107, distance_m: 129.3 }),
    ]);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('SET sealed_at = clock_timestamp()'),
      [routeId, '1'],
    );
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO geo.route_edit_operations'),
      [expect.any(String), routeId, ownerId, operationId, expect.stringMatching(/^[a-f0-9]{64}$/u), null, '1', 'replace', expect.any(String)],
    );
  });

  it('replays the original sealed revision after editing the current head', async () => {
    const { imports, query, state } = fixture();
    await imports.write(importInput());
    state.head = editedRevision;
    query.mockClear();

    await expect(imports.write(importInput())).resolves.toBe(originalRevision);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining('AND version = $2 AND sealed'),
      [routeId, '1'],
    );
    expect(query).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO geo.route_geometry_versions'), expect.anything());
    expect(query).not.toHaveBeenCalledWith(expect.stringContaining('SET head_version'), expect.anything());
  });

  it('refuses to write into an existing route or reuse a receipt for different geometry', async () => {
    const existing = fixture();
    existing.state.head = editedRevision;
    await expect(existing.imports.write(importInput())).rejects.toMatchObject({ code: 'ROUTE_REVISION_CONFLICT' });

    const changed = fixture();
    await changed.imports.write(importInput());
    const input = importInput();
    await expect(changed.imports.write({
      ...input,
      segments: [
        { ...input.segments[0]!, duration_s: 23 },
        input.segments[1]!,
      ],
    })).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('rejects gaps, excessive snapping and unapproved source URLs before persistence', async () => {
    const { imports, transaction } = fixture();
    const input = importInput();
    await expect(imports.write({
      ...input,
      segments: [input.segments[0]!, { ...input.segments[1]!, geometry: [[84.9512, 56.481], [84.9521, 56.482]] }],
    })).rejects.toMatchObject({ code: 'INVALID_ROUTE_TOPOLOGY' });
    await expect(imports.write({
      ...input,
      stops: [{ ...input.stops[0]!, position: { lon: 84.9, lat: 56.48 } }, ...input.stops.slice(1)],
    })).rejects.toMatchObject({ code: 'INVALID_ROUTE_TOPOLOGY' });
    await expect(imports.write({
      ...input,
      stops: [{ ...input.stops[0]!, sourceUrl: 'https://www.openstreetmap.org.example/node/101' }, ...input.stops.slice(1)],
    })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(imports.write({
      ...input,
      stops: null,
    } as unknown as AiRouteImport)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(transaction).not.toHaveBeenCalled();
  });
});
