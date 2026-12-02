<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  toRef,
  watch,
} from 'vue';
import {
  browserSession,
  type ConversationMessage,
  type ConversationSummary,
} from '@fsd/shared/api';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiScrollArea,
  UiScrollPagination,
  UiSearchField,
  UiSegmented,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page';
import { chatAttachmentLabel } from '../model/chat-attachments';
import type { AttachmentSelection } from '../model/chat-attachments';
import {
  chatMediaLabel,
  provideChatPlayback,
} from '../model/chat-playback';
import type { CapturedChatRecording } from '../model/chat-recording';
import { quoteMessage } from '../model/conversation-interactions';
import { useConversationPanels } from '../model/use-conversation-panels';
import { useConversationReactions } from '../model/use-conversation-reactions';
import { useConversationReceipts } from '../model/use-conversation-receipts';
import { useConversations } from '../model/use-conversations';
import ConversationAvatar from './ConversationAvatar.vue';
import ConversationComposer from './ConversationComposer.vue';
import ConversationDetailsPanel from './ConversationDetailsPanel.vue';
import ConversationHistory from './ConversationHistory.vue';
import ConversationReactionPeople from './ConversationReactionPeople.vue';
import ConversationReaders from './ConversationReaders.vue';
import ConversationSearchPanel from './ConversationSearchPanel.vue';
import './workspace-chats.css';

const props = defineProps<{ conversationId: string | null }>();
const { locale, t } = useI18n();
const playback = provideChatPlayback();
const viewerId = computed(() => browserSession?.profile.value?.id);
const csrf = computed(() => browserSession?.profile.value?.csrf_token);
const listQuery = ref('');
const listFilter = ref('all');
const listUnreadOnly = computed(() => listFilter.value === 'unread');
const searchingList = computed(() => Boolean(listQuery.value.trim()));
const selectedId = toRef(props, 'conversationId');
const {
  summaries,
  listState,
  groupsUnavailable,
  nextListCursor,
  listMorePending,
  listMoreError,
  sessionAllowed,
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
  replyDraft,
  outgoing,
  reactionEvent,
  receiptEvent,
  acceptHistory,
  canSend,
  connection,
  reloadList,
  loadMoreList,
  reloadHistory,
  loadMoreHistory,
  sendDraft,
  sendRecording,
  markMediaListened,
  mediaListened,
  retryMessage,
  cancelAttachmentUpload,
  removeOutgoingAttachment,
  markVisible,
  markContextVisible,
  advanceReadPosition,
  reportRestrictedRead,
  reportMessageFailure,
  reconnect,
} = useConversations({
  conversationId: selectedId,
  viewerId,
  csrf,
  listQuery,
  listUnreadOnly,
});

