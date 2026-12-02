<script setup lang="ts">
import {
  computed,
  nextTick,
  ref,
  toRef,
  watch,
} from 'vue';
import {
  browserSession,
  type ConversationSummary,
} from '@fsd/shared/api';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiScrollPagination,
  UiSegmented,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page';
import { useConversations } from '../model/use-conversations';
import ConversationAvatar from './ConversationAvatar.vue';
import ConversationHistory from './ConversationHistory.vue';
import './workspace-chats.css';

const props = defineProps<{ conversationId: string | null }>();
const { locale, t } = useI18n();
const viewerId = computed(() => browserSession?.profile.value?.id);
const csrf = computed(() => browserSession?.profile.value?.csrf_token);
const {
  summaries,
  listState,
  groupsUnavailable,
  nextListCursor,
  listMorePending,
  listMoreError,
  conversation,
  history,
  historyState,
  authors,
  readPosition,
  nextHistoryCursor,
  historyMorePending,
  historyMoreError,
  historySyncError,
  draft,
  outgoing,
  canSend,
  connection,
  reloadList,
  loadMoreList,
  reloadHistory,
  loadMoreHistory,
  sendDraft,
  retryMessage,
  markVisible,
  reconnect,
} = useConversations({ conversationId: toRef(props, 'conversationId'), viewerId, csrf });

const listFilter = ref('all');
const listPanel = ref<HTMLElement>();
const listHeading = ref<HTMLElement>();
const detailHeading = ref<HTMLElement>();
const composeField = ref<HTMLTextAreaElement>();
let lastListOffset = 0;
const filterOptions = computed(() => [
  { value: 'all', label: t('chats.all') },
  { value: 'unread', label: t('chats.unread') },
]);
const visibleSummaries = computed(() => listFilter.value === 'unread'
  ? summaries.value.filter(item => item.unread_count > 0)
  : summaries.value);
const draftLength = computed(() => [...draft.value.trim()].length);
const validDraft = computed(() => draftLength.value > 0 && draftLength.value <= 2000);
const needsReconnect = computed(() => connection.value === 'reconnecting');
const shortDate = computed(() => new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short' }));
const clock = computed(() => new Intl.DateTimeFormat(locale.value, { hour: '2-digit', minute: '2-digit' }));

function displayTime(item: ConversationSummary) {
  const date = new Date(item.activity_at);
  if (!Number.isFinite(date.valueOf())) {
    return '';
  }
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) {
    return clock.value.format(date);
  }
  if (date.toDateString() === yesterday.toDateString()) {
    return t('chats.yesterday');
  }
  return shortDate.value.format(date);
}

function title(item: ConversationSummary) {
  return item.kind === 'trip'
    ? item.trip_title || t('chats.openTrip')
    : item.peer?.display_name || t('chats.personal');
}

function snippet(item: ConversationSummary) {
  if (!item.last_message) {
    return t('chats.emptyHistory');
  }
  const self = item.last_message.sender_id === viewerId.value;
  return (self ? t('chats.yourMessagePrefix') : '') + item.last_message.text;
}

function presence(item: ConversationSummary) {
  if (item.peer?.is_online === undefined) {
    return undefined;
  }
  return item.peer.is_online ? 'online' as const : 'offline' as const;
}

function closeConversation() {
  void navigateTo('/chats', { replace: true });
}

function resizeComposer() {
  const field = composeField.value;
  if (!field) {
    return;
  }
  field.style.blockSize = '46px';
  field.style.blockSize = Math.min(112, field.scrollHeight + 2) + 'px';
}

function send() {
  if (canSend.value && validDraft.value) {
    void sendDraft();
  }
}

function sendOnEnter(event: KeyboardEvent) {
  if (event.shiftKey || event.isComposing || window.matchMedia('(pointer: coarse)').matches) {
    return;
  }
  event.preventDefault();
  send();
}

watch([composeField, draft], resizeComposer, { flush: 'post' });
watch(() => props.conversationId, async (id, previous) => {
  if (id && !previous) {
    lastListOffset = listPanel.value?.scrollTop ?? 0;
  }
  await nextTick();
  if (id !== props.conversationId || !window.matchMedia('(max-width: 767px)').matches) {
    return;
  }
  if (!id && listPanel.value) {
    listPanel.value.scrollTop = lastListOffset;
    listHeading.value?.focus({ preventScroll: true });
  }
  else {
    detailHeading.value?.focus({ preventScroll: true });
  }
});
watch(historyState, async (state, previous) => {
  if (state === 'revoked' && previous === 'ready') {
    await nextTick();
    detailHeading.value?.focus({ preventScroll: true });
  }
});
</script>

