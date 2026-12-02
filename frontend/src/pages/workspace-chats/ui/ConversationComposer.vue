<script setup lang="ts">
import {
  computed,
  nextTick,
  ref,
  useId,
  watch,
} from 'vue';
import { EmojiPicker } from '@fsd/shared/ui/emoji';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiTextField,
} from '@fsd/shared/ui/kit';
import type { CapturedChatRecording } from '../model/chat-recording';
import { insertChatEmoji } from '../model/conversation-interactions';
import type { ConversationQuote as Quote } from '../model/conversation-interactions';
import { useChatPopover } from '../model/use-chat-popover';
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
const emit = defineEmits<{ send: []; sendRecording: [recording: CapturedChatRecording]; cancelReply: []; jump: [id: string] }>();
const { t } = useI18n();
const form = ref<HTMLFormElement>();
const panel = ref<HTMLElement>();
const button = ref<InstanceType<typeof UiButton>>();
const pickerId = useId();
const popover = useChatPopover(panel, computed(() => button.value?.$el as HTMLElement | undefined), true);
const limitNotice = ref(false);
const recordingBusy = ref(false);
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
  void popover.show(undefined, !window.matchMedia('(pointer: coarse)').matches);
}

function send() {
  popover.dismiss();
  if (props.canSend && props.validDraft && !recordingBusy.value) {
    emit('send');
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

defineExpose({ focus });
</script>

<template>
  <form ref="form" class="chat-compose" @submit.prevent="send">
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
      v-if="recordingBusy || !draft.trim()"
      :active="active"
      :can-send="canSend"
      @busy="recordingBusy = $event"
      @send="emit('sendRecording', $event)"
    />
    <UiButton
      v-else
      :aria-label="t('chats.send')"
      :disabled="!canSend || !validDraft"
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
