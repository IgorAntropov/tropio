<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  useId,
  watch,
} from 'vue';
import {
  PhArrowBendUpLeft,
  PhChecks,
  PhDotsThree,
  PhUsers,
} from '@phosphor-icons/vue';
import { conversationsApi } from '@fsd/shared/api';
import type {
  ConversationMessage,
  ConversationReactions,
  ConversationReceiptStatus,
} from '@fsd/shared/api';
import { EmojiPicker } from '@fsd/shared/ui/emoji';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiAvatar,
  UiButton,
} from '@fsd/shared/ui/kit';
import { useChatPopover } from '../model/use-chat-popover';
import ConversationFileAttachments from './ConversationFileAttachments.vue';
import ConversationLocationCard from './ConversationLocationCard.vue';
import ConversationMediaPlayer from './ConversationMediaPlayer.vue';
import ConversationQuote from './ConversationQuote.vue';

const props = defineProps<{
  message: ConversationMessage;
  conversationId: string;
  listened?: boolean;
  time: string;
  mine: boolean;
  group: boolean;
  receipt?: ConversationReceiptStatus;
  canSend: boolean;
  active: boolean;
  highlight?: boolean;
  anchor?: boolean;
  author?: { display_name: string; avatar?: { url: string } | null; is_online?: boolean };
  quoteAuthor: string;
  reactions?: ConversationReactions;
  pending?: boolean;
}>();
const emit = defineEmits<{
  reply: [message: ConversationMessage];
  jump: [id: string];
  react: [id: string, emoji: string];
  people: [id: string];
  readers: [id: string];
  listened: [id: string];
}>();
const { t } = useI18n();
const menuId = useId();
const panel = ref<HTMLElement>();
const button = ref<InstanceType<typeof UiButton>>();
const moreEmoji = ref(false);
const popover = useChatPopover(panel, computed(() => button.value?.$el as HTMLElement | undefined));
const canOpenReaders = computed(() => props.mine && props.group);
const hasActions = computed(() => props.canSend || canOpenReaders.value);
const receiptStatus = computed(() => props.receipt ?? props.message.receipt_status ?? 'sent');
const receiptLabel = computed(() => t(`chats.${receiptStatus.value}`));
const quickReactions = ['👍', '❤️', '😂', '😮', '😢'];
let hold: { id: number; x: number; y: number; startedAt: number } | undefined;

function cancelHold() {
  hold = undefined;
}

function openMenu(point?: { x: number; y: number }) {
  if (props.active && hasActions.value) {
    void popover.show(point);
  }
}

function contextMenu(event: MouseEvent) {
  if (event.target instanceof Element && event.target.closest('a, video')) {
    return;
  }
  if (props.active && hasActions.value) {
    event.preventDefault();
    if (!hold) {
      openMenu(event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : undefined);
    }
  }
}

function showByKey(event: KeyboardEvent) {
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    event.preventDefault();
    openMenu();
  }
}

function startHold(event: PointerEvent) {
  if (event.pointerType !== 'touch' || !props.active || !hasActions.value
    || (event.target instanceof Element && Boolean(event.target.closest('button, a, video')))) {
    return;
  }
  const { clientX: x, clientY: y, pointerId: id } = event;
  hold = {
    id,
    x,
    y,
    startedAt: performance.now(),
  };
}

function finishHold(event: PointerEvent) {
  const gesture = hold;
  cancelHold();
  if (gesture?.id === event.pointerId && performance.now() - gesture.startedAt >= 500) {
    setTimeout(() => openMenu({ x: gesture.x, y: gesture.y }), 0);
  }
}

function moveHold(event: PointerEvent) {
  if (hold?.id === event.pointerId && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 10) {
    cancelHold();
  }
}

function reply() {
  popover.dismiss();
  emit('reply', props.message);
}

function showReaders() {
  if (canOpenReaders.value && props.active) {
    if (popover.open.value) {
      popover.dismiss(true);
    }
    emit('readers', props.message.id);
  }
}

function react(emoji: string) {
  if (popover.open.value) {
    popover.dismiss(true);
  }
  emit('react', props.message.id, emoji);
}

async function togglePicker() {
  moreEmoji.value = !moreEmoji.value;
  await nextTick();
  popover.position();
  if (moreEmoji.value && !window.matchMedia('(pointer: coarse)').matches) {
    panel.value?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
  }
}

watch(popover.open, (open) => {
  if (!open) {
    moreEmoji.value = false;
  }
});
watch([() => props.active, hasActions, () => props.canSend], ([active, actions, canSend], [, , couldSend]) => {
  if (!active || !actions || canSend !== couldSend) {
    popover.dismiss();
    cancelHold();
  }
});
onBeforeUnmount(cancelHold);
</script>

