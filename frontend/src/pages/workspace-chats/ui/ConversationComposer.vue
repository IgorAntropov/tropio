<script setup lang="ts">
import {
  computed,
  nextTick,
  ref,
  useId,
  useTemplateRef,
  watch,
} from 'vue';
import {
  PhArrowClockwise,
  PhFilePdf,
  PhImage,
  PhPaperclip,
  PhVideoCamera,
} from '@phosphor-icons/vue';
import { EmojiPicker } from '@fsd/shared/ui/emoji';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiDialog,
  UiImage,
  UiPhotoViewer,
  UiTextField,
} from '@fsd/shared/ui/kit';
import { chatFileAccept } from '../model/chat-attachments';
import type { AttachmentSelection } from '../model/chat-attachments';
import type { CapturedChatRecording } from '../model/chat-recording';
import { insertChatEmoji } from '../model/conversation-interactions';
import type { ConversationQuote as Quote } from '../model/conversation-interactions';
import { useChatPopover } from '../model/use-chat-popover';
import { useChatAttachmentDraft } from '../model/use-chat-attachment-draft';
import ConversationAttachmentVideo from './ConversationAttachmentVideo.vue';
import ConversationLocationCard from './ConversationLocationCard.vue';
import ConversationQuote from './ConversationQuote.vue';
import ConversationRecorder from './ConversationRecorder.vue';

const props = defineProps<{
  canSend: boolean;
  active: boolean;
  validDraft: boolean;
  quote?: Quote;
  quoteAuthor: string;
}>();
const draft = defineModel<string>({ required: true });
const emit = defineEmits<{ send: [selection: AttachmentSelection]; sendRecording: [recording: CapturedChatRecording]; cancelReply: []; jump: [id: string] }>();
const { t } = useI18n();
const form = ref<HTMLFormElement>();
const panel = ref<HTMLElement>();
const button = ref<InstanceType<typeof UiButton>>();
const pickerId = useId();
const popover = useChatPopover(panel, computed(() => button.value?.$el as HTMLElement | undefined), true);
const limitNotice = ref(false);
const recordingBusy = ref(false);
const attachmentPanel = ref<HTMLElement>();
const attachmentButton = ref<InstanceType<typeof UiButton>>();
const attachmentPanelId = useId();
const attachmentMenu = useChatPopover(attachmentPanel, computed(() => attachmentButton.value?.$el as HTMLElement | undefined), true, form);
const fileInput = ref<HTMLInputElement>();
const attaching = computed(() => props.canSend && props.active && !recordingBusy.value);
const {
  files, fileIssues, location, locationIssue, pickingLocation, hasSelection, canAddLocation, tooLong,
  selectFiles, dragFiles, dropFiles, pasteFiles, checkDuration, chooseLocation, dismissLocationIssue, removeFile, removeLocation, clearSelection,
} = useChatAttachmentDraft(attaching);
const readyToSend = computed(() => props.validDraft && !tooLong.value.size && !pickingLocation.value
  && Boolean(hasSelection.value || draft.value.trim()));
const previewId = ref<string>();
const photoIndex = ref(0);
const photoViewer = useTemplateRef('photoViewer');
const photos = computed(() => files.value.flatMap(item => item.kind === 'photo' && item.preview
  ? [{ id: item.id, src: item.preview, alt: item.file.name }]
  : []));
const preview = computed(() => files.value.find(item => item.id === previewId.value));
const previewOpen = computed({
  get: () => Boolean(preview.value) && attaching.value,
  set: (open: boolean) => {
    if (!open) {
      previewId.value = undefined;
    }
  },
});
const fileIssueLabels = {
  empty: 'chats.attachmentEmpty',
  unsupported: 'chats.attachmentUnsupported',
  tooLarge: 'chats.attachmentTooLarge',
  count: 'chats.attachmentLimit',
  total: 'chats.attachmentTotalLimit',
} as const;
let selection: { start: number; end: number } | undefined;

function textarea() {
  return form.value?.querySelector('textarea');
}

function focus() {
  textarea()?.focus({ preventScroll: true });
}

function rememberSelection() {
  const field = textarea();
  if (field) {
    selection = { start: field.selectionStart, end: field.selectionEnd };
  }
}

function togglePicker(event: MouseEvent) {
  if (popover.open.value) {
    popover.dismiss();
    return;
  }
  if (event.detail === 0 || !selection) {
    rememberSelection();
  }
  attachmentMenu.dismiss();
  void popover.show(undefined, !window.matchMedia('(pointer: coarse)').matches);
}

function toggleAttachments() {
  if (attachmentMenu.open.value) {
    attachmentMenu.dismiss(true);
    return;
  }
  popover.dismiss();
  void attachmentMenu.show();
}

function chooseFiles() {
  attachmentMenu.dismiss(true);
  fileInput.value?.click();
}

function shareCurrentLocation() {
  attachmentMenu.dismiss(true);
  chooseLocation();
}

