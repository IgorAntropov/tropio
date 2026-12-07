import {
  afterEach,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  ref,
} from 'vue';
import { useAiTripPlanner } from '../src/features/ai-trip-planner/model/use-ai-trip-planner';
import {
  aiTripApi,
  EditorResponseError,
  identityApi,
} from '../src/shared/api';

vi.mock('@fsd/shared/api', () => import('../src/shared/api'));

const open = ref(true);
const result = {
  version_id: 'v1',
  city: 'Прага',
  country: 'Чехия',
  transport_mode: 'foot',
  days: [{ day: 1 }, { day: 2 }, { day: 3 }],
} as Awaited<ReturnType<typeof aiTripApi.preview>>;
let scope: ReturnType<typeof effectScope>;

beforeEach(() => {
  open.value = true;
  scope = effectScope();
  vi.spyOn(identityApi, 'me').mockResolvedValue({ id: 'user', csrf_token: 'csrf' } as Awaited<ReturnType<typeof identityApi.me>>);
});

afterEach(() => {
  scope.stop();
  vi.restoreAllMocks();
});

it('keeps past replies in order while a new calculation runs and after it completes', async () => {
  const calculation = Promise.withResolvers<typeof result>();
  vi.spyOn(aiTripApi, 'preview')
    .mockRejectedValueOnce(new EditorResponseError(422, { code: 'AI_DESTINATION_AMBIGUOUS', destination_options: ['Прага, Чехия'] }))
    .mockReturnValueOnce(calculation.promise);
  const interpret = vi.spyOn(aiTripApi, 'interpret').mockResolvedValueOnce({ action: 'plan', city: 'Прага', country: 'Чехия' });
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Прага');
  const following = chat.send('Чехия');
  const firstTurns = [
    { author: 'user', text: 'Прага' },
    { author: 'trulya', reply: 'destinationAmbiguous', options: ['Прага, Чехия'] },
    { author: 'user', text: 'Чехия' },
  ];
  expect(chat.messages.value).toEqual(firstTurns);
  expect(interpret).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(interpret).toHaveBeenCalledOnce());
  expect(interpret.mock.calls[0]?.[0].messages).toEqual([
    { role: 'user', text: 'Прага' },
    { role: 'assistant', text: 'destinationAmbiguous' },
    { role: 'user', text: 'Чехия' },
  ]);
  calculation.resolve(result);
  await following;
  expect(chat.messages.value).toEqual([...firstTurns, {
    author: 'trulya',
    reply: 'programReady',
    city: 'Прага',
    days: 3,
    transportMode: 'foot',
  }]);
  chat.reset();
  expect(chat.messages.value).toEqual([]);
});

it('leaves a cancellation in the conversation and ignores a late calculation', async () => {
  const calculation = Promise.withResolvers<typeof result>();
  const preview = vi.spyOn(aiTripApi, 'preview').mockReturnValueOnce(calculation.promise);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  const pending = chat.send('Прага');
  await vi.waitFor(() => expect(preview).toHaveBeenCalledOnce());
  chat.cancel();
  calculation.resolve(result);
  await pending;
  expect(chat.messages.value).toEqual([
    { author: 'user', text: 'Прага' },
    { author: 'trulya', reply: 'cancelled' },
  ]);
  expect(chat.preview.value).toBeNull();
  open.value = false;
  expect(chat.messages.value).toEqual([]);
});

it('offers a retry instead of suggesting changing walking interests when intercity routing fails', async () => {
  vi.spyOn(aiTripApi, 'preview').mockRejectedValueOnce(new EditorResponseError(422, { code: 'ROUTE_BUILD_UNAVAILABLE' }));
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('томск челябинск');
  expect(chat.messages.value.at(-1)).toEqual({ author: 'trulya', reply: 'intercityUnavailable' });
  expect(chat.feedback.value).toBe('intercityUnavailable');
});

