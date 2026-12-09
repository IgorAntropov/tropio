import {
  describe,
  expect,
  it,
} from 'vitest';
import type { Track } from '../src/shared/api';
import { planRouteReorder } from '../src/pages/route-editor/model/route-reorder-plan';

const track = (from: string, to: string, transport: Track['transport_mode'], mode: Track['build_mode']) => ({
  track_id: `${from}${to}`,
  start_point_id: from,
  end_point_id: to,
  transport_mode: transport,
  build_mode: mode,
});
const original = [track('A', 'B', 'car', 'automatic'), track('B', 'C', 'foot', 'straight'), track('C', 'D', 'bicycle', 'straight')];
const defaults = { transportMode: 'car', buildMode: 'automatic' } as const;

describe('planning point reorder', () => {
  it('keeps directed tracks and uses the reversed pair before other settings', () => {
    const result = planRouteReorder(['C', 'B', 'A', 'D'], original, defaults);
    expect(result.connections.map(({ id, transportMode, buildMode }) => [id, transportMode, buildMode])).toEqual([
      ['C:B', 'foot', 'straight'], ['B:A', 'car', 'automatic'], ['A:D', undefined, undefined],
    ]);
    expect(planRouteReorder(['C', 'D', 'A', 'B'], original, defaults).disappearing.map(item => item.track_id)).toEqual(['BC']);
  });

  it('fills independent settings from one source and uses defaults for a pair without sources', () => {
    const result = planRouteReorder(['D', 'A', 'C', 'B'], original, defaults);
    expect(result.connections.map(({ id, transportMode, buildMode }) => [id, transportMode, buildMode])).toEqual([
      ['D:A', 'car', 'automatic'], ['A:C', undefined, undefined], ['C:B', 'foot', 'straight'],
    ]);
    expect(planRouteReorder(['A', 'D', 'B', 'C'], [track('A', 'B', 'foot', 'straight'), ...original.slice(1)], defaults)
      .connections[0]).toMatchObject({ buildMode: 'straight', transportMode: undefined });
  });
});
