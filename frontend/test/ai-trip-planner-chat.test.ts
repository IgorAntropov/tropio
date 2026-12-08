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
const roadDetails: NonNullable<typeof result.road_trip> = {
  round_trip: true,
  detours: [],
  budget: {
    limit: false,
    status: 'partial',
    nights: 2,
    lines: [],
  },
};
const roadPreview = {
  ...result,
  version_id: 'road-version',
  version_token: 'road-preview-token',
  city: 'Челябинск',
  origin_city: 'Томск',
  road_trip: roadDetails,
};
const readyRoadTrip = {
  action: 'road_trip',
  context_token: 'road-token-2',
  context: {
    origin: 'Томск',
    destination: 'Челябинск',
    round_trip: true,
    budget_open: true,
  },
} as const;
let scope: ReturnType<typeof effectScope>;

beforeEach(() => {
  open.value = true;
  scope = effectScope();
  vi.spyOn(identityApi, 'me').mockResolvedValue({ id: 'user', csrf_token: 'csrf' } as Awaited<ReturnType<typeof identityApi.me>>);
});

afterEach(() => {
  scope.stop();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('offers a ferry before building a route and waits for the missing date', async () => {
  vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce({ ...readyRoadTrip, ferry_offer: { name: 'Тестовая переправа' } })
    .mockResolvedValueOnce({
      ...readyRoadTrip,
      context_token: 'ferry-token',
      context: { ...readyRoadTrip.context, ferry_requested: true },
      ferry_question: 'service_date',
    })
    .mockResolvedValueOnce({
      ...readyRoadTrip,
      context_token: 'ferry-ready-token',
      context: { ...readyRoadTrip.context, ferry_requested: true },
      requires_preview: true,
    });
  const previewRoad = vi.spyOn(aiTripApi, 'previewRoadTrip').mockResolvedValueOnce(roadPreview);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Придумай автопутешествие');
  expect(chat.messages.value).toContainEqual(expect.objectContaining({ reply: 'roadTrip', ferryOffer: { name: 'Тестовая переправа' } }));
  expect(previewRoad).not.toHaveBeenCalled();
  await chat.send('Добавь автомобильный паром');
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'roadTrip', ferryQuestion: 'service_date' });
  expect(previewRoad).not.toHaveBeenCalled();
  expect(chat.canSave.value).toBe(false);
  await chat.send('На 15 июля 2027, легковой автомобиль без прицепа');
  expect(previewRoad).toHaveBeenCalledExactlyOnceWith({ road_trip_token: 'ferry-ready-token' }, expect.anything());
});

it.each(['budget', 'duration'] as const)('retains the road-trip context, replaces the old preview and disables save for %s', async (saveUnavailable) => {
  const preview = vi.spyOn(aiTripApi, 'preview').mockResolvedValueOnce({ ...result, version_token: 'old-preview' });
  const confirm = vi.spyOn(aiTripApi, 'confirm');
  const context = { duration_days: 10, max_detour_km: 20 };
  const first = {
    action: 'road_trip',
    context_token: 'road-token-1',
    context,
    question: 'return',
  } as const;
  const second = { action: 'road_trip', context_token: 'road-token-2', context: {
    ...context,
    round_trip: true,
    origin: 'Томск',
    budget_open: true,
  } } as const;
  const interpret = vi.spyOn(aiTripApi, 'interpret').mockResolvedValueOnce(first).mockResolvedValueOnce(second);
  const blockedRoad = { ...roadPreview, road_trip: { ...roadDetails, save_unavailable: saveUnavailable } };
  const previewRoad = vi.spyOn(aiTripApi, 'previewRoadTrip').mockResolvedValueOnce(blockedRoad);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Прага');
  expect(chat.canSave.value).toBe(true);
  await chat.send('Придумай автопутешествие на десять дней');
  expect(chat.preview.value).toBeNull();
  expect(chat.canSave.value).toBe(false);
  expect(previewRoad).not.toHaveBeenCalled();
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'roadTrip', context, question: 'return' });
  expect(interpret.mock.calls[0]?.[0]).toHaveProperty('version_token', 'old-preview');

  await chat.send('С возвращением, выезжаю из Томска, бюджет свободный');
  expect(interpret.mock.calls[1]?.[0]).toMatchObject({
    road_trip_token: 'road-token-1',
    messages: [{ role: 'user', text: 'С возвращением, выезжаю из Томска, бюджет свободный' }],
  });
  expect(interpret.mock.calls[1]?.[0]).not.toHaveProperty('version_token');
  expect(interpret.mock.calls[1]?.[1]).toMatchObject({ csrf: 'csrf', signal: expect.any(AbortSignal) });
  expect(previewRoad).toHaveBeenCalledWith({ road_trip_token: 'road-token-2' }, { csrf: 'csrf', signal: expect.any(AbortSignal) });
  expect(chat.preview.value).toEqual(blockedRoad);
  expect(chat.canSave.value).toBe(false);
  expect(chat.messages.value.at(-2)).toMatchObject({ reply: 'roadTrip', context: second.context });
  expect(chat.messages.value.at(-2)).not.toHaveProperty('context_token');
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'roadTripReady' });
  await chat.save();
  expect(preview).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
});

