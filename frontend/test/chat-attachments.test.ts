import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  effectScope,
  ref,
} from 'vue';
import {
  attachmentFileKind,
  canAddChatLocation,
  isChatLocation,
  planChatFiles,
  validChatAttachments,
} from '../src/pages/workspace-chats/model/chat-attachments';
import { useConversations } from '../src/pages/workspace-chats/model/use-conversations';

const api = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  history: vi.fn(),
  send: vi.fn(),
  uploadAttachment: vi.fn(),
}));
vi.mock('../src/shared/api/conversations', () => ({ conversationsApi: api, conversationUnreadChanges: new EventTarget() }));

const conversation = '5287ca68-b2e1-4aeb-a040-713a35ec4d19';
const viewer = '1947a115-40ba-4050-a724-c75928579dce';
const attachment = '871d9d2a-0416-4b13-b64a-739af843ec47';
const secondAttachment = 'a4d10d2a-0416-4b13-b64a-739af843ec47';
const timestamp = '2026-12-01T09:00:00.000Z';
const position = { latitude: 56.507, longitude: 84.974 };
const photo = {
  id: attachment,
  kind: 'photo',
  name: 'Поляна.jpg',
  size_bytes: 12,
  content_type: 'image/jpeg',
};
const ghost = { ...photo, id: secondAttachment };
const scopes: ReturnType<typeof effectScope>[] = [];

afterEach(() => {
  for (const scope of scopes.splice(0)) {
    scope.stop();
  }
  vi.resetAllMocks();
});

function file(name: string, type: string, size = 1) {
  return { name, type, size } as File;
}

async function setupConversation() {
  const row = {
    id: conversation,
    kind: 'direct',
    trip_id: null,
    peer_id: 'peer',
    peer: null,
    trip_title: null,
    trip_cover_id: null,
    can_send: true,
    read_position: null,
    activity_at: timestamp,
    unread_count: 0,
    last_message: null,
  };
  api.list.mockResolvedValue({ items: [row], next_cursor: null });
  api.get.mockResolvedValue(row);
  api.history.mockResolvedValue({
    items: [],
    next_cursor: null,
    authors: {},
    read_position: null,
  });
  api.send.mockImplementation(async (_id, body) => ({
    id: 'm1',
    client_message_id: body.client_message_id,
    sender_id: viewer,
    text: body.text,
    created_at: timestamp,
    position: '1',
    location: body.location,
    attachments: body.attachment_ids?.map((id: string) => id === attachment ? photo : ghost),
  }));
  const socket = Object.assign(new EventTarget(), { readyState: 1, send: vi.fn(), close: vi.fn() });
  const scope = effectScope();
  scopes.push(scope);
  const path = ref<string | null>(conversation);
  const state = scope.run(() => useConversations({
    conversationId: path,
    viewerId: ref(viewer),
    csrf: ref('csrf'),
  }, { start: run => run(), socket: () => socket }))!;
  const access = (read: boolean, write: boolean) => socket.dispatchEvent(new MessageEvent('message', {
    data: JSON.stringify({
      type: 'access.changed',
      conversation_id: conversation,
      can_read: read,
      can_send: write,
    }),
  }));
  socket.dispatchEvent(new Event('open'));
  access(true, true);
  await vi.waitFor(() => expect(state.canSend.value).toBe(true));
  return { ...state, access, path };
}

function jpeg(id = attachment) {
  return { id, kind: 'photo' as const, file: new File(['pixels'], 'Поляна.jpg', { type: 'image/jpeg' }) };
}

