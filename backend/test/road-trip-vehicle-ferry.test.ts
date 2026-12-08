import { randomUUID } from 'node:crypto';
import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { AiPreviewConfirmation } from '../src/ai/ai-preview-confirmation.js';
import {
  AiPreviewVersions,
  earliestFerryDeadline,
} from '../src/ai/ai-preview-versions.js';
import { AiRoadTripDialog } from '../src/ai/ai-road-trip-dialog.js';
import { AiRoadTripPlanner } from '../src/ai/ai-road-trip-planner.js';
import type { AiRoadTripCity } from '../src/ai/preview-providers.js';
import { moveFerryDate } from '../src/ai/road-trip-vehicle-ferry.js';
import type { VehicleFerryProvider } from '../src/ai/road-trip-vehicle-ferry.js';
import { createTestVehicleFerry } from '../src/ai/test-vehicle-ferry.js';
import type {
  Preview,
  PreviewRequest,
} from '../src/geo/providers/index.js';

const signal = new AbortController().signal;
const owner = randomUUID();
const outbound = moveFerryDate(new Date().toISOString().slice(0, 10), 2);
const returnDate = moveFerryDate(outbound, 1);
const startText = 'Автопутешествие Томск → Мельниково, на 1 день, только туда, без бюджета, без топлива';
const cities: readonly AiRoadTripCity[] = [
  {
    id: randomUUID(),
    name: 'Томск',
    position: { lon: 84.97, lat: 56.48 },
    sourceUrl: 'https://www.openstreetmap.org/node/1',
    area: 'Томск',
    country: 'Россия',
    countryCode: 'RU',
    category: 'city',
  },
  {
    id: randomUUID(),
    name: 'Мельниково',
    position: { lon: 84.09, lat: 56.56 },
    sourceUrl: 'https://www.openstreetmap.org/node/2',
    area: 'Мельниково',
    country: 'Россия',
    countryCode: 'RU',
    category: 'city',
  },
];

function fixture() {
  return createTestVehicleFerry(Date.now, { outbound, return: returnDate });
}

function dialog(provider = fixture()) {
  return new AiRoadTripDialog(Buffer.alloc(32, 1), undefined, undefined, undefined, provider);
}

function message(text: string, roadTripToken?: string) {
  return { messages: [{ role: 'user' as const, text }], roadTripToken };
}

function planner(provider: VehicleFerryProvider, options: { noDryRoad?: boolean; lateBoarding?: boolean } = {}) {
  const preview = vi.fn(async ({ from, to }: PreviewRequest): Promise<Preview> => {
    const dryRoad = from.lon === cities[0]!.position.lon && to.lon === cities[1]!.position.lon;
    const unavailable = dryRoad && options.noDryRoad;
    return {
      status: unavailable ? 'unavailable' : 'available',
      from: { requested: from, snapped: from, distance_m: 0 },
      to: { requested: to, snapped: to, distance_m: 0 },
      provider: 'valhalla',
      alternatives: [],
      graph_version: 'test-graph',
      geometry: unavailable ? null : [[from.lon, from.lat], [to.lon, to.lat]],
      duration_s: unavailable ? null : !dryRoad && options.lateBoarding ? 15_000 : to.lon > 84.9 ? 3_600 : 7_200,
      distance_m: unavailable ? null : to.lon > 84.9 ? 40_000 : 90_000,
      borders: [],
      toll: false,
    };
  });
  const hotel = {
    ...cities[1]!,
    id: randomUUID(),
    name: 'Гостиница',
    category: 'hotel',
    position: { lon: 84.1, lat: 56.56 },
  };
  return new AiRoadTripPlanner({ resolveRoadTripCity: async name => cities.find(city => city.name === name)!, findOvernightHotels: async () => [hotel] },
    { preview, routingGraph: async () => 'test-graph' }, 0, undefined, undefined, undefined, undefined, provider);
}

async function selectedContext(provider: VehicleFerryProvider, date = outbound) {
  const roadTrip = dialog(provider);
  const initial = await roadTrip.interpret(owner, message(startText), signal);
  const selected = await roadTrip.interpret(owner, message(`Добавь тестовый паром на ${date}, легковой автомобиль без прицепа`, initial?.context_token), signal);
  return roadTrip.readyContext(owner, selected!.context_token);
}