it('allows saving an eligible road preview and recalculates through a fresh chat context', async () => {
  const updated = { ...roadPreview, version_id: 'next-road-version', version_token: 'next-road-preview-token' };
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce(readyRoadTrip)
    .mockResolvedValueOnce({ ...readyRoadTrip, context_token: 'road-token-3', context: { ...readyRoadTrip.context, max_detour_km: 30 } });
  const previewRoad = vi.spyOn(aiTripApi, 'previewRoadTrip').mockResolvedValueOnce(roadPreview).mockResolvedValueOnce(updated);
  const roadEdit = vi.spyOn(aiTripApi, 'recalculate');
  const confirm = vi.spyOn(aiTripApi, 'confirm').mockRejectedValueOnce(new EditorResponseError(503, { code: 'DEPENDENCY_UNAVAILABLE' }));
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Придумай автопутешествие');
  expect(chat.preview.value).toEqual(roadPreview);
  expect(chat.collectingRoadTrip.value).toBe(false);
  expect(chat.canSave.value).toBe(true);
  expect(chat.canAdd.value).toBe(false);
  await chat.placeAfter(1, 'stop', 'anchor');
  expect(roadEdit).not.toHaveBeenCalled();

  await chat.send('Увеличь отклонение до 30 км');
  expect(interpret.mock.calls[1]?.[0]).toMatchObject({
    road_trip_token: 'road-token-2',
    version_token: 'road-preview-token',
    messages: [{ role: 'user', text: 'Увеличь отклонение до 30 км' }],
  });
  expect(interpret.mock.calls[1]?.[0]).not.toHaveProperty('road_trip_offer_ids');
  expect(previewRoad.mock.calls[1]?.[0]).toEqual({ road_trip_token: 'road-token-3' });
  expect(chat.preview.value).toEqual(updated);
  await chat.save();
  expect(confirm).toHaveBeenCalledWith({ version_token: updated.version_token }, { csrf: 'csrf', signal: expect.any(AbortSignal) });
});

it('keeps the existing itinerary when a reply changes no road trip conditions', async () => {
  vi.spyOn(aiTripApi, 'interpret').mockResolvedValue(readyRoadTrip);
  const previewRoad = vi.spyOn(aiTripApi, 'previewRoadTrip').mockResolvedValueOnce(roadPreview);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Придумай автопутешествие');
  await chat.send('Спасибо');
  expect(previewRoad).toHaveBeenCalledOnce();
  expect(chat.preview.value).toEqual(roadPreview);
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'roadTripUnchanged' });
});

