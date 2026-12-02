import type {
  ConversationAttachment,
  ConversationAttachmentKind,
  ConversationLocation,
} from '@fsd/shared/api';

const formats: Record<string, { kind: ConversationAttachmentKind; mime: string }> = {
  jpg: { kind: 'photo', mime: 'image/jpeg' },
  jpeg: { kind: 'photo', mime: 'image/jpeg' },
  png: { kind: 'photo', mime: 'image/png' },
  webp: { kind: 'photo', mime: 'image/webp' },
  pdf: { kind: 'pdf', mime: 'application/pdf' },
  mp4: { kind: 'video', mime: 'video/mp4' },
};
const kindsByMime = new Map(Object.values(formats).map(({ kind, mime }) => [mime, kind]));
const acceptedFormats = Object.keys(formats).map(extension => '.' + extension);
export const chatFileAccept = [...acceptedFormats, ...kindsByMime.keys()].join(',');
const maxCount = 5;
const maxTotalBytes = 100_000_000;
const maxBytes = { photo: 10_000_000, pdf: 20_000_000, video: 50_000_000 } as const;
export const maxChatVideoSeconds = 120;
const fileIdPattern = /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/iu;

export type SelectedChatFile = { file: File; kind: ConversationAttachmentKind };
export type ChatFile = SelectedChatFile & { id: string };
export type AttachmentSelection = { files: ChatFile[]; location?: ConversationLocation };
type ChatFileProblem = 'unsupported' | 'empty' | 'tooLarge' | 'count' | 'total';
export type ChatFileIssue = { name: string; reason: ChatFileProblem };

function attachmentMime(file: File) {
  if (file.type && file.type !== 'application/octet-stream') {
    return file.type.toLowerCase();
  }
  const extension = file.name.split('.').at(-1)?.toLowerCase();
  return extension && Object.hasOwn(formats, extension) ? formats[extension]?.mime : undefined;
}

export function attachmentFileKind(file: File) {
  return kindsByMime.get(attachmentMime(file) ?? '');
}

export function attachmentUploadFile(file: File) {
  const type = attachmentMime(file);
  return type && type !== file.type ? new File([file], file.name, { type, lastModified: file.lastModified }) : file;
}

export function canAddChatLocation(existing: readonly unknown[], hasLocation: boolean) {
  return !hasLocation && existing.length < maxCount;
}

export function planChatFiles(existing: readonly File[], hasLocation: boolean, selected: readonly File[]) {
  const files: SelectedChatFile[] = [];
  const issues: ChatFileIssue[] = [];
  let total = existing.reduce((sum, item) => sum + item.size, 0);
  for (const file of selected) {
    const kind = attachmentFileKind(file);
    const reason = !kind
      ? 'unsupported'
      : file.size < 1
        ? 'empty'
        : file.size > maxBytes[kind]
          ? 'tooLarge'
          : existing.length + files.length + Number(hasLocation) >= maxCount
            ? 'count'
            : total + file.size > maxTotalBytes ? 'total' : undefined;
    if (reason) {
      issues.push({ name: file.name, reason });
    }
    else if (kind) {
      files.push({ file: attachmentUploadFile(file), kind });
      total += file.size;
    }
  }
  return { files, issues };
}

export function isChatLocation(value: unknown): value is ConversationLocation {
  return typeof value === 'object' && value !== null
    && 'latitude' in value && typeof value.latitude === 'number' && Math.abs(value.latitude) <= 90
    && 'longitude' in value && typeof value.longitude === 'number' && Math.abs(value.longitude) <= 180;
}

function isChatAttachment(value: unknown): value is ConversationAttachment {
  return typeof value === 'object' && value !== null
    && 'id' in value && typeof value.id === 'string' && fileIdPattern.test(value.id)
    && 'kind' in value && 'content_type' in value && typeof value.content_type === 'string'
    && kindsByMime.has(value.content_type) && kindsByMime.get(value.content_type) === value.kind
    && 'name' in value && typeof value.name === 'string' && Boolean(value.name)
    && 'size_bytes' in value && typeof value.size_bytes === 'number' && Number.isSafeInteger(value.size_bytes) && value.size_bytes > 0
    && (!('duration_ms' in value) || (value.kind === 'video' && typeof value.duration_ms === 'number'
      && Number.isSafeInteger(value.duration_ms) && value.duration_ms > 0 && value.duration_ms <= maxChatVideoSeconds * 1000));
}

export function validChatAttachments(value: object) {
  if ('location' in value && !isChatLocation(value.location)) {
    return false;
  }
  if (!('attachments' in value)) {
    return true;
  }
  return Array.isArray(value.attachments) && value.attachments.length > 0
    && value.attachments.length + Number('location' in value) <= maxCount
    && value.attachments.every(isChatAttachment)
    && new Set(value.attachments.map(item => item.id)).size === value.attachments.length;
}

export function chatAttachmentLabel(attachmentCount: number, hasLocation: boolean) {
  return attachmentCount ? 'chats.attachmentsLabel' : hasLocation ? 'chats.locationLabel' : undefined;
}
