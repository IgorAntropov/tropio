<script setup lang="ts">
import {
  browserSession,
  IdentityResponseError,
  sessionEvents,
} from '@fsd/shared/api';
import type {
  AdminFeedReportStatus,
  AdminModerationReportDetail,
  AdminModerationReportSummary,
} from '@fsd/shared/api/moderation';
import {
  entryModerationApi,
  moderationApi,
  poiModerationApi,
  reviewModerationApi,
} from '@fsd/shared/api/moderation';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiSearchField,
  UiSegmented,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import AdminModerationReportDialog from './AdminModerationReportDialog.vue';

const { t, locale } = useI18n();
const search = ref('');
const list = ref('pending');
const kind = ref('entry');
const queueDefinition = computed(() => {
  switch (kind.value) {
    case 'poi':
      return {
        api: poiModerationApi,
        search: 'poiSearch',
        searchHelp: 'poiSearchHelp',
        column: 'poiColumn',
      };
    case 'review':
      return {
        api: reviewModerationApi,
        search: 'reviewSearch',
        searchHelp: 'reviewSearchHelp',
        column: 'reviewColumn',
      };
    case 'entry':
      return {
        api: entryModerationApi,
        search: 'search',
        searchHelp: 'searchHelp',
        column: 'entryColumn',
      };
    default:
      return {
        api: moderationApi,
        search: 'search',
        searchHelp: 'searchHelp',
        column: 'entry',
      };
  }
});
const query = computed(() => search.value.trim());
const status = computed<AdminFeedReportStatus>(() => list.value === 'resolved' ? 'resolved' : 'pending');
const counts = shallowRef<Record<AdminFeedReportStatus, number>>();
function tabLabel(label: string, value: AdminFeedReportStatus) {
  return counts.value ? `${t(label)} ${counts.value[value]}` : t(label);
}
const kinds = computed(() => [
  { value: 'entry', label: t('admin.moderation.entries') },
  { value: 'comment', label: t('admin.moderation.comments') },
  { value: 'poi', label: t('admin.moderation.poiComments') },
  { value: 'review', label: t('admin.moderation.reviews') },
]);
const options = computed(() => [
  { value: 'pending', label: tabLabel('admin.moderation.new', 'pending') },
  { value: 'resolved', label: tabLabel('admin.moderation.resolved', 'resolved') },
]);
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium' }));
const timeFormat = computed(() => new Intl.DateTimeFormat(locale.value, { timeStyle: 'short' }));
const enabled = ref(false);
const items = shallowRef<AdminModerationReportSummary[]>([]);
const cursor = ref<string | null>(null);
const loading = ref(true);
const failed = ref(false);
const moreFailed = ref(false);
const selected = shallowRef<AdminModerationReportSummary>();
const dialogOpen = ref(false);
const notice = ref('');
const queue = useTemplateRef<HTMLElement>('queue');
const searchField = useTemplateRef<InstanceType<typeof UiSearchField>>('searchField');
let read: AbortController | undefined;
let debounce: ReturnType<typeof setTimeout> | undefined;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
let opener: HTMLElement | undefined;

const emptyTitle = computed(() => t(query.value
  ? 'admin.moderation.searchEmpty'
  : status.value === 'pending' ? 'admin.moderation.emptyNew' : 'admin.moderation.emptyResolved'));

function reportTitle(report: AdminModerationReportSummary) {
  if ('review_state' in report) {
    return report.trip_title ?? t('admin.moderation.tripUnavailable');
  }
  return report.entry_title ?? t(report.entry_kind === 'poi' ? 'admin.moderation.poiUnavailable' : 'admin.moderation.entryUnavailable');
}

function authorLabel(report: AdminModerationReportSummary) {
  const name = report.author_name ?? t('admin.moderation.authorUnavailable');
  if ('review_state' in report) {
    return t(report.reply_id ? 'admin.moderation.replyAuthor' : 'admin.moderation.reviewAuthor', { name });
  }
  return 'entry_state' in report
    ? t('admin.moderation.entryAuthor', { kind: t(`admin.moderation.entryKind.${report.entry_kind}`), name })
    : t('admin.moderation.author', { name });
}

function resultLabel(report: AdminModerationReportSummary) {
  if (!report.decision) {
    return t('admin.moderation.pending');
  }
  if ('entry_state' in report && report.decision.action === 'hide') {
    return t('admin.moderation.entryActions.hide.result');
  }
  if ('review_state' in report && report.decision.action === 'hide') {
    return t(report.reply_id ? 'admin.moderation.replyActions.hide.result' : 'admin.moderation.reviewActions.hide.result');
  }
  return t(`admin.moderation.actions.${report.decision.action}.result`);
}

function stopRead() {
  clearTimeout(debounce);
  read?.abort();
  read = undefined;
}