it('keeps the itinerary and its token while checking crossing dates', async () => {
  const crossingId = '497141b9-9fb0-405e-8e90-0c8d97217eb2';
  const crossing = {
    action: 'crossing_status',
    crossing_id: crossingId,
    name: 'Якутск — Нижний Бестях',
    status: 'unknown',
  } as const;
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce(readyRoadTrip)
    .mockResolvedValueOnce({ ...crossing, question: 'date' })
    .mockResolvedValueOnce({
      ...crossing,
      date: '2027-01-05',
      status: 'planned',
      planned_opening: '2027-01-05',
    })
    .mockResolvedValueOnce(readyRoadTrip)
    .mockResolvedValueOnce(readyRoadTrip);
  const previewRoad = vi.spyOn(aiTripApi, 'previewRoadTrip').mockResolvedValueOnce(roadPreview);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Придумай автопутешествие');
  await chat.send('Работает ли переправа Якутск — Нижний Бестях?');
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'crossingStatus', crossing: { question: 'date' } });
  await chat.send('5 января 2027');
  expect(interpret.mock.calls[2]?.[0]).toMatchObject({
    crossing_context: { crossing_id: crossingId },
    road_trip_token: 'road-token-2',
    version_token: 'road-preview-token',
    messages: [{ role: 'user', text: '5 января 2027' }],
  });
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'crossingStatus', crossing: { status: 'planned', date: '2027-01-05' } });
  expect(chat.preview.value).toEqual(roadPreview);
  expect(chat.canSave.value).toBe(true);
  await chat.send('Спасибо');
  await chat.send('Всё транзитом');
  expect(interpret.mock.calls[4]?.[0]).not.toHaveProperty('crossing_context');
  expect(previewRoad).toHaveBeenCalledOnce();
});

it('sends a first crossing name to dialogue interpretation and clears its date on reset', async () => {
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce({
      action: 'crossing_status',
      status: 'unknown',
      question: 'crossing',
      date: '2027-01-05',
    })
    .mockResolvedValue({ action: 'crossing_status', status: 'unknown', question: 'crossing' });
  const preview = vi.spyOn(aiTripApi, 'preview');
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Переправа Лена 5 января 2027');
  await chat.send('Якутск — Нижний Бестях');
  expect(interpret.mock.calls[1]?.[0]).toMatchObject({ crossing_context: { date: '2027-01-05' } });
  chat.reset();
  await chat.send('Зимник через Лену');
  expect(interpret.mock.calls[2]?.[0]).not.toHaveProperty('crossing_context');
  expect(preview).not.toHaveBeenCalled();
});

it('keeps an expired road preview ineligible for saving after a crossing answer', async () => {
  vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce(readyRoadTrip)
    .mockResolvedValueOnce({ action: 'crossing_status', status: 'unknown', date: '2027-01-05' });
  vi.spyOn(aiTripApi, 'previewRoadTrip').mockResolvedValueOnce(roadPreview);
  const confirm = vi.spyOn(aiTripApi, 'confirm').mockRejectedValueOnce(new EditorResponseError(404, { code: 'NOT_FOUND' }));
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Придумай автопутешествие');
  await chat.save();
  expect(chat.feedback.value).toBe('expired');
  await chat.send('Работает ли переправа через Лену 5 января 2027?');
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'crossingStatus' });
  expect(chat.preview.value).toEqual(roadPreview);
  expect(chat.canSave.value).toBe(false);
  await chat.save();
  expect(confirm).toHaveBeenCalledOnce();
});

it('offers verified stops before showing a road plan and sends the selected names in one turn', async () => {
  const stopOffers = [
    {
      place_id: 'first',
      name: 'Кызыл-Чин',
      source_url: 'https://www.openstreetmap.org/node/1',
      distance_from_route_m: 3000,
      added_distance_m: 5900,
    },
    {
      place_id: 'second',
      name: 'Перевал',
      source_url: 'https://www.openstreetmap.org/node/2',
      distance_from_route_m: 4000,
      added_distance_m: 8000,
    },
  ];
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce({ ...readyRoadTrip, context: { ...readyRoadTrip.context, suggest_stops: true } })
    .mockResolvedValueOnce({ ...readyRoadTrip, context_token: 'selected-road', context: {
      ...readyRoadTrip.context,
      suggest_stops: false,
      stops: stopOffers.map(offer => ({ name: offer.name })),
    } });
  const previewRoad = vi.spyOn(aiTripApi, 'previewRoadTrip')
    .mockResolvedValueOnce({ ...roadPreview, road_trip: { ...roadDetails, stop_offers: stopOffers } })
    .mockResolvedValueOnce(roadPreview);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Придумай автопутешествие');
  expect(chat.preview.value).toBeNull();
  expect(chat.stopOffers.value).toEqual(stopOffers);
  expect(chat.canSave.value).toBe(false);
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'roadTripOffers' });
  await chat.applyStopOffers(['unknown']);
  expect(interpret).toHaveBeenCalledOnce();
  await chat.applyStopOffers(['first', 'second']);
  expect(interpret.mock.calls[1]?.[0]).toMatchObject({
    road_trip_token: 'road-token-2',
    version_token: 'road-preview-token',
    road_trip_offer_ids: ['first', 'second'],
    messages: [{ role: 'user', text: 'Добавь «Кызыл-Чин», «Перевал»' }],
  });
  expect(previewRoad.mock.calls[1]?.[0]).toEqual({ road_trip_token: 'selected-road' });
  expect(chat.stopOffers.value).toEqual([]);
  expect(chat.preview.value).toEqual(roadPreview);
  await chat.applyStopOffers(['first']);
  expect(interpret).toHaveBeenCalledTimes(2);
});

