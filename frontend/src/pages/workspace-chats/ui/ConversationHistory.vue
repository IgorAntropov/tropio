<script setup lang="ts">
import {
  computed,
  nextTick,
  ref,
  watch,
} from 'vue';
import type {
  ConversationMessage,
  ConversationReactions,
  ConversationReceiptStatus,
} from '@fsd/shared/api';
import type { components } from '@fsd/shared/api/openapi';
import {
  UiButton,
  UiScrollArea,
} from '@fsd/shared/ui/kit';
import type { Outgoing } from '../model/use-conversations';
import ConversationMessageRow from './ConversationMessageRow.vue';
import ConversationOutgoing from './ConversationOutgoing.vue';

const props = withDefaults(defineProps<{
  messages: ConversationMessage[];
  conversationId: string;
  mediaListened: Set<string>;
  authors: Record<string, components['schemas']['ConversationIdentity']>;
  outgoing: Outgoing[];
  reactionSummaries: Map<string, ConversationReactions>;
  reactionPending: Set<string>;
  receiptSummaries: Map<string, ConversationReceiptStatus>;
  group: boolean;
  authorName: (id: string) => string;
  viewerId: string | undefined;
  readPosition: string | null;
  nextCursor: string | null;
  olderPending: boolean;
  olderError: boolean;
  canSend: boolean;
  loadOlder: () => Promise<unknown>;
  anchor?: string;
  newerCursor?: string | null;
  newerPending?: boolean;
  newerError?: boolean;
  loadNewer?: () => Promise<unknown>;
  observeVisible?: boolean;
}>(), {
  anchor: undefined,
  newerCursor: null,
  loadNewer: undefined,
  observeVisible: true,
});
const emit = defineEmits<{
  retry: [clientId: string];
  cancelUpload: [clientId: string];
  removeAttachment: [clientId: string, attachmentId?: string];
  visible: [message: ConversationMessage];
  reply: [message: ConversationMessage];
  jump: [id: string];
  react: [id: string, emoji: string];
  people: [id: string];
  readers: [id: string];
  listened: [id: string];
}>();
const { locale, t } = useI18n();
const historyArea = ref<InstanceType<typeof UiScrollArea>>();
const viewport = computed(() => historyArea.value?.viewport);
const firstUnread = ref<string>();
const highlighted = ref(false);
const currentRead = computed(() => BigInt(props.readPosition ?? 0));
const initialPlacement = ref(false);
let followEnd = true;
let paging = false;

const clock = computed(() => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit' }));
const calendar = computed(() => new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'long', year: 'numeric' }));
const rows = computed(() => {
  let previousDate: string | undefined;
  return props.messages.map((message) => {
    const dateTime = new Date(message.created_at);
    const date = calendar.value.format(dateTime);
    const showDate = previousDate !== date;
    previousDate = date;
    return {
      message,
      date,
      showDate,
      time: clock.value.format(dateTime),
      mine: message.sender_id === props.viewerId,
      author: props.authors[message.sender_id],
    };
  });
});

function isUnread(message: ConversationMessage) {
  return message.sender_id !== props.viewerId && BigInt(message.position) > currentRead.value;
}

function trackScroll() {
  const panel = viewport.value;
  if (panel) {
    followEnd = panel.scrollHeight - panel.clientHeight - panel.scrollTop < 32;
  }
}

function retryFromHistory(clientId: string) {
  viewport.value?.focus({ preventScroll: true });
  emit('retry', clientId);
}

function offsetInside(panel: HTMLElement, element: HTMLElement) {
  return element.getBoundingClientRect().top - panel.getBoundingClientRect().top;
}

function visibleRows(panel: HTMLElement) {
  const boundary = panel.getBoundingClientRect();
  return [...panel.querySelectorAll<HTMLElement>('[data-chat-message]')].filter((row) => {
    const bounds = row.getBoundingClientRect();
    return bounds.bottom > boundary.top && bounds.top < boundary.bottom;
  });
}

async function more(direction: 'older' | 'newer') {
  const panel = viewport.value;
  const cursor = direction === 'older' ? props.nextCursor : props.newerCursor;
  const load = direction === 'older' ? props.loadOlder : props.loadNewer;
  if (!panel || paging || !cursor || !load || props.olderPending || props.newerPending) {
    return;
  }
  paging = true;
  const anchor = visibleRows(panel)[0];
  const offset = anchor ? offsetInside(panel, anchor) : undefined;
  try {
    await load();
    await nextTick();
    if (anchor?.isConnected && offset !== undefined) {
      panel.scrollTop += offsetInside(panel, anchor) - offset;
    }
  }
  finally {
    paging = false;
    trackScroll();
  }
}

function anchorElement(panel: HTMLElement, id?: string) {
  return id ? panel.querySelector<HTMLElement>('[data-chat-message="' + CSS.escape(id) + '"]') : undefined;
}

function scrollToLatest(moveFocus = true) {
  const panel = viewport.value;
  if (panel) {
    panel.scrollTop = panel.scrollHeight;
    trackScroll();
    if (moveFocus) {
      panel.focus({ preventScroll: true });
    }
  }
}

defineExpose({ scrollToLatest });