describe('chat attachment draft', () => {
  it('uses the supported formats and handles a file picker without a MIME type', () => {
    expect(attachmentFileKind(file('Маршрут.PDF', ''))).toBe('pdf');
    expect(attachmentFileKind(file('Маршрут.PDF', 'application/octet-stream'))).toBe('pdf');
    expect(attachmentFileKind(file('pic.webp', 'image/webp'))).toBe('photo');
    expect(attachmentFileKind(file('input.mp4', 'video/mp4'))).toBe('video');
    expect(attachmentFileKind(file('trojan.pdf', 'text/html'))).toBeUndefined();
    expect(attachmentFileKind(file('trail.gif', 'image/gif'))).toBeUndefined();
  });

  it('keeps accepted files in selection order and reports invalid files individually', () => {
    const pdf = file('trip.pdf', 'application/pdf', 20_000_000);
    const photo = file('trail.jpg', 'image/jpeg', 10_000_000);
    expect(planChatFiles([], false, [
      pdf,
      file('long.mp4', 'video/mp4', 50_000_001),
      photo,
      file('empty.jpg', 'image/jpeg', 0),
    ])).toEqual({
      files: [{ file: pdf, kind: 'pdf' }, { file: photo, kind: 'photo' }],
      issues: [{ name: 'long.mp4', reason: 'tooLarge' }, { name: 'empty.jpg', reason: 'empty' }],
    });
  });

  it('counts location toward the five slots and checks decimal totals only for files', () => {
    const photo = file('camp.png', 'image/png', 10_000_000);
    const video = file('video.mp4', 'video/mp4', 50_000_000);
    expect(canAddChatLocation([photo, photo, photo, photo], false)).toBe(true);
    expect(canAddChatLocation([photo, photo, photo, photo, photo], false)).toBe(false);
    expect(canAddChatLocation([], true)).toBe(false);
    expect(planChatFiles([video, video], true, [photo]).issues).toEqual([{ name: 'camp.png', reason: 'total' }]);
    expect(planChatFiles([photo, photo, photo, photo], true, [photo]).issues).toEqual([{ name: 'camp.png', reason: 'count' }]);
  });

  it('requires finite coordinates within the geographical bounds', () => {
    expect(isChatLocation({ latitude: 0, longitude: 0 })).toBe(true);
    expect(isChatLocation({ latitude: -90, longitude: 180 })).toBe(true);
    expect(isChatLocation({ latitude: 90.01, longitude: 0 })).toBe(false);
    expect(isChatLocation({ latitude: 0, longitude: Infinity })).toBe(false);
    expect(isChatLocation({ latitude: '0', longitude: 0 })).toBe(false);
  });

  it('accepts only safe attachment metadata from live message events', () => {
    expect(validChatAttachments({ attachments: [photo], location: position })).toBe(true);
    expect(validChatAttachments({ attachments: [photo, photo] })).toBe(false);
    expect(validChatAttachments({ attachments: [{ ...photo, content_type: 'text/html' }] })).toBe(false);
    expect(validChatAttachments({ attachments: [{ ...photo, kind: 'pdf' }] })).toBe(false);
    expect(validChatAttachments({ location: { latitude: 0, longitude: 181 } })).toBe(false);
  });
});

describe('chat attachment send', () => {
  it('waits for all uploads, keeps local progress and lets the author remove a failed file before retrying', async () => {
    const state = await setupConversation();
    api.uploadAttachment.mockImplementationOnce(async (_id, _fileId, _kind, file, _csrf, _signal, progress) => {
      progress(file.size, file.size);
      expect(state.outgoing.value[0]?.attachmentBatch?.files[0]?.status).toBe('processing');
      expect(api.send).not.toHaveBeenCalled();
      return photo;
    }).mockRejectedValueOnce({ code: 'INVALID_REQUEST' });
    state.draft.value = 'Полезные виды';
    await state.sendDraft({ files: [jpeg(), jpeg(secondAttachment)], location: position });
    const failed = state.outgoing.value[0]!;
    expect(failed.state).toBe('failed');
    expect(failed.attachmentBatch?.files.map(item => [item.status, item.invalid])).toEqual([['ready', false], ['failed', true]]);
    expect(api.send).not.toHaveBeenCalled();
    state.removeOutgoingAttachment(failed.clientId, secondAttachment);
    api.uploadAttachment.mockResolvedValueOnce(photo);
    await state.retryMessage(failed.clientId);
    expect(api.send).toHaveBeenCalledOnce();
    expect(api.send.mock.calls[0]?.[1]).toEqual({
      client_message_id: failed.clientId,
      text: 'Полезные виды',
      attachment_ids: [attachment],
      location: position,
    });
    expect(state.outgoing.value).toHaveLength(0);
    expect(state.history.value[0]?.location).toEqual(position);
  });

  it('replays the exact attachment command if the response to publication is lost', async () => {
    const state = await setupConversation();
    api.uploadAttachment.mockResolvedValue(photo);
    api.send.mockRejectedValueOnce(new Error('response lost'));
    await state.sendDraft({ files: [jpeg()], location: position });
    const failed = state.outgoing.value[0]!;
    expect(failed.attachmentBatch?.editable).toBe(false);
    state.removeOutgoingAttachment(failed.clientId, attachment);
    await state.retryMessage(failed.clientId);
    expect(api.send).toHaveBeenCalledTimes(2);
    expect(api.send.mock.calls[1]?.[1]).toEqual(api.send.mock.calls[0]?.[1]);
    expect(state.outgoing.value).toHaveLength(0);
  });

  it('aborts an in-progress upload on cancellation or access loss without publishing', async () => {
    const state = await setupConversation();
    api.uploadAttachment.mockImplementation((_id, _fileId, _kind, _file, _csrf, signal: AbortSignal) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
    const uploading = state.sendDraft({ files: [jpeg()] });
    const pending = state.outgoing.value[0]!;
    state.cancelAttachmentUpload(pending.clientId);
    await uploading;
    expect(state.outgoing.value[0]?.attachmentBatch?.files[0]?.status).toBe('queued');
    const retry = state.retryMessage(pending.clientId);
    state.access(true, false);
    await retry;
    expect(state.outgoing.value).toHaveLength(0);
    expect(api.send).not.toHaveBeenCalled();
  });
});
