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
const result = { version_id: 'v1', city: 'Прага', country: 'Чехия' } as Awaited<ReturnType<typeof aiTripApi.preview>>;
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
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn()))!;

  await chat.send('Прага');
  const following = chat.send('Прага, Чехия');
  const firstTurns = [
    { author: 'user', text: 'Прага' },
    { author: 'trulya', reply: 'destinationAmbiguous', options: ['Прага, Чехия'] },
    { author: 'user', text: 'Прага, Чехия' },
  ];
  expect(chat.messages.value).toEqual(firstTurns);
  calculation.resolve(result);
  await following;
  expect(chat.messages.value).toEqual([...firstTurns, { author: 'trulya', reply: 'programReady', city: 'Прага' }]);
  chat.reset();
  expect(chat.messages.value).toEqual([]);
});

it('leaves a cancellation in the conversation and ignores a late calculation', async () => {
  const calculation = Promise.withResolvers<typeof result>();
  const preview = vi.spyOn(aiTripApi, 'preview').mockReturnValueOnce(calculation.promise);
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn()))!;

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
  const chat = scope.run(() => useAiTripPlanner(() => open.value, vi.fn()))!;

  await chat.send('томск челябинск');
  expect(chat.messages.value.at(-1)).toEqual({ author: 'trulya', reply: 'intercityUnavailable' });
  expect(chat.feedback.value).toBe('intercityUnavailable');
});
