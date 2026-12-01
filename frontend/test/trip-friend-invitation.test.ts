import type { components } from '@fsd/shared/api/openapi';
import {
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import { readTripFriendInvitation } from '../src/pages/trip-friend-invitation/model/read-trip-friend-invitation';

const { get, me, readInvitation, profile } = vi.hoisted(() => ({
  get: vi.fn(),
  me: vi.fn(),
  readInvitation: vi.fn(),
  profile: { value: undefined as { id: string; csrf_token: string } | undefined },
}));

vi.mock('@fsd/shared/api', async () => ({
  ...(await import('../src/shared/api/identity')),
  ...(await import('../src/shared/api/resource-id')),
  browserSession: { profile },
  friendInvitationsApi: { get },
  identityApi: { me },
  notificationsApi: { readInvitation },
}));

const recipient = { id: '49794653-e2a7-4147-8fa5-c48c79cbb41a', csrf_token: 'csrf' };
const invitation = {
  invitation_id: 'a0a4ad21-2001-49f6-bdcc-4cfd67059abf',
  viewer_id: recipient.id,
  trip: {
    trip_id: '055923ca-a387-42a8-9320-3fc54ad213aa',
    title: 'Прогулка по Университетской роще',
    start_date: null,
    end_date: null,
    trip_type: 'foot',
    cover_id: null,
    organizer: null,
  },
  status: 'sent',
  admission_mode: 'open',
  available_seats: 4,
  result_status: null,
  participation_status: null,
  allowed_actions: ['accept', 'decline'],
} satisfies components['schemas']['TripFriendInvitation'];
const notice = 'fe156218-e382-4f37-9ca3-c05251bb59b3';

beforeEach(() => {
  vi.resetAllMocks();
  get.mockResolvedValue(invitation);
  me.mockResolvedValue(recipient);
  profile.value = recipient;
});

it('opens a direct card without touching the notification center', async () => {
  const { signal } = new AbortController();
  await expect(readTripFriendInvitation(invitation.invitation_id, undefined, signal)).resolves.toEqual(invitation);
  expect(get).toHaveBeenCalledExactlyOnceWith(invitation.invitation_id, signal);
  expect(readInvitation).not.toHaveBeenCalled();
});

it('waits for the notification UUID pair to be accepted before resolving the card', async () => {
  const { signal } = new AbortController();
  const pending = Promise.withResolvers<undefined>();
  readInvitation.mockReturnValue(pending.promise);
  const opened = vi.fn();
  const loading = readTripFriendInvitation(invitation.invitation_id, notice, signal).then(opened);
  await vi.waitFor(() => expect(readInvitation).toHaveBeenCalledExactlyOnceWith(notice, invitation.invitation_id, recipient.csrf_token, signal));
  expect(opened).not.toHaveBeenCalled();
  pending.resolve(undefined);
  await loading;
  expect(opened).toHaveBeenCalledExactlyOnceWith(invitation);
});

it('does not mark read when the account differs from the card recipient', async () => {
  const { signal } = new AbortController();
  const other = { ...recipient, id: 'b98ac081-4faf-49d2-b072-11c62ae6a292' };
  me.mockResolvedValue(other);
  profile.value = other;
  await expect(readTripFriendInvitation(invitation.invitation_id, notice, signal)).rejects.toMatchObject({ status: 404 });
  expect(readInvitation).not.toHaveBeenCalled();
});

it('keeps the card private on a rejected pair and retries the same pair on request', async () => {
  const { signal } = new AbortController();
  const mismatch = { status: 404, code: 'NOT_FOUND' };
  readInvitation.mockRejectedValueOnce(mismatch);
  await expect(readTripFriendInvitation(invitation.invitation_id, notice, signal)).rejects.toBe(mismatch);
  await expect(readTripFriendInvitation(invitation.invitation_id, notice, signal)).resolves.toEqual(invitation);
  expect(readInvitation.mock.calls).toEqual([
    [notice, invitation.invitation_id, recipient.csrf_token, signal],
    [notice, invitation.invitation_id, recipient.csrf_token, signal],
  ]);
});

it('does not open a card after the active account changes during marking', async () => {
  const { signal } = new AbortController();
  readInvitation.mockImplementationOnce(async () => {
    profile.value = { ...recipient, id: 'b98ac081-4faf-49d2-b072-11c62ae6a292' };
  });
  await expect(readTripFriendInvitation(invitation.invitation_id, notice, signal)).rejects.toMatchObject({ status: 404 });
});

it.each([null, '', [notice, notice], 'broken'])('rejects invalid notification input %j before making requests', async (value) => {
  await expect(readTripFriendInvitation(invitation.invitation_id, value, new AbortController().signal))
    .rejects.toMatchObject({ status: 404 });
  expect(get).not.toHaveBeenCalled();
  expect(readInvitation).not.toHaveBeenCalled();
});
