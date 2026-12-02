<script setup lang="ts">
import {
  computed,
  ref,
  useTemplateRef,
} from 'vue';
import {
  PhDownloadSimple,
  PhFilePdf,
} from '@phosphor-icons/vue';
import { conversationsApi } from '@fsd/shared/api';
import type { ConversationAttachment } from '@fsd/shared/api';
import {
  UiImage,
  UiPhotoViewer,
} from '@fsd/shared/ui/kit';
import ConversationAttachmentVideo from './ConversationAttachmentVideo.vue';

const props = defineProps<{
  attachments: readonly ConversationAttachment[];
  active: boolean;
  conversationId: string;
  messageId: string;
}>();
const { locale, t } = useI18n();
const photos = computed(() => props.attachments.filter(item => item.kind === 'photo').map(item => ({
  id: item.id,
  src: urls(item),
  alt: item.name,
  downloadUrl: urls(item, true),
})));
const index = ref(0);
const viewer = useTemplateRef('viewer');

function urls(item: ConversationAttachment, download = false) {
  return conversationsApi.attachmentUrl(props.conversationId, props.messageId, item.id, download);
}

function formatSize(bytes: number) {
  const size = bytes >= 1_000_000 ? bytes / 1_000_000 : bytes >= 1000 ? bytes / 1000 : bytes;
  const unit = bytes >= 1_000_000 ? 'megabyte' : bytes >= 1000 ? 'kilobyte' : 'byte';
  return new Intl.NumberFormat(locale.value, { style: 'unit', unit, maximumFractionDigits: size >= 10 ? 0 : 1 }).format(size);
}

function open(item: ConversationAttachment, event: MouseEvent) {
  viewer.value?.open(event.currentTarget as HTMLElement, photos.value.findIndex(photo => photo.id === item.id));
}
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
        :disabled="!active"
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
        :aria-label="t('chats.downloadAttachment', { name: item.name })"
        class="chat-attachment-file"
        :href="urls(item, true)"
        :title="item.name"
      >
        <span v-if="item.kind === 'pdf'" class="chat-attachment-symbol"><PhFilePdf aria-hidden="true" /></span>
        <span class="chat-attachment-label">
          <strong>{{ item.name }}</strong>
          <span>{{ item.kind === 'pdf' ? 'PDF · ' : '' }}{{ formatSize(item.size_bytes) }}</span>
        </span>
        <PhDownloadSimple aria-hidden="true" />
      </a>
    </li>
  </ul>
  <UiPhotoViewer
    v-if="photos.length"
    ref="viewer"
    v-model:index="index"
    :active="active"
    :images="photos"
    :label="t('chats.attachmentPhotoGallery')"
  />
</template>
