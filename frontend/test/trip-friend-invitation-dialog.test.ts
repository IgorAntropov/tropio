import type { TripFriendInvitationCandidate } from '@fsd/shared/api';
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
import { useFriendInvitationDialog } from '../src/features/trip-roster/use-friend-invitation-dialog';

const api = vi.hoisted(() => ({
  candidates: vi.fn(),
  send: vi.fn(),
  revoke: vi.fn(),
  me: vi.fn(),
}));
vi.mock('@fsd/shared/api', async () => ({
  ...(await import('../src/shared/api/read-failure')),
  friendInvitationsApi: { candidates: api.candidates, send: api.send, revoke: api.revoke },
  identityApi: { me: api.me },
}));

const tripId = '00618bd2-1c51-46d8-92d5-ed0b98e68829';
const viewerId = '494af8dd-2d12-4f34-996d-e127ae233189';
const invitationId = '99f516a7-6fd5-49ed-8db5-25460ffd2cee';
const friend = {
  user: { id: '60164e8c-aa49-45e8-a2f1-38c81c146677', display_name: 'Павел Мельников', avatar: null },
  status: 'available',
  candidate_version: 'first',
  invitation_id: null,
} satisfies TripFriendInvitationCandidate;

function page(item: TripFriendInvitationCandidate) {
  return { viewer_id: viewerId, items: [item], next_cursor: null };
}

let scope: ReturnType<typeof effectScope>;

beforeEach(() => {
  vi.resetAllMocks();
  scope = effectScope();
  api.me.mockResolvedValue({ id: viewerId, csrf_token: 'csrf' });
});

afterEach(() => scope.stop());

async function setup() {
  const state = scope.run(() => useFriendInvitationDialog(ref(true), { tripId, viewerId }, vi.fn()))!;
  await vi.waitFor(() => expect(state.items.value).toEqual([friend]));
  state.select(friend);
  return state;
}

it('keeps the selection and repeats the exact command after an uncertain send', async () => {
  const sent = { ...friend, status: 'sent' as const, invitation_id: invitationId };
  api.candidates.mockResolvedValueOnce(page(friend)).mockResolvedValue(page(sent));
  api.send.mockRejectedValueOnce(new TypeError('Connection lost')).mockResolvedValue({ invitation_id: invitationId, status: 'sent' });
  const state = await setup();

  await state.send();
  expect(state.selectedId.value).toBe(friend.user.id);
  expect(state.issue.value).toBe('sendFailed');

  await state.send();
  expect(api.send.mock.calls.map(([id, body, options]) => [id, body, options.key])).toEqual([
    [tripId, { recipient_user_id: friend.user.id, candidate_version: 'first' }, expect.any(String)],
    [tripId, { recipient_user_id: friend.user.id, candidate_version: 'first' }, api.send.mock.calls[0]![2].key],
  ]);
  expect(state.items.value).toEqual([sent]);
  expect(state.feedback.value).toBe('sent');
});

it('reloads a conflicted row and only sends its fresh version after an explicit retry', async () => {
  const fresh = { ...friend, candidate_version: 'second' };
  api.candidates.mockResolvedValueOnce(page(friend)).mockResolvedValue(page(fresh));
  api.send.mockRejectedValueOnce({ status: 409 }).mockResolvedValue({ invitation_id: invitationId, status: 'sent' });
  const state = await setup();

  await state.send();
  expect(api.send).toHaveBeenCalledTimes(1);
  expect(state.items.value).toEqual([fresh]);
  expect(state.issue.value).toBe('changed');

  await state.send();
  expect(api.send.mock.calls[1]?.[1]).toEqual({ recipient_user_id: friend.user.id, candidate_version: 'second' });
  expect(api.send.mock.calls[1]?.[2].key).not.toBe(api.send.mock.calls[0]?.[2].key);
});

it('aborts the obsolete search and ignores a late page', async () => {
  type Page = ReturnType<typeof page>;
  let resolveObsolete!: (value: Page) => void;
  const obsolete = new Promise<Page>((resolve) => {
    resolveObsolete = resolve;
  });
  api.candidates.mockResolvedValueOnce(page(friend)).mockReturnValueOnce(obsolete).mockResolvedValue({ ...page(friend), items: [] });
  const state = await setup();

  state.query.value = 'Павел';
  await vi.waitFor(() => expect(api.candidates).toHaveBeenCalledTimes(2));
  const signal = api.candidates.mock.calls[1]?.[2] as AbortSignal;
  state.query.value = 'Анна';
  expect(signal.aborted).toBe(true);
  expect(state.selectedId.value).toBeUndefined();

  await vi.waitFor(() => expect(state.loading.value).toBe(false));
  expect(api.candidates.mock.calls[2]?.[1]).toMatchObject({ q: 'Анна' });
  resolveObsolete(page(friend));
  await obsolete;
  expect(state.items.value).toEqual([]);
});