const panelAllowed = computed(() => sessionAllowed.value && historyState.value === 'ready' && Boolean(conversation.value));
const panels = useConversationPanels({
  conversationId: selectedId,
  viewerId,
  csrf,
  allowed: panelAllowed,
  onDenied: reportRestrictedRead,
  onMessageDenied: reportMessageFailure,
  onReadPosition: advanceReadPosition,
  onMessages: acceptHistory,
});
const { panel, details, detailsState, context, contextAnchor, contextSource, contextRevision, replyJumpIssue, olderState, newerState } = panels;
const contextMessages = computed(() => context.value?.items.toReversed() ?? []);
const reactions = useConversationReactions({
  conversationId: selectedId,
  viewerId,
  csrf,
  allowed: panelAllowed,
  canSend,
  messageIds: computed(() => [...new Set([...history.value, ...contextMessages.value].map(item => item.id))]),
  event: reactionEvent,
  onDenied: reportMessageFailure,
});
const { summaries: reactionSummaries, pending: reactionPending, people, peopleOpen, peopleState, peopleCursor, syncError: reactionSyncError, writeError: reactionWriteError } = reactions;
const receiptConversationId = computed(() => selectedId.value?.toLowerCase() ?? null);
const receiptAllowed = computed(() => sessionAllowed.value && conversation.value?.id === receiptConversationId.value);
const groupConversation = computed(() => conversation.value?.kind === 'trip');
const receipts = useConversationReceipts({
  conversationId: receiptConversationId,
  viewerId,
  csrf,
  allowed: receiptAllowed,
  group: groupConversation,
  messages: computed(() => context.value ? contextMessages.value : history.value),
  event: receiptEvent,
  onDenied: reportRestrictedRead,
  onMessageDenied: reportMessageFailure,
});
const { summaries: receiptSummaries, readers, readersOpen, readersState } = receipts;
const listArea = ref<InstanceType<typeof UiScrollArea>>();
const listPanel = computed(() => listArea.value?.viewport);
const listHeading = ref<HTMLElement>();
const detailHeading = ref<HTMLElement>();
const panelHeading = ref<HTMLElement>();
const panelArea = ref<InstanceType<typeof UiScrollArea>>();
const panelViewport = computed(() => panelArea.value?.viewport);
const searchButton = ref<InstanceType<typeof UiButton>>();
const detailsButton = ref<InstanceType<typeof UiButton>>();
const ordinaryHistory = ref<InstanceType<typeof ConversationHistory>>();
const composer = ref<InstanceType<typeof ConversationComposer>>();
const wide = ref(false);
const showConversation = computed(() => wide.value || !panel.value);
watch([selectedId, contextRevision, showConversation, panelAllowed], playback.stop, { flush: 'sync' });
let layout: MediaQueryList | undefined;
let searchOffset = 0;
let lastListOffset = 0;
const filterOptions = computed(() => [
  { value: 'all', label: t('chats.all') },
  { value: 'unread', label: t('chats.unread') },
]);
const visibleSummaries = computed(() => listFilter.value === 'unread'
  ? summaries.value.filter(item => item.unread_count > 0)
  : summaries.value);
const draftLength = computed(() => [...draft.value.trim()].length);
const validDraft = computed(() => draftLength.value <= 2000 && !draft.value.includes('\0') && !/[\uD800-\uDFFF]/u.test(draft.value));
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
  const preview = messagePreview(item.last_message);
  return (self ? t('chats.yourMessagePrefix') : '') + preview;
}