<template>
  <WorkspacePage>
    <div class="workspace-chats" :data-open="Boolean(conversationId)">
      <section aria-labelledby="chats-list-title" class="chat-list-panel">
        <header class="chat-list-heading">
          <h1 id="chats-list-title" ref="listHeading" tabindex="-1">{{ t('workspace.chats') }}</h1>
          <UiSegmented v-model="listFilter" :label="t('chats.filter')" :options="filterOptions" />
        </header>
        <div
          ref="listPanel"
          :aria-busy="listState === 'loading' || undefined"
          class="chat-list-scroll"
          data-scroll-region="chat-list"
        >
          <div v-if="listState === 'loading'" class="chat-list-skeleton" role="status">
            <span class="tk-sr-only">{{ t('chats.loadingList') }}</span>
            <div v-for="index in 5" :key="index" class="chat-row">
              <UiSkeleton class="chat-face chat-skeleton-avatar" />
              <div class="chat-skeleton-label">
                <UiSkeleton />
                <UiSkeleton />
              </div>
            </div>
          </div>
          <UiEmptyState
            v-else-if="listState === 'error'"
            illustration="chats"
            size="compact"
            :title="t('chats.listError')"
          >
            <UiButton variant="ghost" @click="reloadList()">{{ t('chats.retry') }}</UiButton>
          </UiEmptyState>
          <template v-else>
            <div v-if="groupsUnavailable" class="chat-list-note" role="status">
              <span>{{ t('chats.groupsUnavailable') }}</span>
              <UiButton variant="ghost" @click="reloadList()">{{ t('chats.retry') }}</UiButton>
            </div>
            <ul v-if="visibleSummaries.length" :aria-label="t('chats.list')" class="chat-rows">
              <li v-for="item in visibleSummaries" :key="item.id">
                <NuxtLink
                  :aria-current="item.id === conversationId ? 'page' : undefined"
                  class="chat-row"
                  :to="'/chats/' + item.id"
                >
                  <ConversationAvatar
                    :conversation="item"
                    loading="lazy"
                    :name="title(item)"
                    :presence="presence(item)"
                  />
                  <span class="chat-row-label">
                    <span class="chat-row-title">{{ title(item) }}</span>
                    <span class="chat-row-copy">{{ snippet(item) }}</span>
                  </span>
                  <span class="chat-row-meta">
                    <time :datetime="item.activity_at">{{ displayTime(item) }}</time>
                    <span v-if="item.unread_count" :aria-label="t('chats.unreadCount', { count: item.unread_count })" class="chat-unread-count">{{ item.unread_count > 99 ? '99+' : item.unread_count }}</span>
                  </span>
                </NuxtLink>
              </li>
            </ul>
            <UiEmptyState
              v-else-if="!nextListCursor && !groupsUnavailable"
              :description="listFilter === 'all' ? t('chats.noConversationsHint') : undefined"
              illustration="chats"
              size="compact"
              :title="t(listFilter === 'unread' ? 'chats.noUnread' : 'chats.noConversations')"
            >
              <UiButton v-if="listFilter === 'unread'" variant="ghost" @click="listFilter = 'all'">{{ t('chats.showAll') }}</UiButton>
            </UiEmptyState>
            <div v-if="listMoreError" class="chat-list-note" role="status">
              <span>{{ t('chats.listMoreError') }}</span>
              <UiButton variant="ghost" @click="loadMoreList()">{{ t('chats.retry') }}</UiButton>
            </div>
            <UiScrollPagination
              v-else-if="nextListCursor"
              :cursor="nextListCursor"
              :loading="listMorePending"
              :root="listPanel"
              @more="loadMoreList()"
            />
          </template>
        </div>
      </section>

      <section :aria-label="t('chats.conversation')" class="chat-detail-panel">
        <div
          v-if="!conversationId || historyState === 'revoked'"
          ref="detailHeading"
          class="chat-detail-empty"
          tabindex="-1"
        >
          <UiEmptyState
            class="chat-illustrated-state"
            :description="conversationId ? t('chats.revokedHint') : undefined"
            illustration="chats"
            :title="t(conversationId ? 'chats.revoked' : 'chats.showConversation')"
          >
            <UiButton v-if="conversationId" @click="closeConversation">{{ t('chats.backToList') }}</UiButton>
          </UiEmptyState>
        </div>
        <template v-else>
          <header class="chat-detail-heading">
            <UiButton
              :aria-label="t('chats.backToList')"
              class="chat-back"
              icon-only
              variant="ghost"
              @click="closeConversation"
            ><UiIcon name="arrowLeft" /></UiButton>
            <template v-if="conversation">
              <ConversationAvatar
                :conversation="conversation"
                :name="title(conversation)"
                :presence="presence(conversation)"
              />
              <div ref="detailHeading" class="chat-title" tabindex="-1">
                <h2>{{ title(conversation) }}</h2>
                <p>{{ t(conversation.kind === 'trip' ? 'chats.openTrip' : presence(conversation) === 'online' ? 'chats.online' : 'chats.personal') }}</p>
              </div>
            </template>
            <div
              v-else
              ref="detailHeading"
              class="chat-title"
              tabindex="-1"
            >
              <UiSkeleton v-if="historyState === 'loading'" class="chat-detail-title-skeleton" />
              <h2 v-else>{{ t('chats.conversation') }}</h2>
            </div>
            <UiButton
              :aria-label="t('chats.close')"
              class="chat-close"
              icon-only
              variant="ghost"
              @click="closeConversation"
            ><UiIcon name="close" /></UiButton>
          </header>
          <div v-if="needsReconnect" class="chat-reconnect" role="status">
            <span>{{ t('chats.reconnecting') }}</span>
            <UiButton variant="ghost" @click="reconnect()">{{ t('chats.retry') }}</UiButton>
          </div>
          <div v-else-if="historySyncError" class="chat-reconnect" role="status">
            <span>{{ t('chats.historySyncError') }}</span>
            <UiButton variant="ghost" @click="reloadHistory()">{{ t('chats.retry') }}</UiButton>
          </div>
          <div v-if="historyState === 'loading'" class="chat-history-skeleton chat-timeline" role="status">
            <span class="tk-sr-only">{{ t('chats.historyLoading') }}</span>
            <UiSkeleton v-for="index in 4" :key="index" />
          </div>
          <div v-else-if="historyState === 'error'" class="chat-detail-empty">
            <UiEmptyState illustration="chats" :title="t('chats.historyError')">
              <UiButton @click="reloadHistory()">{{ t('chats.retry') }}</UiButton>
            </UiEmptyState>
          </div>
          <ConversationHistory
            v-else
            :key="conversationId"
            :authors="authors"
            :can-send="canSend"
            :load-older="loadMoreHistory"
            :messages="history"
            :next-cursor="nextHistoryCursor"
            :older-error="historyMoreError"
            :older-pending="historyMorePending"
            :outgoing="outgoing"
            :read-position="readPosition"
            :viewer-id="viewerId"
            @retry="retryMessage"
            @visible="markVisible"
          />
          <div v-if="historyState === 'loading'" aria-hidden="true" class="chat-compose chat-compose-skeleton">
            <UiSkeleton />
            <UiSkeleton />
          </div>
          <template v-else-if="historyState === 'ready'">
            <div v-if="conversation?.can_send === false" class="chat-read-only" role="status">
              <UiIcon name="lock" />
              <div>
                <h3>{{ t('chats.readOnly') }}</h3>
                <p>{{ t(conversation.kind === 'trip' ? 'chats.readOnlyTrip' : 'chats.readOnlyDirect') }}</p>
              </div>
            </div>
            <div v-else-if="conversation?.can_send === null" class="chat-read-only" role="status">
              <UiIcon name="lock" />
              <span>{{ t('chats.checkPermission') }}</span>
            </div>
            <form v-else class="chat-compose" @submit.prevent="send">
              <label class="tk-sr-only" for="chat-draft">{{ t('chats.message') }}</label>
              <textarea
                id="chat-draft"
                ref="composeField"
                v-model="draft"
                class="chat-draft"
                :disabled="!canSend"
                maxlength="4000"
                :placeholder="t('chats.message')"
                rows="1"
                @keydown.enter="sendOnEnter"
              />
              <UiButton
                :aria-label="t('chats.send')"
                :disabled="!canSend || !validDraft"
                icon-only
                type="submit"
                variant="primary"
              ><UiIcon name="paperPlane" /></UiButton>
            </form>
          </template>
        </template>
      </section>
    </div>
  </WorkspacePage>
</template>
