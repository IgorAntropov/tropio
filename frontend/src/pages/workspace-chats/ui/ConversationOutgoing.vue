<script setup lang="ts">
import {
  nextTick,
  onBeforeUnmount,
  ref,
  useId,
  watch,
} from 'vue';
import { UiIcon } from '@fsd/shared/ui/icon';
import { UiButton } from '@fsd/shared/ui/kit';
import { chatMediaLabel } from '../model/chat-playback';
import type { ChatRecordingKind } from '../model/chat-recording';
import type { ConversationQuote as Quote } from '../model/conversation-interactions';
import type { OutgoingAttachments } from '../model/use-conversations';
import ConversationQuote from './ConversationQuote.vue';

const props = defineProps<{
  text: string;
  attachmentBatch?: OutgoingAttachments;
  mediaKind?: ChatRecordingKind;
  time: string;
  createdAt: string;
  state: 'pending' | 'failed';
  canRetry: boolean;
  quote?: Quote;
  quoteAuthor: string;
}>();
const emit = defineEmits<{ retry: []; jump: [id: string]; cancelUpload: []; removeAttachment: [id?: string] }>();
const { t } = useI18n();
const menuId = useId();
const menu = ref<HTMLElement>();
const marker = ref<HTMLButtonElement>();
const retry = ref<HTMLButtonElement>();
const menuOpen = ref(false);
let hold: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | undefined;

function cancelHold() {
  clearTimeout(hold?.timer);
  hold = undefined;
}

function dismiss(restoreFocus = false) {
  if (!menuOpen.value) {
    return;
  }
  menu.value?.hidePopover();
  menuOpen.value = false;
  document.removeEventListener('pointerdown', dismissOutside);
  document.removeEventListener('keydown', dismissOnKey);
  window.removeEventListener('resize', dismissOnResize);
  if (restoreFocus) {
    marker.value?.focus({ preventScroll: true });
  }
}

function dismissOutside(event: PointerEvent) {
  if (event.target instanceof Node && !menu.value?.contains(event.target) && !marker.value?.contains(event.target)) {
    dismiss();
  }
}

function dismissOnKey(event: KeyboardEvent) {
  if (event.key === 'Escape' || event.key === 'Tab') {
    if (event.key === 'Escape') {
      event.preventDefault();
    }
    dismiss(true);
  }
}

function dismissOnResize() {
  dismiss(true);
}

async function openMenu(point?: { x: number; y: number }) {
  const panel = menu.value;
  const trigger = marker.value;
  if (!props.canRetry || props.state !== 'failed' || !panel || !trigger) {
    return;
  }
  if (!menuOpen.value) {
    panel.showPopover();
    menuOpen.value = true;
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('keydown', dismissOnKey);
    window.addEventListener('resize', dismissOnResize);
  }
  const anchor = trigger.getBoundingClientRect();
  const { width, height } = panel.getBoundingClientRect();
  const x = point?.x ?? anchor.right - width;
  const y = (point?.y ?? anchor.bottom) + 8;
  panel.style.left = Math.max(8, Math.min(x, innerWidth - width - 8)) + 'px';
  panel.style.top = (y + height > innerHeight - 8 ? Math.max(8, (point?.y ?? anchor.top) - height - 8) : y) + 'px';
  await nextTick();
  retry.value?.focus({ preventScroll: true });
}

function contextMenu(event: MouseEvent) {
  if (!props.canRetry || props.state !== 'failed') {
    return;
  }
  event.preventDefault();
  cancelHold();
  void openMenu(event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined);
}

function showByKey(event: KeyboardEvent) {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault();
    void openMenu();
  }
}

function startHold(event: PointerEvent) {
  if (event.pointerType !== 'touch' || !props.canRetry || props.state !== 'failed'
    || (event.target instanceof Element && Boolean(event.target.closest('button')))) {
    return;
  }
  cancelHold();
  const { clientX: x, clientY: y, pointerId: id } = event;
  hold = { id, x, y, timer: setTimeout(() => {
    hold = undefined;
    void openMenu({ x, y });
  }, 500) };
}

function moveHold(event: PointerEvent) {
  if (hold?.id === event.pointerId && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 10) {
    cancelHold();
  }
}

function repeat() {
  if (!props.canRetry || props.state !== 'failed') {
    return;
  }
  dismiss();
  emit('retry');
}