function retryLocation() {
  chooseLocation();
  attachmentButton.value?.$el.focus({ preventScroll: true });
}

function dismissLocationNotice() {
  dismissLocationIssue();
  attachmentButton.value?.$el.focus({ preventScroll: true });
}

function openPreview(id: string, event: MouseEvent) {
  const index = photos.value.findIndex(photo => photo.id === id);
  if (index >= 0) {
    photoViewer.value?.open(event.currentTarget as HTMLElement, index);
  }
  else {
    previewId.value = id;
  }
}

function send() {
  popover.dismiss();
  attachmentMenu.dismiss();
  if (attaching.value && readyToSend.value) {
    emit('send', { files: files.value.map(({ file, id, kind }) => ({ file, id, kind })), location: location.value });
    clearSelection();
  }
}

function sendOnEnter(event: KeyboardEvent) {
  if (event.target !== textarea() || event.shiftKey || event.isComposing || window.matchMedia('(pointer: coarse)').matches) {
    return;
  }
  event.preventDefault();
  send();
}

async function insert(emoji: string) {
  const field = textarea();
  if (!field || !props.canSend || recordingBusy.value) {
    return;
  }
  const { start, end } = selection ?? { start: field.selectionStart, end: field.selectionEnd };
  const value = insertChatEmoji(draft.value, emoji, start, end);
  popover.dismiss();
  selection = undefined;
  limitNotice.value = !value;
  if (value) {
    draft.value = value.text;
    await nextTick();
    focus();
    field.setSelectionRange(value.caret, value.caret);
  }
  else {
    focus();
  }
}

function cancelReply() {
  emit('cancelReply');
  focus();
}

watch(recordingBusy, (busy) => {
  if (busy) {
    popover.dismiss();
  }
});
watch(draft, () => {
  limitNotice.value = false;
});
watch(() => props.canSend, (allowed) => {
  if (!allowed) {
    popover.dismiss();
  }
});
watch(attaching, (allowed) => {
  if (!allowed) {
    attachmentMenu.dismiss();
    previewId.value = undefined;
  }
});

defineExpose({ focus });
</script>