function hide() {
  enabled.value = false;
  stopRead();
  items.value = [];
  counts.value = undefined;
  cursor.value = null;
  selected.value = undefined;
  dialogOpen.value = false;
  notice.value = '';
}

function accessLost() {
  hide();
  showError({ statusCode: 404, statusMessage: 'Not found' });
}

async function load(next?: string) {
  stopRead();
  if (!enabled.value) {
    return;
  }
  const request = new AbortController();
  const revision = browserSession?.revision();
  read = request;
  loading.value = true;
  failed.value = false;
  moreFailed.value = false;
  try {
    const response = await queueDefinition.value.api.list({ status: status.value, q: query.value, cursor: next }, request.signal);
    if (!request.signal.aborted && browserSession?.revision() === revision) {
      const reports = new Map((next ? items.value : []).map(report => [report.id, report]));
      for (const report of response.items) {
        reports.set(report.id, report);
      }
      items.value = [...reports.values()];
      counts.value = response.counts;
      cursor.value = response.next_cursor;
    }
  }
  catch (error) {
    if (request.signal.aborted) {
      return;
    }
    if (error instanceof IdentityResponseError && [401, 404].includes(error.status)) {
      accessLost();
      return;
    }
    if (browserSession?.revision() !== revision) {
      return;
    }
    if (next) {
      moreFailed.value = true;
    }
    else {
      failed.value = true;
    }
  }
  finally {
    if (read === request) {
      loading.value = false;
      read = undefined;
    }
  }
}

watch([enabled, kind, status, query], ([ready, currentKind, _status, q], [, previousKind, , previousQuery]) => {
  stopRead();
  if (currentKind !== previousKind) {
    counts.value = undefined;
    notice.value = '';
  }
  items.value = [];
  cursor.value = null;
  failed.value = false;
  moreFailed.value = false;
  loading.value = true;
  if (ready) {
    debounce = setTimeout(() => void load(), q !== previousQuery ? 250 : 0);
  }
});

function openReport(report: AdminModerationReportSummary, event: MouseEvent) {
  opener = event.currentTarget as HTMLElement;
  selected.value = report;
  dialogOpen.value = true;
}

async function dialogClosed() {
  selected.value = undefined;
  await nextTick();
  if (opener?.isConnected) {
    opener.focus({ preventScroll: true });
  }
  else {
    const button = queue.value?.querySelector<HTMLElement>('.open-report');
    if (button) {
      button.focus({ preventScroll: true });
    }
    else {
      searchField.value?.focus({ preventScroll: true });
    }
  }
  opener = undefined;
}

function decisionSaved(report: AdminModerationReportDetail) {
  if (!report.decision) {
    return;
  }
  items.value = items.value.flatMap(item => item.id !== report.id ? [item] : status.value === 'resolved' ? [report] : []);
  notice.value = t('admin.moderation.decisionSaved', { result: resultLabel(report) });
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.value = '';
  }, 6500);
  void load();
}

function restore(event: PageTransitionEvent) {
  if (event.persisted) {
    enabled.value = true;
  }
}

onMounted(() => {
  enabled.value = true;
  sessionEvents.addEventListener('changed', accessLost);
  sessionEvents.addEventListener('expired', accessLost);
  window.addEventListener('pagehide', hide);
  window.addEventListener('pageshow', restore);
});
onUnmounted(() => {
  stopRead();
  clearTimeout(noticeTimer);
  sessionEvents.removeEventListener('changed', accessLost);
  sessionEvents.removeEventListener('expired', accessLost);
  window.removeEventListener('pagehide', hide);
  window.removeEventListener('pageshow', restore);
});
</script>