it('keeps a shown plan visible without saving it after a change fails, then shows incomplete stops on retry', async () => {
  const stops = [{ name: 'Ледник Водопадный', visit_minutes: 240 }];
  const unresolved = [{ name: stops[0]!.name, reason: 'unreachable' as const }];
  const incomplete = { ...roadPreview, version_id: 'incomplete', road_trip: {
    ...roadDetails,
    unresolved_stops: unresolved,
    save_unavailable: 'stops' as const,
  } };
  vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce(readyRoadTrip)
    .mockResolvedValueOnce({ ...readyRoadTrip, context_token: 'updated-road', context: { ...readyRoadTrip.context, stops } });
  const confirm = vi.spyOn(aiTripApi, 'confirm');
  vi.spyOn(aiTripApi, 'previewRoadTrip')
    .mockResolvedValueOnce(roadPreview)
    .mockRejectedValueOnce(new EditorResponseError(503, { code: 'DEPENDENCY_UNAVAILABLE' }))
    .mockResolvedValueOnce(incomplete);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Придумай автопутешествие');
  await chat.send('Хочу заехать на ледник Водопадный на четыре часа');
  expect(chat.preview.value).toEqual(roadPreview);
  expect(chat.previousRoadPreview.value).toBe(true);
  expect(chat.canSave.value).toBe(false);
  await chat.save();
  expect(confirm).not.toHaveBeenCalled();

  await chat.build();
  expect(chat.preview.value).toEqual(incomplete);
  expect(chat.previousRoadPreview.value).toBe(false);
  expect(chat.canSave.value).toBe(false);
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'roadTripIncomplete', stops: unresolved });
});

it('recalculates when the same category total is confirmed for a different shown route', async () => {
  const context = { ...readyRoadTrip.context, road_fees_total: { amount: 1500, currency: 'RUB' as const } };
  vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce({ ...readyRoadTrip, context })
    .mockResolvedValueOnce({
      ...readyRoadTrip,
      context,
      context_token: 'bound-expenses',
      requires_preview: true,
    });
  const adjusted = { ...roadPreview, version_token: 'updated-route' };
  const previewRoad = vi.spyOn(aiTripApi, 'previewRoadTrip').mockResolvedValueOnce(roadPreview).mockResolvedValueOnce(adjusted);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;
  await chat.send('Придумай автопутешествие');
  await chat.send('Дорожные сборы всего 1 500 ₽.');
  expect(previewRoad).toHaveBeenCalledTimes(2);
  expect(chat.preview.value).toEqual(adjusted);
});