it('keeps the duration and bicycle profile when the traveler changes interests', async () => {
  const bicyclePlan = {
    ...result,
    city: 'Томск',
    transport_mode: 'bicycle' as const,
    days: result.days.slice(0, 2),
  };
  const walkingPlan = { ...result, city: 'Томск', days: result.days.slice(0, 1) };
  const preview = vi.spyOn(aiTripApi, 'preview')
    .mockResolvedValueOnce(bicyclePlan)
    .mockResolvedValueOnce(bicyclePlan)
    .mockResolvedValueOnce(walkingPlan);
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce({
      action: 'plan',
      city: 'Томск',
      days: 2,
      duration_scope: 'destination',
      transport_mode: 'bicycle',
    })
    .mockResolvedValueOnce({ action: 'update', interests: ['culture'] })
    .mockResolvedValueOnce({
      action: 'update',
      days: 1,
      duration_scope: 'destination',
      transport_mode: 'foot',
    });
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Томск на 2 дня на велосипеде');
  await chat.send('Добавь музеи');

  expect(interpret.mock.calls[0]?.[0].messages.at(-1)?.text).toBe('Томск на 2 дня на велосипеде');
  expect(preview.mock.calls[0]?.[0]).toMatchObject({ days: 2, duration_scope: 'destination', transport_mode: 'bicycle' });
  expect(preview.mock.calls[1]?.[0]).toMatchObject({
    days: 2,
    duration_scope: 'destination',
    transport_mode: 'bicycle',
    interests: ['culture'],
  });
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'programReady', days: 2, transportMode: 'bicycle' });

  await chat.send('Сделай на один день пешком');
  expect(preview.mock.calls[2]?.[0]).toMatchObject({
    days: 1,
    duration_scope: 'destination',
    transport_mode: 'foot',
    interests: ['culture'],
  });
  expect(chat.preview.value).toBe(walkingPlan);
});

it('interprets the full duration of an explicit intercity request and accepts a longer stay after a short-duration error', async () => {
  const roadPlan = {
    ...result,
    city: 'Челябинск',
    origin_city: 'Томск',
    days: [...result.days, { ...result.days[2]!, day: 4 }],
  };
  const preview = vi.spyOn(aiTripApi, 'preview')
    .mockRejectedValueOnce(new EditorResponseError(422, { code: 'AI_TRIP_DURATION_TOO_SHORT' }))
    .mockResolvedValueOnce(roadPlan);
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce({
      action: 'plan',
      city: 'Челябинск',
      origin: { city: 'Томск' },
      days: 3,
      duration_scope: 'trip',
      transport_mode: 'foot',
    })
    .mockResolvedValueOnce({ action: 'update', days: 4, duration_scope: 'trip' });
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Из Томска в Челябинск на три дня пешком');
  expect(interpret).toHaveBeenCalledOnce();
  expect(preview.mock.calls[0]?.[0]).toMatchObject({ days: 3, duration_scope: 'trip', origin: { city: 'Томск' } });
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'durationTooShort' });
  expect(chat.canSave.value).toBe(false);

  await chat.send('Тогда на 4 дня');
  expect(preview.mock.calls[1]?.[0]).toMatchObject({ days: 4, duration_scope: 'trip', origin: { city: 'Томск' } });
  expect(chat.preview.value).toBe(roadPlan);
});

it('rebuilds the whole preview when a borderless follow-up also changes its duration', async () => {
  const first = { ...result, version_token: 'signed-plan' };
  const withBorderAvoidance = { ...first, avoid_borders: true as const, days: first.days.slice(0, 1) };
  const preview = vi.spyOn(aiTripApi, 'preview').mockResolvedValueOnce(first).mockResolvedValueOnce(withBorderAvoidance);
  const reroute = vi.spyOn(aiTripApi, 'avoidBorders');
  vi.spyOn(aiTripApi, 'interpret').mockResolvedValueOnce({
    action: 'update',
    avoid_borders: true,
    days: 1,
    duration_scope: 'destination',
  });
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Прага');
  await chat.send('Сделай на один день без пересечения границ');

  expect(reroute).not.toHaveBeenCalled();
  expect(preview.mock.calls[1]?.[0]).toMatchObject({ days: 1, duration_scope: 'destination', avoid_borders: true });
  expect(chat.preview.value).toBe(withBorderAvoidance);
});