watch([viewport, () => props.messages, () => props.outgoing, () => props.observeVisible], ([panel, messages, pending, observe], previous) => {
  if (!panel || observe === false) {
    return;
  }
  firstUnread.value ??= messages.find(isUnread)?.id;
  if (!initialPlacement.value) {
    const anchor = anchorElement(panel, props.anchor);
    const unread = anchorElement(panel, firstUnread.value);
    if (anchor) {
      panel.scrollTop += offsetInside(panel, anchor) - Math.max(12, (panel.clientHeight - anchor.offsetHeight) / 2);
      anchor.focus({ preventScroll: true });
    }
    else {
      panel.scrollTop = unread ? panel.scrollTop + offsetInside(panel, unread) - 24 : panel.scrollHeight;
    }
    trackScroll();
    initialPlacement.value = true;
    return;
  }
  const last = messages.at(-1)?.id;
  const oldLast = previous?.[1]?.at(-1)?.id;
  if (!props.anchor && !paging && ((last !== oldLast && followEnd) || pending.length > (previous?.[2]?.length ?? 0))) {
    panel.scrollTop = panel.scrollHeight;
  }
}, { flush: 'post', immediate: true });

watch(initialPlacement, (placed, _, cleanup) => {
  if (placed && props.anchor) {
    highlighted.value = true;
    const timer = setTimeout(() => {
      highlighted.value = false;
    }, 2500);
    cleanup(() => clearTimeout(timer));
  }
});

watch(() => [viewport.value, initialPlacement.value, props.messages, currentRead.value, props.observeVisible] as const, ([panel, placed, messages, , observeVisible], _, cleanup) => {
  if (!panel || !placed || observeVisible === false || typeof IntersectionObserver !== 'function') {
    return;
  }
  const candidates = new Map(messages.filter(isUnread).map(message => [message.id, message]));
  if (!candidates.size) {
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    if (document.visibilityState !== 'visible' || props.observeVisible === false || !panel.getClientRects().length) {
      return;
    }
    let latest: ConversationMessage | undefined;
    for (const entry of entries) {
      if (!entry.isIntersecting || entry.intersectionRect.height <= 0) {
        continue;
      }
      const message = candidates.get((entry.target as HTMLElement).dataset.chatMessage ?? '');
      if (message && isUnread(message) && (!latest || BigInt(message.position) > BigInt(latest.position))) {
        latest = message;
      }
    }
    if (latest) {
      emit('visible', latest);
    }
  }, { root: panel });

  function observe() {
    observer.disconnect();
    if (document.visibilityState === 'visible' && panel) {
      for (const row of panel.querySelectorAll<HTMLElement>('[data-chat-message]')) {
        if (candidates.has(row.dataset.chatMessage ?? '')) {
          observer.observe(row);
        }
      }
    }
  }

  observe();
  document.addEventListener('visibilitychange', observe);
  cleanup(() => {
    observer.disconnect();
    document.removeEventListener('visibilitychange', observe);
  });
}, { flush: 'post' });
</script>

<template>
  <UiScrollArea
    ref="historyArea"
    :aria-label="t('chats.history')"
    class="chat-history-scroll"
    data-scroll-region="chat-history"
    tabindex="0"
    @scroll.passive="trackScroll"
  >
    <div v-if="messages.length || outgoing.length || nextCursor" class="chat-timeline">
      <div v-if="nextCursor" class="chat-history-more">
        <p v-if="olderError" role="status">{{ t('chats.historyMoreError') }}</p>
        <UiButton
          :loading="olderPending"
          variant="ghost"
          @click="more('older')"
        >{{ t(olderError ? 'chats.retry' : 'chats.older') }}</UiButton>
      </div>
      <template v-for="row in rows" :key="row.message.id">
        <div v-if="row.showDate" class="chat-date">{{ row.date }}</div>
        <div v-if="row.message.id === firstUnread" class="chat-unread-divider">{{ t('chats.newMessages') }}</div>
        <ConversationMessageRow
          :active="observeVisible"
          :anchor="row.message.id === anchor"
          :author="row.author"
          :can-send="canSend"
          :conversation-id="conversationId"
          :group="group"
          :highlight="row.message.id === anchor && highlighted"
          :listened="mediaListened.has(row.message.id)"
          :message="row.message"
          :mine="row.mine"
          :pending="reactionPending.has(row.message.id)"
          :quote-author="row.message.reply_to ? authorName(row.message.reply_to.sender_id) : ''"
          :reactions="reactionSummaries.get(row.message.id)"
          :receipt="receiptSummaries.get(row.message.id)"
          :time="row.time"
          @jump="emit('jump', $event)"
          @listened="emit('listened', $event)"
          @people="emit('people', $event)"
          @react="(id, emoji) => emit('react', id, emoji)"
          @readers="emit('readers', $event)"
          @reply="emit('reply', $event)"
        />
      </template>
      <ConversationOutgoing
        v-for="message in outgoing"
        :key="message.clientId"
        :attachment-batch="message.attachmentBatch"
        :can-retry="canSend"
        :created-at="message.createdAt"
        :media-kind="message.media?.kind"
        :quote="message.reply"
        :quote-author="message.reply ? authorName(message.reply.sender_id) : ''"
        :state="message.state"
        :text="message.text"
        :time="clock.format(new Date(message.createdAt))"
        @cancel-upload="emit('cancelUpload', message.clientId)"
        @jump="emit('jump', $event)"
        @remove-attachment="emit('removeAttachment', message.clientId, $event)"
        @retry="retryFromHistory(message.clientId)"
      />
      <div v-if="newerCursor" class="chat-history-more">
        <p v-if="newerError" role="status">{{ t('chats.historyNewerError') }}</p>
        <UiButton :loading="newerPending" variant="ghost" @click="more('newer')">{{ t(newerError ? 'chats.retry' : 'chats.newer') }}</UiButton>
      </div>
    </div>
    <div v-else class="chat-history-empty">
      <h3>{{ t('chats.emptyHistory') }}</h3>
    </div>
  </UiScrollArea>
</template>