it('can decline suggestions without adding a stop and continue with the road plan', async () => {
  const stop = {
    place_id: 'stop',
    name: 'Перевал',
    source_url: 'https://www.openstreetmap.org/node/1',
    distance_from_route_m: 3000,
    added_distance_m: 6000,
  };
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce(readyRoadTrip)
    .mockResolvedValueOnce({ ...readyRoadTrip, context_token: 'offer-context', context: { ...readyRoadTrip.context, suggest_stops: true } })
    .mockResolvedValueOnce({ ...readyRoadTrip, context_token: 'transit', context: { ...readyRoadTrip.context, suggest_stops: false } });
  vi.spyOn(aiTripApi, 'previewRoadTrip')
    .mockResolvedValueOnce(roadPreview)
    .mockResolvedValueOnce({ ...roadPreview, road_trip: { ...roadDetails, stop_offers: [stop] } })
    .mockResolvedValueOnce(roadPreview);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Придумай автопутешествие');
  await chat.send('Предложи места по пути');
  expect(chat.previousRoadPreview.value).toBe(true);
  await chat.applyStopOffers([]);
  expect(interpret.mock.calls[2]?.[0]).toMatchObject({
    road_trip_token: 'offer-context',
    messages: [{ role: 'user', text: 'Продолжить транзитом' }],
  });
  expect(interpret.mock.calls[2]?.[0]).not.toHaveProperty('version_token');
  expect(interpret.mock.calls[2]?.[0]).not.toHaveProperty('road_trip_offer_ids');
  expect(chat.stopOffers.value).toEqual([]);
  expect(chat.preview.value).toEqual(roadPreview);
  expect(chat.canSave.value).toBe(true);
});

it('sends an offered clarification to replace the unresolved stop in the current road context', async () => {
  const name = 'Марс';
  const option = 'Марс-1, Республика Алтай';
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce({ ...readyRoadTrip, context: { ...readyRoadTrip.context, stops: [{ name, visit_minutes: 480 }] } })
    .mockResolvedValueOnce({ ...readyRoadTrip, context_token: 'clarified', context: {
      ...readyRoadTrip.context,
      stops: [{ name: option, visit_minutes: 480 }],
    } });
  vi.spyOn(aiTripApi, 'previewRoadTrip').mockResolvedValueOnce({
    ...roadPreview,
    road_trip: { ...roadDetails, save_unavailable: 'stops', unresolved_stops: [{ name, reason: 'ambiguous', options: [option] }] },
  }).mockResolvedValueOnce(roadPreview);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Придумай автопутешествие');
  await chat.refineRoadStop(name, 'Не предложенное место');
  expect(interpret).toHaveBeenCalledOnce();
  await chat.refineRoadStop(name, option);
  expect(interpret.mock.calls[1]?.[0]).toMatchObject({
    road_trip_token: 'road-token-2',
    messages: [{ role: 'user', text: 'Замени «Марс» на «Марс-1, Республика Алтай»' }],
  });
  expect(chat.canSave.value).toBe(true);
});

it('lets the server ask for the city when a compact route names a country', async () => {
  const phrase = 'маршрут томск-монголия';
  const interpret = vi.spyOn(aiTripApi, 'interpret').mockResolvedValueOnce({
    action: 'road_trip',
    context_token: 'country-context',
    context: { origin: 'Томск', destination_country: 'Монголия' },
    question: 'destination_city',
  });
  const preview = vi.spyOn(aiTripApi, 'preview').mockResolvedValueOnce(result);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send(phrase);
  expect(preview).not.toHaveBeenCalled();
  expect(interpret.mock.calls[0]?.[0]).toMatchObject({ messages: [{ role: 'user', text: phrase }] });
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'roadTrip', question: 'destination_city' });
});

it('ignores a cancelled road calculation and can retry the same context', async () => {
  const pending = Promise.withResolvers<typeof roadPreview>();
  vi.spyOn(aiTripApi, 'interpret').mockResolvedValueOnce(readyRoadTrip);
  const previewRoad = vi.spyOn(aiTripApi, 'previewRoadTrip').mockReturnValueOnce(pending.promise).mockResolvedValueOnce(roadPreview);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  const sending = chat.send('Придумай автопутешествие');
  await vi.waitFor(() => expect(previewRoad).toHaveBeenCalledOnce());
  chat.cancel();
  await chat.build();
  pending.resolve({ ...roadPreview, version_id: 'late-version' });
  await sending;
  expect(previewRoad.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  expect(previewRoad.mock.calls[1]?.[0]).toEqual({ road_trip_token: 'road-token-2' });
  expect(chat.preview.value).toEqual(roadPreview);
  expect(chat.messages.value.filter(message => 'reply' in message && message.reply === 'roadTripReady')).toHaveLength(1);
});

it('discards an old road calculation after closing and reopening the chat', async () => {
  const pending = Promise.withResolvers<typeof roadPreview>();
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce(readyRoadTrip)
    .mockResolvedValueOnce({ ...readyRoadTrip, context_token: 'fresh-road-token', question: 'duration' });
  const previewRoad = vi.spyOn(aiTripApi, 'previewRoadTrip').mockReturnValueOnce(pending.promise);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  const sending = chat.send('Придумай автопутешествие');
  await vi.waitFor(() => expect(previewRoad).toHaveBeenCalledOnce());
  open.value = false;
  open.value = true;
  await chat.send('Придумай ещё одно автопутешествие');
  pending.resolve(roadPreview);
  await sending;

  expect(previewRoad.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  expect(interpret.mock.calls[1]?.[0]).not.toHaveProperty('road_trip_token');
  expect(chat.preview.value).toBeNull();
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'roadTrip', question: 'duration' });
});