it('uses the dialogue and the displayed version to apply a borderless follow-up', async () => {
  const original = {
    ...result,
    city: 'Екатеринбург',
    country: 'Россия',
    origin_city: 'Томск',
    version_token: 'signed-first-plan',
  };
  const borderless = {
    ...original,
    version_id: 'v2',
    version_token: 'signed-second-plan',
    avoid_borders: true as const,
    border_data: 'available' as const,
    borders: [],
  };
  const calculation = Promise.withResolvers<typeof borderless>();
  const preview = vi.spyOn(aiTripApi, 'preview').mockResolvedValueOnce(original);
  const interpret = vi.spyOn(aiTripApi, 'interpret').mockResolvedValueOnce({ action: 'update', avoid_borders: true });
  const reroute = vi.spyOn(aiTripApi, 'avoidBorders').mockReturnValueOnce(calculation.promise);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply === 'programReady'
    ? `Составила маршрут ${message.originCity} → ${message.city}.`
    : message.reply))!;

  await chat.send('из томска в екатеринбург');
  const following = chat.send('а можно проложить маршрут без пересечения границ?');
  await vi.waitFor(() => expect(reroute).toHaveBeenCalledOnce());
  expect(interpret.mock.calls[0]?.[0]).toEqual({
    messages: [
      { role: 'user', text: 'из томска в екатеринбург' },
      { role: 'assistant', text: 'Составила маршрут Томск → Екатеринбург.' },
      { role: 'user', text: 'а можно проложить маршрут без пересечения границ?' },
    ],
    version_token: original.version_token,
  });
  expect(reroute.mock.calls[0]?.[0]).toEqual({ version_token: original.version_token });
  expect(preview).toHaveBeenCalledOnce();
  expect(chat.preview.value).toBe(original);
  expect(chat.canSave.value).toBe(false);
  calculation.resolve(borderless);
  await following;
  expect(chat.preview.value).toBe(borderless);
  expect(chat.messages.value.at(-1)).toEqual({ author: 'trulya', reply: 'borderlessReady' });
});

it('keeps the previous version and explains when a borderless route cannot be confirmed', async () => {
  vi.spyOn(aiTripApi, 'preview').mockResolvedValueOnce(result);
  vi.spyOn(aiTripApi, 'interpret').mockResolvedValueOnce({ action: 'update', avoid_borders: true });
  vi.spyOn(aiTripApi, 'avoidBorders').mockRejectedValueOnce(new EditorResponseError(422, { code: 'ROUTE_BUILD_UNAVAILABLE' }));
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Прага');
  await chat.send('а если не пересекать границу?');

  expect(chat.preview.value).toBe(result);
  expect(chat.messages.value.at(-1)).toEqual({ author: 'trulya', reply: 'borderlessUnavailable' });
  expect(chat.canSave.value).toBe(true);
});

it('applies a contextual placement and asks for clarification only when the action is uncertain', async () => {
  const first = {
    ...result,
    version_token: 'signed-plan',
    days: [{ day: 1, stops: [{ id: 'start' }, { id: 'end' }], suggestions: [{ id: 'cafe' }] }],
  } as typeof result;
  const changed = {
    ...first,
    version_id: 'v2',
    days: [{ day: 1, stops: [{ id: 'start' }, { id: 'cafe' }, { id: 'end' }] }],
  } as typeof result;
  const preview = vi.spyOn(aiTripApi, 'preview').mockResolvedValueOnce(first);
  vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce({ action: 'clarify', reason: 'place' })
    .mockResolvedValueOnce({
      action: 'add_place',
      day: 1,
      place_id: 'cafe',
      after_stop_id: 'start',
    });
  const place = vi.spyOn(aiTripApi, 'recalculate').mockResolvedValueOnce(changed);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Прага');
  await chat.send('Добавь кофейню');
  expect(chat.messages.value.at(-1)).toEqual({ author: 'trulya', reply: 'clarifyPlace' });
  await chat.send('После первой остановки в первый день');
  expect(preview).toHaveBeenCalledOnce();
  expect(place.mock.calls[0]?.[0]).toEqual({
    version_token: 'signed-plan',
    day: 1,
    place_id: 'cafe',
    after_stop_id: 'start',
  });
  expect(chat.preview.value).toBe(changed);
  expect(chat.messages.value.at(-1)).toEqual({ author: 'trulya', reply: 'placeUpdated', day: 1 });
});

it('cancels the borderless lookup without offering to repeat the old calculation', async () => {
  const calculation = Promise.withResolvers<typeof result>();
  const preview = vi.spyOn(aiTripApi, 'preview').mockResolvedValueOnce(result);
  vi.spyOn(aiTripApi, 'interpret').mockResolvedValueOnce({ action: 'update', avoid_borders: true });
  const reroute = vi.spyOn(aiTripApi, 'avoidBorders').mockReturnValueOnce(calculation.promise);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Прага');
  const pending = chat.send('Пересчитай без границ');
  await vi.waitFor(() => expect(reroute).toHaveBeenCalledOnce());
  chat.cancel();
  calculation.resolve(result);
  await pending;

  expect(chat.messages.value.at(-1)).toEqual({ author: 'trulya', reply: 'borderlessCancelled' });
  expect(chat.feedback.value).toBeUndefined();
  expect(chat.preview.value).toBe(result);
  expect(preview).toHaveBeenCalledOnce();
});