<template>
  <article
    class="chat-message"
    :class="{ 'chat-message-own': mine }"
    :data-chat-message="message.id"
    :data-search-anchor="anchor || undefined"
    :data-search-highlight="highlight || undefined"
    :tabindex="anchor ? -1 : undefined"
    @contextmenu="contextMenu"
    @pointercancel="cancelHold"
    @pointerdown="startHold"
    @pointermove="moveHold"
    @pointerup="finishHold"
  >
    <UiAvatar
      v-if="!mine"
      class="chat-history-avatar"
      :name="author?.display_name || t('chats.traveler')"
      :presence="author?.is_online === undefined ? undefined : author.is_online ? 'online' : 'offline'"
      :src="author?.avatar?.url"
    />
    <div class="chat-bubble">
      <div v-if="!mine" class="chat-message-author">{{ author?.display_name || t('chats.traveler') }}</div>
      <ConversationQuote
        v-if="message.reply_to"
        :author="quoteAuthor"
        interactive
        :quote="message.reply_to"
        @jump="emit('jump', $event)"
      />
      <p v-if="message.text">{{ message.text }}</p>
      <ConversationFileAttachments
        v-if="message.attachments?.length"
        :active="active"
        :attachments="message.attachments"
        :conversation-id="conversationId"
        :message-id="message.id"
      />
      <ConversationLocationCard v-if="message.location" :active="active" :location="message.location" />
      <ConversationMediaPlayer
        v-if="message.media"
        :duration-ms="message.media.duration_ms"
        :kind="message.media.kind"
        :listened="mine || message.media.kind !== 'voice' ? undefined : listened || message.media.listened === true"
        :src="conversationsApi.mediaUrl(conversationId, message.id, message.media.id)"
        :waveform="message.media.waveform"
        @listened="emit('listened', message.id)"
      />
      <div class="chat-message-meta">
        <time :datetime="message.created_at">{{ time }}</time>
        <component
          :is="canOpenReaders ? 'button' : 'span'"
          v-if="mine"
          :aria-haspopup="canOpenReaders ? 'dialog' : undefined"
          :aria-label="canOpenReaders ? t('chats.receiptReadersAction', { status: receiptLabel }) : receiptLabel"
          class="chat-message-status"
          :data-receipt-status="receiptStatus"
          :role="canOpenReaders ? undefined : 'img'"
          :title="receiptLabel"
          :type="canOpenReaders ? 'button' : undefined"
          @click="showReaders"
        >
          <UiIcon v-if="receiptStatus === 'sent'" name="check" />
          <PhChecks
            v-else
            aria-hidden="true"
            focusable="false"
            size="1em"
            weight="regular"
          />
        </component>
        <UiButton
          v-if="hasActions"
          ref="button"
          :aria-controls="menuId"
          :aria-expanded="popover.open.value"
          aria-haspopup="dialog"
          :aria-label="t('chats.messageActions')"
          class="chat-actions-trigger"
          :expand-hit-area="!canOpenReaders"
          icon-only
          size="2xs"
          :title="t('chats.messageActions')"
          variant="ghost"
          @click="popover.open.value ? popover.dismiss() : openMenu()"
          @keydown="showByKey"
        ><PhDotsThree aria-hidden="true" weight="bold" /></UiButton>
      </div>
      <div v-if="reactions?.items.length" class="chat-reactions">
        <template v-for="reaction in reactions.items" :key="reaction.emoji">
          <UiButton
            v-if="canSend"
            :aria-label="t('chats.reactionCount', { emoji: reaction.emoji, count: reaction.count })"
            :aria-pressed="reactions.own_emoji === reaction.emoji"
            class="chat-reaction"
            :disabled="pending"
            size="2xs"
            variant="ghost"
            @click="react(reaction.emoji)"
          ><span aria-hidden="true">{{ reaction.emoji }}</span>{{ reaction.count }}</UiButton>
          <span
            v-else
            :aria-label="t('chats.reactionCount', { emoji: reaction.emoji, count: reaction.count })"
            class="chat-reaction chat-reaction-readonly"
            role="img"
          ><span aria-hidden="true">{{ reaction.emoji }}</span>{{ reaction.count }}</span>
        </template>
        <UiButton
          :aria-label="t('chats.reactionPeople')"
          class="chat-reaction-people-trigger"
          icon-only
          size="2xs"
          :title="t('chats.reactionPeople')"
          variant="ghost"
          @click="emit('people', message.id)"
        ><PhUsers aria-hidden="true" /></UiButton>
      </div>
    </div>
    <div
      v-if="hasActions"
      :id="menuId"
      ref="panel"
      :aria-label="t('chats.messageActions')"
      class="chat-message-menu chat-interaction-popover"
      :class="{ 'chat-interaction-popover-readonly': !canSend }"
      popover="auto"
      role="dialog"
      @keydown.esc="popover.onEscape"
      @toggle="popover.onToggle"
    >
      <div
        v-if="canSend"
        :aria-label="t('chats.quickReactions')"
        class="chat-quick-reactions"
        role="group"
      >
        <UiButton
          v-for="emoji in quickReactions"
          :key="emoji"
          :aria-label="t('chats.chooseReaction', { emoji })"
          :aria-pressed="reactions?.own_emoji === emoji"
          :disabled="pending"
          icon-only
          variant="ghost"
          @click="react(emoji)"
        >{{ emoji }}</UiButton>
        <UiButton
          :aria-expanded="moreEmoji"
          :aria-label="t('chats.moreReactions')"
          :disabled="pending"
          icon-only
          :title="t('chats.moreReactions')"
          variant="ghost"
          @click="togglePicker"
        ><UiIcon class="chat-emoji-icon" name="emoji" /></UiButton>
      </div>
      <EmojiPicker v-if="canSend && moreEmoji" @select="react" />
      <UiButton
        v-if="canSend"
        class="chat-reply-action"
        variant="ghost"
        @click="reply"
      >
        <template #leading><PhArrowBendUpLeft aria-hidden="true" /></template>{{ t('chats.reply') }}
      </UiButton>
      <UiButton
        v-if="canOpenReaders"
        class="chat-readers-action"
        variant="ghost"
        @click="showReaders"
      >
        <template #leading><PhChecks aria-hidden="true" /></template>{{ t('chats.receiptReaders') }}
      </UiButton>
    </div>
  </article>
</template>