it('keeps the context for a chat correction if the requested duration is too short', async () => {
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce(readyRoadTrip)
    .mockResolvedValueOnce({ ...readyRoadTrip, context_token: 'longer-road-token', context: { ...readyRoadTrip.context, duration_days: 10 } });
  const previewRoad = vi.spyOn(aiTripApi, 'previewRoadTrip')
    .mockRejectedValueOnce(new EditorResponseError(422, { code: 'AI_TRIP_DURATION_TOO_SHORT' }))
    .mockResolvedValueOnce(roadPreview);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Придумай автопутешествие');
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'roadTripDurationTooShort' });
  expect(chat.preview.value).toBeNull();
  await chat.send('Давай десять дней');
  expect(interpret.mock.calls[1]?.[0]).toMatchObject({ road_trip_token: 'road-token-2' });
  expect(previewRoad.mock.calls[1]?.[0]).toEqual({ road_trip_token: 'longer-road-token' });
  expect(chat.preview.value).toEqual(roadPreview);
});

it.each(['restart', 'close'])('starts a new context after %s', async (action) => {
  const interpret = vi.spyOn(aiTripApi, 'interpret').mockResolvedValue({
    action: 'road_trip',
    context_token: 'old-road-token',
    context: {},
    question: 'duration',
  });
  const preview = vi.spyOn(aiTripApi, 'preview');
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Автопутешествие Томск');
  expect(preview).not.toHaveBeenCalled();
  if (action === 'restart') {
    chat.reset();
  }
  else {
    open.value = false;
    open.value = true;
  }
  await chat.send('Автопоездка на выходных');
  expect(preview).not.toHaveBeenCalled();
  expect(interpret).toHaveBeenCalledTimes(2);
  expect(interpret.mock.calls[1]?.[0]).not.toHaveProperty('road_trip_token');
  expect(interpret.mock.calls[1]?.[0].messages).toEqual([{ role: 'user', text: 'Автопоездка на выходных' }]);
});

it.each(['denied', 'prompt', undefined])('asks for a departure city without requesting browser location for permission %s', async (state) => {
  const getCurrentPosition = vi.fn();
  vi.stubGlobal('navigator', {
    geolocation: { getCurrentPosition },
    ...(state ? { permissions: { query: vi.fn().mockResolvedValue({ state }) } } : {}),
  });
  const interpret = vi.spyOn(aiTripApi, 'interpret').mockResolvedValue({
    action: 'road_trip',
    context_token: 'token',
    context: { round_trip: true },
    question: 'origin',
  });
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Выбери автопутешествие на 10 дней');
  expect(interpret).toHaveBeenCalledOnce();
  expect(getCurrentPosition).not.toHaveBeenCalled();
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'roadTrip', question: 'origin' });
});