describe('confirmed vehicle ferry', () => {
  it('offers a ferry for the direction and asks for date and permitted vehicle', async () => {
    const roadTrip = dialog();
    const offered = await roadTrip.interpret(owner, message(startText), signal);
    expect(offered).toMatchObject({ ferry_offer: { name: 'Тестовый паром через Томь' } });
    const requested = await roadTrip.interpret(owner, message('Добавь автомобильный паром', offered!.context_token), signal);
    expect(requested).toMatchObject({ ferry_question: 'service_date', context: { ferry_requested: true } });
    expect(() => roadTrip.readyContext(owner, requested!.context_token)).toThrow();
    const dated = await roadTrip.interpret(owner, message(outbound, requested!.context_token), signal);
    expect(dated).toMatchObject({ ferry_question: 'vehicle' });
    const ready = await roadTrip.interpret(owner, message('Легковой автомобиль без прицепа', dated!.context_token), signal);
    expect(ready).toMatchObject({ requires_preview: true });
    expect(roadTrip.readyContext(owner, ready!.context_token).ferry).toMatchObject({ serviceDate: outbound, vehicle: 'passenger_without_trailer' });
    const canceled = await roadTrip.interpret(owner, message('Продолжить без парома', ready!.context_token), signal);
    expect(canceled?.ferry_offer).toBeUndefined();
    expect(roadTrip.readyContext(owner, canceled!.context_token).ferry).toBeUndefined();
  });

  it('builds ordered road and water sections with no dry through route and charges fuel only for roads', async () => {
    const provider = fixture();
    const context = await selectedContext(provider);
    const plan = await planner(provider, { noDryRoad: true }).preview({
      ...context,
      fuel_in_budget: true,
      fuel_type: 'gasoline',
      consumption_per_100km: 8,
    }, signal, owner);
    expect(plan.roadTrip?.ferry_status).toBe('confirmed');
    expect(plan.days[0]?.localDate).toBe(outbound);
    expect(plan.days[0]?.ferryWaitSeconds).toBe(10_800);
    const [approach, water, exit] = plan.days[0]!.sections;
    expect([approach?.transportMode, water?.transportMode, exit?.transportMode]).toEqual(['car', 'ferry', 'car']);
    expect(approach?.geometry.at(-1)).toEqual(water?.geometry[0]);
    expect(water?.geometry.at(-1)).toEqual(exit?.geometry[0]);
    expect(plan.roadTrip?.budget.lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ category: 'fuel', quantity: 10.4 }),
      expect.objectContaining({ category: 'ferry', status: 'estimated', amount: 1_200 }),
    ]));
    expect(await provider.recheck(randomUUID(), water!.ferry!, water!.geometry, signal)).toBe(false);
  });

  it('accepts a direct ferry request in a new direction and asks for a fresh check when requested', async () => {
    const roadTrip = dialog();
    const requested = await roadTrip.interpret(owner, message(`${startText}. Добавь тестовый паром на ${outbound}, легковой автомобиль без прицепа`), signal);
    expect(requested).toMatchObject({ context: { ferry_requested: true } });
    expect(requested?.ferry_offer).toBeUndefined();
    expect(roadTrip.readyContext(owner, requested!.context_token)).toMatchObject({ ferry: { serviceDate: outbound } });
    const refreshed = await roadTrip.interpret(owner, message('Перепроверь паром', requested!.context_token), signal);
    expect(refreshed).toMatchObject({ requires_preview: true });
  });

  it('clarifies the vehicle again when the traveler gives conflicting trailer information', async () => {
    const roadTrip = dialog();
    const offered = await roadTrip.interpret(owner, message(startText), signal);
    const requested = await roadTrip.interpret(owner, message(`Добавь автомобильный паром на ${outbound}; легковая машина без прицепа, но поеду с прицепом`, offered!.context_token), signal);
    expect(requested).toMatchObject({ ferry_question: 'vehicle' });
    expect(() => roadTrip.readyContext(owner, requested!.context_token)).toThrow();
  });

  it('checks independent service dates and distinct proofs in a round trip', async () => {
    const provider = fixture();
    const context = await selectedContext(provider);
    const roundTrip = {
      ...context,
      duration_days: 2,
      round_trip: true,
      ferry: { ...context.ferry!, returnDate },
    };
    const ready = await planner(provider).preview(roundTrip, signal, owner);
    expect(ready.roadTrip).toMatchObject({ ferry_status: 'confirmed', round_trip: true });
    expect(ready.days.map(day => day.localDate)).toEqual([outbound, returnDate]);
    const [there, back] = ready.days.flatMap(day => day.sections.flatMap(section => section.ferry ?? []));
    expect(there?.proofId).not.toBe(back?.proofId);
    expect(there?.fromTerminalId).toBe(back?.toTerminalId);
    expect(there?.toTerminalId).toBe(back?.fromTerminalId);
    const unavailable = await planner(provider).preview({ ...roundTrip, ferry: { ...roundTrip.ferry, returnDate: outbound } }, signal, owner);
    expect(unavailable.roadTrip).toMatchObject({ ferry_status: 'unconfirmed' });
  });

  it('keeps the import hidden if the first ferry expires while the second ferry is rechecked', async () => {
    const original = fixture();
    const context = await selectedContext(original);
    const preview = await planner(original).preview({
      ...context,
      round_trip: true,
      duration_days: 2,
      ferry: { ...context.ferry!, returnDate },
    }, signal, owner);
    const deadline = earliestFerryDeadline(preview.days)!;
    const versions = new AiPreviewVersions(Buffer.alloc(32, 1));
    const issued = versions.issue(owner, preview);
    const clock = vi.spyOn(Date, 'now');
    const recheck = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockImplementationOnce(async () => {
      clock.mockReturnValue(deadline);
      return true;
    });
    const finish = vi.fn().mockResolvedValue(randomUUID());
    const write = vi.fn().mockResolvedValue(randomUUID());
    const confirmation = new AiPreviewConfirmation(versions, {
      find: async () => undefined,
      reserve: async () => ({ tripId: randomUUID(), ready: false, days: preview.days.map(() => ({ dayId: randomUUID(), routeId: randomUUID() })) }),
      finish,
    }, { write }, { routingGraph: async () => preview.graphVersion }, 0, { ...original, recheck });
    try {
      await expect(confirmation.confirm({ userId: owner, confirmSession: async () => {} }, issued.version_token)).rejects.toMatchObject({ code: 'AI_PREVIEW_STALE' });
      expect(write).toHaveBeenCalledTimes(2);
      expect(recheck).toHaveBeenCalledTimes(4);
      expect(finish).not.toHaveBeenCalled();
    }
    finally {
      clock.mockRestore();
    }
  });

  it('falls back to the dry route when the source has no seat or boarding would be missed', async () => {
    const provider = fixture();
    const unavailable = await planner(provider).preview(await selectedContext(provider, moveFerryDate(outbound, 3)), signal, owner);
    expect(unavailable.roadTrip).toMatchObject({ ferry_status: 'unconfirmed', save_unavailable: 'ferry' });
    const late = await planner(provider, { lateBoarding: true }).preview(await selectedContext(provider), signal, owner);
    expect(late.roadTrip).toMatchObject({ ferry_status: 'does_not_fit', save_unavailable: 'ferry' });
    expect(late.days[0]?.sections).toHaveLength(1);
  });

  it('explains why the plan is unavailable if neither the ferry nor a dry route can be verified', async () => {
    const provider = fixture();
    const context = await selectedContext(provider, moveFerryDate(outbound, 3));
    await expect(planner(provider, { noDryRoad: true }).preview(context, signal, owner))
      .rejects.toMatchObject({ code: 'AI_ROAD_TRIP_FERRY_UNAVAILABLE' });
    await expect(planner(provider, { noDryRoad: true }).preview({ ...context, round_trip: true }, signal, owner))
      .rejects.toMatchObject({ code: 'AI_ROAD_TRIP_FERRY_UNAVAILABLE' });
  });

  it('rejects a provider proof if its ordered terminals differ from the selected direction', async () => {
    const original = fixture();
    const provider = { ...original, async check(...args: Parameters<VehicleFerryProvider['check']>) {
      const current = await original.check(...args);
      return current && {
        ...current,
        from: current.to,
        to: current.from,
        geometry: current.geometry.toReversed(),
        facts: { ...current.facts, fromTerminalId: current.to.id, toTerminalId: current.from.id },
      };
    } };
    const plan = await planner(provider).preview(await selectedContext(provider), signal, owner);
    expect(plan.roadTrip).toMatchObject({ ferry_status: 'unconfirmed' });
  });

  it('leaves the fare unknown and the draft unavailable under a strict budget', async () => {
    const original = fixture();
    const provider = { ...original, async check(...args: Parameters<VehicleFerryProvider['check']>) {
      const current = await original.check(...args);
      return current && { ...current, price: undefined };
    } };
    const context = await selectedContext(provider);
    const plan = await planner(provider).preview({
      ...context,
      budget_amount: 1_000,
      budget_currency: 'RUB',
      budget_limit: true,
    }, signal, owner);
    expect(plan.roadTrip).toMatchObject({ ferry_status: 'confirmed', save_unavailable: 'budget', budget: { status: 'limit_unverified' } });
    expect(plan.roadTrip?.budget.lines).toContainEqual({ category: 'ferry', status: 'unknown' });
  });
});