function messagePreview(message: ConversationMessage) {
  const label = message.media
    ? chatMediaLabel(message.media.kind)
    : chatAttachmentLabel(message.attachments?.length ?? 0, Boolean(message.location));
  return message.text || (label ? t(label) : '');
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

function updateLayout() {
  wide.value = layout?.matches ?? false;
}

function rememberPanelOffset() {
  if (panel.value === 'search') {
    searchOffset = panelViewport.value?.scrollTop ?? 0;
  }
}

async function openPanel(mode: 'search' | 'details') {
  rememberPanelOffset();
  panels.openPanel(mode);
  await nextTick();
  if (panelViewport.value) {
    panelViewport.value.scrollTop = mode === 'search' ? searchOffset : 0;
  }
  panelHeading.value?.focus({ preventScroll: true });
}

async function closePanel() {
  const origin = panel.value === 'search' ? searchButton : detailsButton;
  rememberPanelOffset();
  panel.value = null;
  await nextTick();
  origin.value?.$el.focus({ preventScroll: true });
}

function closePanelOnEscape(event: KeyboardEvent) {
  if (!event.defaultPrevented) {
    event.stopPropagation();
    void closePanel();
  }
}

async function selectResult(id: string) {
  if (await panels.openResult(id) && !wide.value && panel.value === 'search') {
    rememberPanelOffset();
    panel.value = null;
  }
}

async function returnToLatest(moveFocus = true) {
  panels.clearContext();
  await nextTick();
  ordinaryHistory.value?.scrollToLatest(moveFocus);
}

function observeContext(message: Parameters<typeof markContextVisible>[0]) {
  if (showConversation.value && context.value?.items.some(item => item.id === message.id)) {
    markContextVisible(message);
  }
}

function authorName(id: string) {
  const peer = conversation.value?.peer;
  return authors.value[id]?.display_name
    || context.value?.authors[id]?.display_name
    || (peer?.id === id && peer.display_name)
    || (viewerId.value === id && browserSession?.profile.value?.display_name)
    || t('chats.traveler');
}

function replyTo(message: ConversationMessage) {
  if (canSend.value) {
    replyDraft.value = quoteMessage({ ...message, text: messagePreview(message) });
    composer.value?.focus();
  }
}

onMounted(() => {
  layout = window.matchMedia('(min-width: 1200px)');
  layout.addEventListener('change', updateLayout);
  updateLayout();
});
onUnmounted(() => layout?.removeEventListener('change', updateLayout));

function send(selection: AttachmentSelection) {
  if (canSend.value && validDraft.value && (draftLength.value > 0 || selection.files.length || selection.location)) {
    if (context.value) {
      void returnToLatest(false);
    }
    void sendDraft(selection);
  }
}

function sendCapture(recording: CapturedChatRecording) {
  if (canSend.value && showConversation.value) {
    if (context.value) {
      void returnToLatest(false);
    }
    void sendRecording(recording);
  }
}

watch(() => props.conversationId, async (id, previous) => {
  searchOffset = 0;
  if (id && !previous) {
    lastListOffset = listPanel.value?.scrollTop ?? 0;
  }
  await nextTick();
  if (id !== props.conversationId || !window.matchMedia('(max-width: 767px)').matches) {
    return;
  }
  if (!id && listPanel.value) {
    listPanel.value.scrollTop = lastListOffset;
    const previousRow = previous
      ? listPanel.value.querySelector<HTMLAnchorElement>(`a[href="/chats/${CSS.escape(previous)}"]`)
      : null;
    const focusTarget = previousRow ?? listHeading.value;
    focusTarget?.focus({ preventScroll: true });
  }
  else {
    detailHeading.value?.focus({ preventScroll: true });
  }
});
watch([listQuery, listFilter], () => {
  if (listPanel.value) {
    listPanel.value.scrollTop = 0;
  }
});
watch([sessionAllowed, viewerId], ([allowed, viewer], [, previous]) => {
  if (!allowed || viewer !== previous) {
    listQuery.value = '';
    listFilter.value = 'all';
  }
});
watch(() => conversation.value?.can_send, (access, previous) => {
  if (panel.value === 'details' && typeof access === 'boolean' && access !== previous) {
    void panels.loadDetails();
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
    <div class="workspace-chats" :data-open="Boolean(conversationId)" :data-pane="panel || undefined">
      <section aria-labelledby="chats-list-title" class="chat-list-panel">
        <header class="chat-list-heading">
          <h1
            id="chats-list-title"
            ref="listHeading"
            class="tk-sr-only"
            tabindex="-1"
          >{{ t('workspace.chats') }}</h1>
          <UiSearchField
            v-model="listQuery"
            class="chat-list-search"
            :disabled="!sessionAllowed"
            :label="t('chats.searchList')"
            :maxlength="160"
            @confirm="reloadList()"
          />
          <UiScrollArea class="chat-list-filters">
            <UiSegmented
              v-model="listFilter"
              :label="t('chats.filter')"
              :options="filterOptions"
              variant="tabs"
            />
          </UiScrollArea>
        </header>
        <UiScrollArea
          ref="listArea"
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
            :title="t(searchingList ? 'chats.searchListError' : 'chats.listError')"
          >
            <UiButton v-if="sessionAllowed" variant="ghost" @click="reloadList()">{{ t('chats.retry') }}</UiButton>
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
              :description="!searchingList && listFilter === 'all' ? t('chats.noConversationsHint') : undefined"
              :illustration="searchingList ? 'search' : 'chats'"
              size="compact"
              :title="t(searchingList ? 'chats.searchNoConversations' : listFilter === 'unread' ? 'chats.noUnread' : 'chats.noConversations')"
            >
              <UiButton v-if="searchingList" variant="ghost" @click="listQuery = ''">{{ t('chats.clearSearch') }}</UiButton>
              <UiButton v-else-if="listFilter === 'unread'" variant="ghost" @click="listFilter = 'all'">{{ t('chats.showAll') }}</UiButton>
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
        </UiScrollArea>
      </section>

      <section v-show="showConversation" :aria-label="t('chats.conversation')" class="chat-detail-panel">
        <div
          v-if="!conversationId || historyState === 'revoked'"
          ref="detailHeading"
          class="chat-detail-empty"
          tabindex="-1"
        >
          <UiEmptyState
            class="chat-illustrated-state"
            :class="{ 'chat-choose-state': !conversationId }"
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
            <div class="chat-heading-actions">
              <template v-if="panelAllowed">
                <UiButton
                  ref="searchButton"
                  :aria-controls="panel === 'search' ? 'chat-context-panel' : undefined"
                  :aria-expanded="panel === 'search'"
                  :aria-label="t('chats.searchInConversation')"
                  icon-only
                  variant="ghost"
                  @click="panel === 'search' ? closePanel() : openPanel('search')"
                ><UiIcon name="search" /></UiButton>
                <UiButton
                  ref="detailsButton"
                  :aria-controls="panel === 'details' ? 'chat-context-panel' : undefined"
                  :aria-expanded="panel === 'details'"
                  :aria-label="t('chats.details')"
                  icon-only
                  variant="ghost"
                  @click="panel === 'details' ? closePanel() : openPanel('details')"
                ><UiIcon name="users" /></UiButton>
              </template>
              <UiButton
                :aria-label="t('chats.close')"
                class="chat-close"
                icon-only
                variant="ghost"
                @click="closeConversation"
              ><UiIcon name="close" /></UiButton>
            </div>
          </header>
          <div v-if="needsReconnect" class="chat-reconnect" role="status">
            <span>{{ t('chats.reconnecting') }}</span>
            <UiButton variant="ghost" @click="reconnect()">{{ t('chats.retry') }}</UiButton>
          </div>
          <div v-else-if="historySyncError" class="chat-reconnect" role="status">
            <span>{{ t('chats.historySyncError') }}</span>
            <UiButton variant="ghost" @click="reloadHistory()">{{ t('chats.retry') }}</UiButton>
          </div>
          <div v-if="reactionSyncError || reactionWriteError || replyJumpIssue" class="chat-reconnect" role="status">
            <span>{{ t(replyJumpIssue ? 'chats.replyUnavailable' : reactionWriteError ? 'chats.reactionWriteError' : 'chats.reactionSyncError') }}</span>
            <UiButton v-if="reactionSyncError && !replyJumpIssue" variant="ghost" @click="reactions.retry()">{{ t('chats.retry') }}</UiButton>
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
            v-show="!context"
            :key="conversationId"
            ref="ordinaryHistory"
            :author-name="authorName"
            :authors="authors"
            :can-send="canSend"
            :conversation-id="conversationId!"
            :group="groupConversation"
            :load-older="loadMoreHistory"
            :media-listened="mediaListened"
            :messages="history"
            :next-cursor="nextHistoryCursor"
            :observe-visible="showConversation && !context"
            :older-error="historyMoreError"
            :older-pending="historyMorePending"
            :outgoing="outgoing"
            :reaction-pending="reactionPending"
            :reaction-summaries="reactionSummaries"
            :read-position="readPosition"
            :receipt-summaries="receiptSummaries"
            :viewer-id="viewerId"
            @cancel-upload="cancelAttachmentUpload"
            @jump="panels.openResult($event, 'reply')"
            @listened="markMediaListened"
            @people="reactions.openPeople"
            @react="reactions.toggle"
            @readers="receipts.openReaders"
            @remove-attachment="removeOutgoingAttachment"
            @reply="replyTo"
            @retry="retryMessage"
            @visible="markVisible"
          />
          <template v-if="context">
            <div class="chat-context-actions">
              <UiButton
                v-if="panel !== 'search' && contextSource === 'search'"
                size="sm"
                variant="ghost"
                @click="openPanel('search')"
              >
                <template #leading><UiIcon name="arrowLeft" /></template>{{ t('chats.backToSearch') }}
              </UiButton>
              <UiButton size="sm" variant="ghost" @click="returnToLatest()">{{ t('chats.latestMessages') }}</UiButton>
            </div>
            <ConversationHistory
              :key="contextRevision"
              :anchor="contextAnchor"
              :author-name="authorName"
              :authors="context.authors"
              :can-send="canSend"
              :conversation-id="conversationId!"
              :group="groupConversation"
              :load-newer="() => panels.pageContext('newer')"
              :load-older="() => panels.pageContext('older')"
              :media-listened="mediaListened"
              :messages="contextMessages"
              :newer-cursor="context.newer_cursor"
              :newer-error="newerState === 'error'"
              :newer-pending="newerState === 'loading'"
              :next-cursor="context.older_cursor"
              :observe-visible="showConversation"
              :older-error="olderState === 'error'"
              :older-pending="olderState === 'loading'"
              :outgoing="[]"
              :reaction-pending="reactionPending"
              :reaction-summaries="reactionSummaries"
              :read-position="readPosition"
              :receipt-summaries="receiptSummaries"
              :viewer-id="viewerId"
              @jump="panels.openResult($event, 'reply')"
              @listened="markMediaListened"
              @people="reactions.openPeople"
              @react="reactions.toggle"
              @readers="receipts.openReaders"
              @reply="replyTo"
              @visible="observeContext"
            />
          </template>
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
            <ConversationComposer
              v-else
              :key="conversationId"
              ref="composer"
              v-model="draft"
              :active="showConversation"
              :can-send="canSend"
              :quote="replyDraft"
              :quote-author="replyDraft ? authorName(replyDraft.sender_id) : ''"
              :valid-draft="validDraft"
              @cancel-reply="replyDraft = undefined"
              @jump="panels.openResult($event, 'reply')"
              @send="send"
              @send-recording="sendCapture"
            />
          </template>
        </template>
      </section>
      <section
        v-if="panel && panelAllowed"
        id="chat-context-panel"
        aria-labelledby="chat-context-title"
        class="chat-context-panel"
        @keydown.esc="closePanelOnEscape"
      >
        <header class="chat-panel-heading">
          <h2 id="chat-context-title" ref="panelHeading" tabindex="-1">{{ t(panel === 'search' ? 'chats.searchInConversation' : 'chats.details') }}</h2>
          <UiButton
            :aria-label="t('chats.backToConversation')"
            icon-only
            variant="ghost"
            @click="closePanel"
          >
            <UiIcon :name="wide ? 'close' : 'arrowLeft'" />
          </UiButton>
        </header>
        <UiScrollArea ref="panelArea" class="chat-panel-scroll" data-scroll-region="chat-context-panel">
          <ConversationSearchPanel
            v-if="panel === 'search'"
            :model="panels"
            :viewport="panelViewport"
            @select="selectResult"
          />
          <template v-else>
            <div
              v-if="detailsState === 'loading'"
              aria-busy="true"
              class="chat-panel-skeleton"
              role="status"
            >
              <span class="tk-sr-only">{{ t('chats.detailsLoading') }}</span>
              <UiSkeleton v-for="index in 3" :key="index" />
            </div>
            <UiEmptyState
              v-else-if="detailsState === 'error'"
              illustration="chats"
              size="compact"
              :title="t('chats.detailsError')"
            >
              <UiButton variant="ghost" @click="panels.loadDetails">{{ t('chats.retry') }}</UiButton>
            </UiEmptyState>
            <ConversationDetailsPanel v-else-if="details" :data="details" :viewer-id="viewerId" />
          </template>
        </UiScrollArea>
      </section>
    </div>
    <ConversationReactionPeople
      v-model="peopleOpen"
      :cursor="peopleCursor"
      :people="people"
      :state="peopleState"
      @load="reactions.loadPeople()"
    />
    <ConversationReaders
      v-model="readersOpen"
      :readers="readers"
      :state="readersState"
      @load="receipts.loadReaders()"
    />
  </WorkspacePage>
</template>