watch([() => props.canRetry, () => props.state], () => {
  if (!props.canRetry || props.state !== 'failed') {
    dismiss();
    cancelHold();
  }
});
onBeforeUnmount(() => {
  dismiss();
  cancelHold();
});
</script>

<template>
  <article
    class="chat-message chat-message-own"
    :data-failed="state === 'failed' || undefined"
    @contextmenu="contextMenu"
    @pointercancel="cancelHold"
    @pointerdown="startHold"
    @pointermove="moveHold"
    @pointerup="cancelHold"
  >
    <div class="chat-bubble">
      <ConversationQuote
        v-if="quote"
        :author="quoteAuthor"
        interactive
        :quote="quote"
        @jump="emit('jump', $event)"
      />
      <p v-if="mediaKind || text">{{ mediaKind ? t(chatMediaLabel(mediaKind)) : text }}</p>
      <ul v-if="attachmentBatch" class="chat-outgoing-files" data-chat-attachment-transfer>
        <li
          v-for="entry in attachmentBatch.files"
          :key="entry.id"
          class="chat-outgoing-file"
          :data-upload-state="entry.status"
        >
          <div class="chat-attachment-label">
            <strong>{{ entry.file.name }}</strong>
            <span v-if="entry.status === 'processing'" role="status">{{ t('chats.attachmentProcessing') }}</span>
            <span v-else-if="entry.status === 'ready'">{{ t('chats.attachmentReady') }}</span>
            <span v-else-if="entry.status === 'failed'" class="chat-attachment-invalid" role="status">
              {{ t(entry.invalid ? 'chats.attachmentRejected' : 'chats.attachmentUploadError') }}
            </span>
            <progress
              v-else-if="entry.status === 'uploading'"
              :aria-label="t('chats.attachmentUploading', { name: entry.file.name })"
              :max="entry.file.size"
              :value="entry.loaded"
            />
          </div>
          <UiButton
            v-if="state === 'failed' && attachmentBatch.editable && canRetry"
            :aria-label="t('chats.removeAttachment', { name: entry.file.name })"
            icon-only
            variant="ghost"
            @click="emit('removeAttachment', entry.id)"
          ><UiIcon name="close" /></UiButton>
        </li>
        <li v-if="attachmentBatch.location" class="chat-outgoing-file">
          <span class="chat-attachment-label"><strong>{{ t('chats.locationLabel') }}</strong></span>
          <UiButton
            v-if="state === 'failed' && attachmentBatch.editable && canRetry"
            :aria-label="t('chats.removeLocation')"
            icon-only
            variant="ghost"
            @click="emit('removeAttachment')"
          ><UiIcon name="close" /></UiButton>
        </li>
      </ul>
      <p v-if="attachmentBatch?.cancelled" class="chat-attachment-invalid" role="status">{{ t('chats.attachmentUploadCancelled') }}</p>
      <UiButton
        v-if="state === 'pending' && attachmentBatch?.editable && attachmentBatch.files.length"
        class="chat-outgoing-cancel"
        size="sm"
        variant="ghost"
        @click="emit('cancelUpload')"
      >{{ t('chats.cancelAttachmentUpload') }}</UiButton>
      <div class="chat-message-meta">
        <time :datetime="createdAt">{{ time }}</time>
        <button
          v-if="state === 'failed' && canRetry"
          ref="marker"
          :aria-controls="menuId"
          :aria-expanded="menuOpen"
          aria-haspopup="menu"
          :aria-label="t('chats.failedMessageActions')"
          class="chat-retry-icon"
          :title="t('chats.sendError')"
          type="button"
          @click="openMenu()"
          @keydown="showByKey"
        ><UiIcon name="warning" /></button>
        <span v-else class="chat-message-status" :title="t(state === 'failed' ? 'chats.sendError' : 'chats.sending')">
          <UiIcon :name="state === 'failed' ? 'warning' : 'clock'" />
          <span class="tk-sr-only">{{ t(state === 'failed' ? 'chats.sendError' : 'chats.sending') }}</span>
        </span>
      </div>
    </div>
    <div
      :id="menuId"
      ref="menu"
      :aria-label="t('chats.messageActions')"
      class="chat-message-menu"
      popover="manual"
      role="menu"
    >
      <button
        ref="retry"
        role="menuitem"
        type="button"
        @click="repeat"
      >{{ t('chats.retrySend') }}</button>
    </div>
  </article>
</template>