it('sends a rounded position once for a granted departure-city lookup and requires confirmation', async () => {
  const getCurrentPosition = vi.fn((success: PositionCallback) => success({ coords: { latitude: 56.489278, longitude: 84.952047 } } as GeolocationPosition));
  const query = vi.fn().mockResolvedValue({ state: 'granted' });
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition }, permissions: { query } });
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce({
      action: 'road_trip',
      context_token: 'before',
      context: {},
      question: 'origin',
    })
    .mockResolvedValueOnce({
      action: 'road_trip',
      context_token: 'suggestion',
      context: {},
      question: 'confirm_origin',
      origin_suggestion: 'Томск',
    })
    .mockResolvedValueOnce({
      action: 'road_trip',
      context_token: 'rejected',
      context: {},
      question: 'origin',
    });
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  expect(getCurrentPosition).not.toHaveBeenCalled();
  await chat.send('Придумай автопутешествие');
  expect(interpret).toHaveBeenCalledTimes(2);
  expect(interpret.mock.calls[1]?.[0]).toMatchObject({ road_trip_token: 'before', road_trip_position: { lat: 56.489, lon: 84.952 } });
  expect(interpret.mock.calls[1]?.[0].messages).toEqual(interpret.mock.calls[0]?.[0].messages);
  expect(chat.messages.value.at(-1)).toMatchObject({
    reply: 'roadTrip',
    question: 'confirm_origin',
    originSuggestion: 'Томск',
    context: {},
  });
  await chat.send('Нет');
  expect(interpret.mock.calls[2]?.[0]).toMatchObject({ road_trip_token: 'suggestion' });
  expect(interpret.mock.calls[2]?.[0]).not.toHaveProperty('road_trip_position');
  expect(getCurrentPosition).toHaveBeenCalledOnce();
  expect(query).toHaveBeenCalledOnce();
});

it('keeps the first context and asks for the city when the lookup fails', async () => {
  const getCurrentPosition = vi.fn((success: PositionCallback) => success({ coords: { latitude: 56.489278, longitude: 84.952047 } } as GeolocationPosition));
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition }, permissions: { query: vi.fn().mockResolvedValue({ state: 'granted' }) } });
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce({
      action: 'road_trip',
      context_token: 'before',
      context: { duration_days: 10 },
      question: 'origin',
    })
    .mockRejectedValueOnce(new EditorResponseError(503, { code: 'DEPENDENCY_UNAVAILABLE' }))
    .mockResolvedValueOnce({
      action: 'road_trip',
      context_token: 'after',
      context: { duration_days: 10, origin: 'Томск' },
      question: 'budget',
    });
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Придумай автопутешествие на десять дней');
  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'roadTrip', question: 'origin', context: { duration_days: 10 } });
  await chat.send('Томск');
  expect(interpret.mock.calls[2]?.[0]).toMatchObject({ road_trip_token: 'before' });
  expect(interpret.mock.calls[2]?.[0]).not.toHaveProperty('road_trip_position');
  expect(getCurrentPosition).toHaveBeenCalledOnce();
});

it('retains the first interpretation when its optional departure-city lookup times out', async () => {
  const interpretationDeadline = new AbortController();
  const locationDeadline = new AbortController();
  vi.spyOn(AbortSignal, 'timeout')
    .mockReturnValueOnce(interpretationDeadline.signal)
    .mockReturnValueOnce(locationDeadline.signal);
  const getCurrentPosition = vi.fn((success: PositionCallback) => success({ coords: { latitude: 56.489278, longitude: 84.952047 } } as GeolocationPosition));
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition }, permissions: { query: vi.fn().mockResolvedValue({ state: 'granted' }) } });
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce({
      action: 'road_trip',
      context_token: 'before',
      context: { duration_days: 10 },
      question: 'origin',
    })
    .mockImplementationOnce((_body, { signal }) => new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    }))
    .mockResolvedValueOnce({
      action: 'road_trip',
      context_token: 'after',
      context: { duration_days: 10, origin: 'Томск' },
      question: 'budget',
    });
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  const sending = chat.send('Придумай автопутешествие на десять дней');
  await vi.waitFor(() => expect(interpret).toHaveBeenCalledTimes(2));
  const lookupSignal = interpret.mock.calls[1]?.[1].signal;
  interpretationDeadline.abort(new DOMException('Interpretation timed out', 'TimeoutError'));
  const lookupSurvived = !lookupSignal?.aborted;
  locationDeadline.abort(new DOMException('Location lookup timed out', 'TimeoutError'));
  await sending;

  expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'roadTrip', question: 'origin', context: { duration_days: 10 } });
  expect(lookupSurvived).toBe(true);
  expect(lookupSignal?.aborted).toBe(true);
  await chat.send('Томск');
  expect(interpret.mock.calls[2]?.[0]).toMatchObject({ road_trip_token: 'before' });
});