<template>
  <div ref="queue" class="moderation-queue">
    <div class="queue-tools">
      <div class="queue-filters">
        <UiSegmented v-model="kind" :label="t('admin.moderation.kinds')" :options="kinds" />
        <UiSegmented v-model="list" :label="t('admin.moderation.tabs')" :options="options" />
      </div>
      <UiSearchField
        ref="searchField"
        v-model="search"
        :label="t(`admin.moderation.${queueDefinition.search}`)"
        :maxlength="120"
        name="report-search"
      />
    </div>
    <div :aria-busy="loading || undefined">
      <div v-if="loading && !items.length" class="panel report-panel" role="status">
        <span class="tk-sr-only">{{ t('admin.moderation.loading') }}</span>
        <div v-for="row in 3" :key="row" class="report-row report-skeleton">
          <UiSkeleton v-for="column in 4" :key="column" />
        </div>
      </div>
      <UiEmptyState
        v-else-if="failed"
        class="panel"
        heading="h2"
        illustration="records"
        size="compact"
        :title="t('admin.moderation.loadError')"
      >
        <UiButton @click="load()">{{ t('admin.moderation.retry') }}</UiButton>
      </UiEmptyState>
      <UiEmptyState
        v-else-if="!items.length"
        class="panel"
        :description="query ? t(`admin.moderation.${queueDefinition.searchHelp}`) : undefined"
        heading="h2"
        :illustration="query ? 'search' : 'records'"
        size="compact"
        :title="emptyTitle"
      />
      <div v-else class="panel report-panel">
        <div aria-hidden="true" class="report-columns">
          <span>{{ t(`admin.moderation.${queueDefinition.column}`) }}</span><span>{{ t('admin.moderation.received') }}</span><span>{{ t('admin.moderation.status') }}</span>
        </div>
        <ul :aria-label="t('admin.moderation.title')" class="queue-rows">
          <li v-for="report in items" :key="report.id" class="report-row">
            <div class="item-lead">
              <span class="item-icon"><UiIcon name="chat" /></span>
              <div>
                <strong class="record-main">{{ reportTitle(report) }}</strong>
                <span class="meta">{{ authorLabel(report) }}</span>
              </div>
            </div>
            <time class="report-time tk-muted" :datetime="report.reported_at">
              <span>{{ dateFormat.format(new Date(report.reported_at)) }}</span><span>{{ timeFormat.format(new Date(report.reported_at)) }}</span>
            </time>
            <UiStatus class="report-status" :tone="report.decision ? (report.decision.action === 'hide' ? 'success' : 'muted') : 'warning'">
              {{ resultLabel(report) }}
            </UiStatus>
            <UiButton
              :aria-label="t('review_state' in report && report.reply_id ? 'admin.moderation.openReplyLabel' : 'admin.moderation.openLabel', { entry: reportTitle(report) })"
              class="open-report"
              @click="openReport(report, $event)"
            >
              {{ t('admin.moderation.open') }}
            </UiButton>
          </li>
        </ul>
      </div>
    </div>
    <div v-if="cursor && !failed" class="queue-footer">
      <p v-if="moreFailed" class="tk-field-error" role="alert">{{ t('admin.moderation.moreError') }}</p>
      <UiButton :loading="loading" @click="load(cursor ?? undefined)">
        {{ t(moreFailed ? 'admin.moderation.retry' : 'admin.moderation.more') }}
      </UiButton>
    </div>
    <div aria-live="polite" class="toast" role="status">{{ notice }}</div>
    <AdminModerationReportDialog
      v-if="selected"
      :key="selected.id"
      v-model="dialogOpen"
      :report="selected"
      @access-lost="accessLost"
      @closed="dialogClosed"
      @decided="decisionSaved"
    />
  </div>
</template>

<style scoped>
.queue-tools { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--tk-space-4); margin-bottom: var(--tk-space-3); }
.queue-tools > :last-child { flex: 0 1 18.5rem; }
.queue-filters { display: flex; flex-wrap: wrap; gap: var(--tk-space-2) var(--tk-space-3); min-inline-size: 0; }
.queue-rows { margin: 0; padding: 0; list-style: none; }
.report-panel { overflow: clip; }
.report-columns, .report-row { display: grid; grid-template-columns: minmax(0, 2fr) minmax(6rem, .65fr) minmax(6rem, .7fr) minmax(6.5rem, auto); align-items: center; gap: var(--tk-space-4); padding-inline: var(--tk-space-4); }
.report-columns { background: var(--tk-raised); padding-block: var(--tk-space-3); font-weight: 600; }
.report-row { padding-block: var(--tk-space-3); border-block-start: 1px solid var(--tk-line); }
.report-row:focus-within, .report-row:hover { background: var(--tk-canvas); }
.report-row > * { min-inline-size: 0; }
.report-row .record-main { overflow-wrap: anywhere; }
.report-time { display: grid; gap: var(--tk-space-1); font-size: var(--tk-text-sm); }
.report-skeleton { min-block-size: calc(var(--tk-target) + 2 * var(--tk-space-3)); }
.report-skeleton > :first-child { inline-size: 72%; }
.queue-footer { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-3); padding-block: var(--tk-space-3); }
.queue-footer > * { margin: 0; }
@media (max-width: 639px) {
  .queue-tools > :last-child { flex-basis: 100%; }
  .queue-filters :deep(.tk-segmented) { max-inline-size: 100%; }
  .queue-filters :deep(.tk-segment > span) { padding-inline: var(--tk-space-2); overflow-wrap: anywhere; }
  .report-columns { display: none; }
  .report-row { grid-template-columns: minmax(0, 1fr) auto; gap: var(--tk-space-2); padding-inline: var(--tk-space-3); }
  .report-row:first-child { border-block-start: 0; }
  .report-row .item-lead, .report-skeleton > :first-child { grid-column: 1 / -1; }
  .report-time { display: flex; flex-wrap: wrap; gap: var(--tk-space-1) var(--tk-space-2); }
  .report-status { grid-column: 1; grid-row: 3; }
  .open-report { grid-row: span 2; grid-column: 2; align-self: end; }
}
</style>
