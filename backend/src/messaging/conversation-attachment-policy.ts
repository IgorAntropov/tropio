export const conversationAttachmentLimits = {
  photo: 10_000_000,
  pdf: 20_000_000,
  video: 50_000_000,
} as const;

export type ConversationAttachmentKind = keyof typeof conversationAttachmentLimits;

export const conversationAttachmentContentTypes = {
  photo: ['image/jpeg', 'image/png', 'image/webp'],
  pdf: ['application/pdf'],
  video: ['video/mp4'],
} as const satisfies Record<ConversationAttachmentKind, readonly string[]>;

export const conversationAttachmentTotalLimit = 100_000_000;
export const conversationAttachmentVideoDurationMs = 120_000;
