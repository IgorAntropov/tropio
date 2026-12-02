<script setup lang="ts">
import {
  computed,
  nextTick,
  ref,
  watch,
} from 'vue';
import {
  PhDownloadSimple,
  PhFilePdf,
} from '@phosphor-icons/vue';
import { conversationsApi } from '@fsd/shared/api';
import type { ConversationAttachment } from '@fsd/shared/api';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiDialog,
  UiImage,
} from '@fsd/shared/ui/kit';
import ConversationAttachmentVideo from './ConversationAttachmentVideo.vue';

const props = defineProps<{
  attachments: readonly ConversationAttachment[];
  active: boolean;
  conversationId: string;
  messageId: string;
}>();
const { locale, t } = useI18n();
const photos = computed(() => props.attachments.filter(item => item.kind === 'photo'));
const opened = ref(false);
const index = ref(0);
const photo = computed(() => photos.value[index.value]);
let trigger: HTMLElement | null = null;
let touch: { x: number; y: number } | undefined;

function urls(item: ConversationAttachment, download = false) {
  return conversationsApi.attachmentUrl(props.conversationId, props.messageId, item.id, download);
}

function formatSize(bytes: number) {
  const size = bytes >= 1_000_000 ? bytes / 1_000_000 : bytes >= 1000 ? bytes / 1000 : bytes;
  const unit = bytes >= 1_000_000 ? 'megabyte' : bytes >= 1000 ? 'kilobyte' : 'byte';
  return new Intl.NumberFormat(locale.value, { style: 'unit', unit, maximumFractionDigits: size >= 10 ? 0 : 1 }).format(size);
}

function open(item: ConversationAttachment, event: MouseEvent) {
  if (!props.active) {
    return;
  }
  index.value = photos.value.findIndex(photo => photo.id === item.id);
  trigger = event.currentTarget as HTMLElement;
  opened.value = true;
}

function step(offset: number) {
  index.value = Math.max(0, Math.min(photos.value.length - 1, index.value + offset));
}

async function restoreTrigger() {
  await nextTick();
  if (props.active) {
    trigger?.focus({ preventScroll: true });
  }
  trigger = null;
}

function handleGalleryKeys(event: KeyboardEvent) {
  if (opened.value && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
    event.preventDefault();
    step(event.key === 'ArrowLeft' ? -1 : 1);
  }
}

function trackTouch(event: TouchEvent) {
  const start = event.touches[0];
  touch = event.touches.length === 1 && start ? { x: start.clientX, y: start.clientY } : undefined;
}

function releaseTouch(event: TouchEvent) {
  const end = event.changedTouches[0];
  if (touch && end) {
    const dx = end.clientX - touch.x;
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(end.clientY - touch.y)) {
      step(-Math.sign(dx));
    }
  }
  touch = undefined;
}

watch(() => props.active, (active) => {
  if (!active) {
    opened.value = false;
  }
});
</script>

<template>
  <ul class="chat-file-attachments">
    <li
      v-for="item in attachments"
      :key="item.id"
      class="chat-file-attachment"
      :data-chat-attachment="item.kind"
    >
      <button
        v-if="item.kind === 'photo'"
        :aria-label="t('chats.openAttachmentPhoto', { name: item.name })"
        class="chat-attachment-picture"
        type="button"
        @click="open(item, $event)"
      >
        <UiImage :alt="item.name" loading="lazy" :src="urls(item)">
          <template #error><span class="chat-attachment-media-unavailable">{{ t('chats.attachmentPreviewUnavailable') }}</span></template>
        </UiImage>
      </button>
      <ConversationAttachmentVideo
        v-if="item.kind === 'video'"
        :active="active"
        :name="item.name"
        :url="urls(item)"
      />
      <a
        v-if="item.kind === 'pdf'"
        class="chat-attachment-file"
        :href="urls(item, true)"
      >
        <span class="chat-attachment-symbol"><PhFilePdf aria-hidden="true" /></span>
        <span class="chat-attachment-label"><strong>{{ item.name }}</strong><span>PDF · {{ formatSize(item.size_bytes) }}</span></span>
        <PhDownloadSimple aria-hidden="true" />
      </a>
      <div v-else class="chat-attachment-file">
        <span class="chat-attachment-label"><strong :title="item.name">{{ item.name }}</strong><span>{{ formatSize(item.size_bytes) }}</span></span>
        <a
          :aria-label="t('chats.downloadAttachment', { name: item.name })"
          class="tk-button tk-icon-button chat-attachment-download"
          :href="urls(item, true)"
          :title="t('chats.downloadAttachment', { name: item.name })"
        ><PhDownloadSimple aria-hidden="true" /></a>
      </div>
    </li>
  </ul>
  <UiDialog
    v-if="photos.length"
    v-model="opened"
    size="large"
    :title="photo?.name ?? t('chats.attachmentPhotoGallery')"
    @closed="restoreTrigger"
    @keydown="handleGalleryKeys"
  >
    <div v-if="opened && photo" class="chat-attachment-gallery">
      <div class="chat-attachment-gallery-stage" @touchend.passive="releaseTouch" @touchstart.passive="trackTouch">
        <UiImage
          :key="photo.id"
          :alt="photo.name"
          fit="contain"
          :src="urls(photo)"
        >
          <template #error><span class="chat-attachment-media-unavailable">{{ t('chats.attachmentPreviewUnavailable') }}</span></template>
        </UiImage>
      </div>
      <div class="chat-attachment-gallery-footer">
        <div v-if="photos.length > 1" class="chat-attachment-gallery-deck">
          <UiButton
            :aria-label="t('chats.attachmentPhotoPrevious')"
            :disabled="index === 0"
            icon-only
            variant="ghost"
            @click="step(-1)"
          >
            <UiIcon name="arrowLeft" />
          </UiButton>
          <span aria-live="polite">{{ t('chats.attachmentPhotoPosition', { index: index + 1, total: photos.length }) }}</span>
          <UiButton
            :aria-label="t('chats.attachmentPhotoNext')"
            :disabled="index === photos.length - 1"
            icon-only
            variant="ghost"
            @click="step(1)"
          >
            <UiIcon class="chat-attachment-next" name="arrowLeft" />
          </UiButton>
        </div>
        <a class="tk-button chat-attachment-gallery-download" :href="urls(photo, true)">
          <PhDownloadSimple aria-hidden="true" />{{ t('chats.downloadAttachmentAction') }}
        </a>
      </div>
    </div>
  </UiDialog>
</template>
