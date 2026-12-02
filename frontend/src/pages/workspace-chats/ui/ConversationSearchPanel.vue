<script setup lang="ts">
import { computed } from 'vue';
import { UiDateRange } from '@fsd/shared/ui/date-range';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiButton,
  UiScrollPagination,
  UiSearchField,
  UiSelect,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { chatMediaLabel } from '../model/chat-playback';
import {
  messageHighlights,
  pluralCountForm,
} from '../model/search-presentation';
import type { useConversationPanels } from '../model/use-conversation-panels';

const props = defineProps<{
  model: ReturnType<typeof useConversationPanels>;
  viewport?: HTMLElement;
}>();
const emit = defineEmits<{ select: [messageId: string] }>();
const { locale, t } = useI18n();
const {
  query, author, attachmentKind, start, end, results, resultsQuery, resultsAttachmentKind, searchState, searchMoreState,
  authorRows, authorsState, authorsCursor, selectedResult, contextState, search, loadAuthors,
} = props.model;
const date = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }));
const authorOptions = computed(() => [
  { value: '', label: t('chats.searchAllAuthors') },
  ...authorRows.value.map(row => ({ value: row.user_id, label: row.identity?.display_name || t('chats.traveler') })),
]);
const kinds = ['photo', 'pdf', 'video', 'location'] as const;
const kindOptions = computed(() => [
  { value: '', label: t('chats.searchAttachmentAny') },
  ...kinds.map(value => ({ value, label: t('chats.searchAttachmentKinds.' + value) })),
]);
const rows = computed(() => results.value?.items.map((item) => {
  const query = resultsQuery.value;
  const kind = resultsAttachmentKind.value;
  const filenames = (item.attachments ?? []).filter(file => !kind || file.kind === kind)
    .map(file => messageHighlights(file.name, query));
  const filename = filenames.find(spans => !query || spans.some(span => span.highlighted));
  const fallback = item.location ? t('chats.searchAttachmentKinds.location') : item.media ? t(chatMediaLabel(item.media.kind)) : '';
  return {
    item,
    time: date.value.format(new Date(item.created_at)),
    author: results.value?.authors[item.sender_id]?.display_name || t('chats.traveler'),
    spans: item.text ? messageHighlights(item.text, query) : filename ?? filenames[0] ?? messageHighlights(fallback, query),
    filename: item.text ? filename : undefined,
  };
}) ?? []);
</script>

<template>
  <form class="chat-search-controls" @submit.prevent="search()">
    <UiSearchField
      v-model="query"
      :label="t('chats.searchText')"
      :maxlength="2000"
      :submit-label="t('chats.searchSubmit')"
    />
    <div class="chat-search-filters">
      <UiSelect
        v-model="author"
        :label="t('chats.searchAuthor')"
        :options="authorOptions"
        :pending="authorsState === 'loading' && !authorRows.length"
        :placeholder="t('chats.searchAllAuthors')"
        searchable
      />
      <UiDateRange v-model:end="end" v-model:start="start" :label="t('chats.searchPeriod')" />
      <UiSelect
        v-model="attachmentKind"
        :label="t('chats.searchAttachmentKind')"
        :options="kindOptions"
        :placeholder="t('chats.searchAttachmentAny')"
      />
    </div>
    <div v-if="authorsState === 'error'" class="chat-panel-note" role="status">
      <span>{{ t('chats.searchAuthorsError') }}</span>
      <UiButton size="sm" variant="ghost" @click="loadAuthors">{{ t('chats.retry') }}</UiButton>
    </div>
    <UiButton
      v-else-if="authorsCursor"
      class="chat-search-more-authors"
      :loading="authorsState === 'loading'"
      size="sm"
      variant="ghost"
      @click="loadAuthors"
    >{{ t('chats.searchMoreAuthors') }}</UiButton>
  </form>
  <div v-if="searchState === 'idle'" class="chat-panel-note" role="status">{{ t('chats.searchHint') }}</div>
  <div
    v-else-if="searchState === 'loading'"
    aria-busy="true"
    class="chat-panel-skeleton"
    role="status"
  >
    <span class="tk-sr-only">{{ t('chats.searchLoading') }}</span>
    <UiSkeleton v-for="index in 3" :key="index" />
  </div>
  <UiEmptyState
    v-else-if="searchState === 'error'"
    illustration="search"
    size="compact"
    :title="t('chats.searchError')"
  >
    <UiButton variant="ghost" @click="search()">{{ t('chats.retry') }}</UiButton>
  </UiEmptyState>
  <template v-else-if="results">
    <p class="chat-results-count" role="status">{{ t('chats.searchCount.' + pluralCountForm(results.total_count, locale), { count: results.total_count }) }}</p>
    <UiEmptyState
      v-if="!rows.length"
      illustration="search"
      size="compact"
      :title="t('chats.searchNoMessages')"
    />
    <ul v-else class="chat-results">
      <li v-for="row in rows" :key="row.item.id">
        <button
          :aria-current="selectedResult === row.item.id && contextState === 'ready' || undefined"
          class="chat-result-row"
          :data-search-message="row.item.id"
          type="button"
          @click="emit('select', row.item.id)"
        >
          <span class="chat-result-meta"><strong>{{ row.author }}</strong><time :datetime="row.item.created_at">{{ row.time }}</time></span>
          <span class="chat-result-text"><template v-for="(span, index) in row.spans" :key="index"><mark v-if="span.highlighted">{{ span.text }}</mark><template v-else>{{ span.text }}</template></template></span>
          <span v-if="row.filename" class="chat-result-text"><template v-for="(span, index) in row.filename" :key="index"><mark v-if="span.highlighted">{{ span.text }}</mark><template v-else>{{ span.text }}</template></template></span>
        </button>
        <p v-if="selectedResult === row.item.id && contextState === 'loading'" class="chat-result-status" role="status">{{ t('chats.contextLoading') }}</p>
        <div v-else-if="selectedResult === row.item.id && contextState === 'error'" class="chat-panel-note" role="status">
          <span>{{ t('chats.contextError') }}</span>
          <UiButton size="sm" variant="ghost" @click="emit('select', row.item.id)">{{ t('chats.retry') }}</UiButton>
        </div>
      </li>
    </ul>
    <div v-if="searchMoreState === 'error'" class="chat-panel-note" role="status">
      <span>{{ t('chats.searchMoreError') }}</span>
      <UiButton variant="ghost" @click="search(true)">{{ t('chats.retry') }}</UiButton>
    </div>
    <UiScrollPagination
      v-else-if="results.next_cursor"
      :cursor="results.next_cursor"
      :loading="searchMoreState === 'loading'"
      :root="viewport"
      @more="search(true)"
    />
  </template>
</template>