it('stops waiting for an unsettled browser permission check once the lookup deadline expires', async () => {
  const locationDeadline = new AbortController();
  vi.spyOn(AbortSignal, 'timeout')
    .mockReturnValueOnce(new AbortController().signal)
    .mockReturnValueOnce(locationDeadline.signal);
  const permission = Promise.withResolvers<{ state: string }>();
  const query = vi.fn().mockReturnValue(permission.promise);
  const getCurrentPosition = vi.fn();
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition }, permissions: { query } });
  vi.spyOn(aiTripApi, 'interpret').mockResolvedValueOnce({
    action: 'road_trip',
    context_token: 'before',
    context: {},
    question: 'origin',
  });
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  const sending = chat.send('Придумай автопутешествие');
  await vi.waitFor(() => expect(query).toHaveBeenCalledOnce());
  locationDeadline.abort(new DOMException('Location lookup timed out', 'TimeoutError'));
  await vi.waitFor(() => expect(chat.messages.value.at(-1)).toMatchObject({ reply: 'roadTrip', question: 'origin' }), { timeout: 200 });
  permission.resolve({ state: 'granted' });
  await sending;
  expect(getCurrentPosition).not.toHaveBeenCalled();
});

it('clears the road-trip context when an interpretation rejects the session', async () => {
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce({
      action: 'road_trip',
      context_token: 'old',
      context: {},
      question: 'duration',
    })
    .mockRejectedValueOnce(new EditorResponseError(403, { code: 'CSRF_REJECTED' }))
    .mockResolvedValueOnce({
      action: 'road_trip',
      context_token: 'new',
      context: {},
      question: 'duration',
    });
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  await chat.send('Хочу автопутешествие');
  await chat.send('Десять дней');
  expect(interpret.mock.calls[1]?.[0]).toMatchObject({ road_trip_token: 'old' });
  expect(chat.sessionBlocked.value).toBe(true);
  expect(chat.collectingRoadTrip.value).toBe(false);
  expect(chat.messages.value).toEqual([]);
  open.value = false;
  open.value = true;
  await chat.send('Придумай автопутешествие');
  expect(interpret.mock.calls[2]?.[0]).not.toHaveProperty('road_trip_token');
});

it.each(['cancel', 'reopen'])('ignores a late city lookup after %s', async (action) => {
  const getCurrentPosition = vi.fn((success: PositionCallback) => success({ coords: { latitude: 56.489278, longitude: 84.952047 } } as GeolocationPosition));
  vi.stubGlobal('navigator', { geolocation: { getCurrentPosition }, permissions: { query: vi.fn().mockResolvedValue({ state: 'granted' }) } });
  const lookup = Promise.withResolvers<Awaited<ReturnType<typeof aiTripApi.interpret>>>();
  const interpret = vi.spyOn(aiTripApi, 'interpret')
    .mockResolvedValueOnce({
      action: 'road_trip',
      context_token: 'old',
      context: {},
      question: 'origin',
    })
    .mockReturnValueOnce(lookup.promise)
    .mockResolvedValueOnce({
      action: 'road_trip',
      context_token: 'fresh',
      context: {},
      question: 'return',
    });
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn(), message => message.reply))!;

  const sending = chat.send('Придумай автопутешествие');
  await vi.waitFor(() => expect(interpret).toHaveBeenCalledTimes(2));
  if (action === 'cancel') {
    chat.cancel();
  }
  else {
    open.value = false;
    open.value = true;
  }
  const messages = [...chat.messages.value];
  lookup.resolve({
    action: 'road_trip',
    context_token: 'stale',
    context: {},
    question: 'confirm_origin',
    origin_suggestion: 'Томск',
  });
  await sending;
  expect(interpret.mock.calls[1]?.[1].signal?.aborted).toBe(true);
  expect(chat.messages.value).toEqual(messages);
  expect(messages.at(-1)).toEqual(action === 'cancel' ? { author: 'trulya', reply: 'dialogCancelled' } : undefined);
  await chat.send('Придумай автопутешествие ещё раз');
  expect(interpret.mock.calls[2]?.[0]).not.toHaveProperty('road_trip_token');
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