<template>
  <form
    ref="form"
    class="chat-compose chat-compose-with-attachments"
    @dragover="dragFiles"
    @drop="dropFiles"
    @paste="pasteFiles"
    @submit.prevent="send"
  >
    <div v-if="quote" class="chat-compose-quote">
      <ConversationQuote
        :author="quoteAuthor"
        interactive
        :quote="quote"
        @jump="emit('jump', $event)"
      />
      <UiButton
        :aria-label="t('chats.cancelReply')"
        icon-only
        :title="t('chats.cancelReply')"
        variant="ghost"
        @click="cancelReply"
      ><UiIcon name="close" /></UiButton>
    </div>
    <p v-if="limitNotice" class="chat-compose-notice" role="status">{{ t('chats.emojiLimit') }}</p>
    <div v-if="pickingLocation || locationIssue || fileIssues.length" class="chat-compose-notice">
      <p v-if="pickingLocation" role="status">{{ t('chats.locationLoading') }}</p>
      <div v-if="locationIssue" class="chat-location-notice">
        <p role="status">{{ t(locationIssue === 'denied' ? 'chats.locationDenied' : 'chats.locationUnavailable') }}</p>
        <div class="tk-compact-button-group chat-location-notice-actions">
          <UiButton
            :aria-label="t('chats.retryLocation')"
            :disabled="!attaching || !canAddLocation"
            icon-only
            size="sm"
            :title="t('chats.retryLocation')"
            variant="ghost"
            @click="retryLocation"
          ><PhArrowClockwise aria-hidden="true" /></UiButton>
          <UiButton
            :aria-label="t('chats.dismissLocationNotice')"
            icon-only
            size="sm"
            :title="t('chats.dismissLocationNotice')"
            variant="ghost"
            @click="dismissLocationNotice"
          ><UiIcon name="close" /></UiButton>
        </div>
      </div>
      <ul v-if="fileIssues.length" aria-live="polite" class="chat-attachment-issues">
        <li v-for="(issue, index) in fileIssues" :key="index">{{ t(fileIssueLabels[issue.reason], { name: issue.name }) }}</li>
      </ul>
    </div>
    <ul v-if="hasSelection" :aria-label="t('chats.attachmentSelection')" class="chat-compose-attachments">
      <li
        v-for="item in files"
        :key="item.id"
        class="chat-compose-attachment"
        :data-attachment-draft="item.kind"
      >
        <UiButton
          v-if="item.preview"
          :aria-label="t('chats.previewAttachment', { name: item.file.name })"
          class="chat-attachment-preview-trigger"
          icon-only
          :title="t('chats.previewAttachment', { name: item.file.name })"
          variant="ghost"
          @click="openPreview(item.id, $event)"
        >
          <UiImage
            v-if="item.kind === 'photo'"
            alt=""
            class="chat-attachment-thumb"
            :src="item.preview"
          />
          <PhVideoCamera v-else aria-hidden="true" />
        </UiButton>
        <template v-if="item.kind === 'video'">
          <video
            hidden
            preload="metadata"
            :src="item.preview"
            @loadedmetadata="checkDuration(item.id, $event)"
          />
        </template>
        <PhFilePdf v-if="item.kind === 'pdf'" aria-hidden="true" />
        <span class="chat-attachment-draft-name">
          <span>{{ item.file.name }}</span>
          <small v-if="tooLong.has(item.id)" class="chat-attachment-invalid" role="status">{{ t('chats.attachmentVideoTooLong') }}</small>
        </span>
        <UiButton
          :aria-label="t('chats.removeAttachment', { name: item.file.name })"
          icon-only
          variant="ghost"
          @click="removeFile(item)"
        ><UiIcon name="close" /></UiButton>
      </li>
      <li v-if="location" class="chat-compose-attachment" data-attachment-draft="location">
        <ConversationLocationCard :active="active" :location="location" />
        <UiButton
          :aria-label="t('chats.removeLocation')"
          icon-only
          variant="ghost"
          @click="removeLocation"
        >
          <UiIcon name="close" />
        </UiButton>
      </li>
    </ul>
    <UiPhotoViewer
      v-if="photos.length"
      ref="photoViewer"
      v-model:index="photoIndex"
      :active="attaching"
      :images="photos"
      :label="t('chats.attachmentPhotoGallery')"
    />
    <UiDialog v-model="previewOpen" size="large" :title="preview?.file.name ?? t('chats.attachmentSelection')">
      <ConversationAttachmentVideo
        v-if="previewOpen && preview?.preview"
        :active="attaching"
        :name="preview.file.name"
        :url="preview.preview"
      />
    </UiDialog>
    <UiButton
      ref="attachmentButton"
      :aria-controls="attachmentPanelId"
      :aria-expanded="attachmentMenu.open.value"
      aria-haspopup="dialog"
      :aria-label="t('chats.attach')"
      class="chat-compose-attach"
      :disabled="!attaching"
      icon-only
      :title="t('chats.attach')"
      variant="ghost"
      @click="toggleAttachments"
    ><PhPaperclip aria-hidden="true" /></UiButton>
    <input
      ref="fileInput"
      :accept="chatFileAccept"
      data-chat-file-input
      hidden
      multiple
      type="file"
      @change="selectFiles"
    >
    <div
      :id="attachmentPanelId"
      ref="attachmentPanel"
      :aria-label="t('chats.attach')"
      class="chat-message-menu chat-attachment-menu"
      popover="auto"
      role="dialog"
      @keydown.esc="attachmentMenu.onEscape"
      @toggle="attachmentMenu.onToggle"
    >
      <UiButton variant="ghost" @click="chooseFiles">
        <template #leading><PhImage aria-hidden="true" /></template>{{ t('chats.chooseAttachments') }}
      </UiButton>
      <UiButton :disabled="!canAddLocation || pickingLocation" variant="ghost" @click="shareCurrentLocation">
        <template #leading><UiIcon name="mapPin" /></template>{{ t('chats.myLocation') }}
      </UiButton>
    </div>
    <UiTextField
      v-model="draft"
      :disabled="!canSend || recordingBusy"
      :label="t('chats.message')"
      :max-rows="3"
      :maxlength="4000"
      :rows="1"
      @keydown.enter="sendOnEnter"
    >
      <template #trailing="{ disabled }">
        <UiButton
          ref="button"
          :aria-controls="pickerId"
          :aria-expanded="popover.open.value"
          aria-haspopup="dialog"
          :aria-label="t('chats.openEmojiPicker')"
          class="chat-compose-emoji-trigger"
          :disabled="disabled"
          icon-only
          :title="t('chats.openEmojiPicker')"
          variant="ghost"
          @click="togglePicker"
          @pointerdown="rememberSelection"
        ><UiIcon class="chat-emoji-icon" name="emoji" /></UiButton>
      </template>
    </UiTextField>
    <ConversationRecorder
      v-if="recordingBusy || (!draft.trim() && !hasSelection)"
      :active="active"
      :can-send="canSend"
      @busy="recordingBusy = $event"
      @send="emit('sendRecording', $event)"
    />
    <UiButton
      v-else
      :aria-label="t('chats.send')"
      :disabled="!attaching || !readyToSend"
      icon-only
      type="submit"
      variant="primary"
    ><UiIcon name="paperPlane" /></UiButton>
    <div
      :id="pickerId"
      ref="panel"
      :aria-label="t('chats.openEmojiPicker')"
      class="chat-message-menu chat-interaction-popover chat-compose-emoji"
      popover="auto"
      role="dialog"
      @keydown.esc="popover.onEscape"
      @toggle="popover.onToggle"
    >
      <EmojiPicker v-if="popover.open.value" @select="insert" />
    </div>
  </form>
</template>
