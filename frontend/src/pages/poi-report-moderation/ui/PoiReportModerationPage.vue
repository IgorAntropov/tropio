<script setup lang="ts">
import { editorApi } from '@fsd/shared/api/editor';
import { isResourceId } from '@fsd/shared/api/resource-id';
import { poiReportReasonLabel } from '@fsd/shared/i18n/poi-report-labels';
import '@fsd/shared/styles/workspace-page.css';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiButton,
  UiScrollPagination,
  UiSelect,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import '@fsd/shared/ui/kit/kit.css';
import {
  type CaseState,
  caseStates,
} from '../model/poi-report-moderation';
import { usePoiReportModeration } from '../model/use-poi-report-moderation';
import PoiReportModerationCase from './PoiReportModerationCase.vue';

const {
  accessDenied, clearAccess, closeCase, decide, detail, detailError, detailLoading, items, loadMoreReports, loadQueue, notice, openCase,
  pendingCommand, priority, queueCursor, queueError, queueLoading, readCase, refreshEvidence, reportsError, reportsLoading,
  revalidateAccess, retryDecision, selectedCase, setFilters, state, submitting, suspend,
} = usePoiReportModeration();
const { locale } = useI18n();
const route = useRoute();
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }));
const states = [{ value: 'all', label: 'Все статусы' }, ...Object.entries(caseStates).map(([value, option]) => ({ value, label: option.label }))];
const priorities = [
  { value: 'all', label: 'Любой приоритет' },
  { value: 'priority', label: 'Приоритетные' },
  { value: 'ordinary', label: 'Обычные' },
];
const selectedPriority = computed(() => [priority.value === undefined ? 'all' : priority.value ? 'priority' : 'ordinary']);
const categories = shallowRef(new Map<string, string>());
const detailTitle = useTemplateRef<HTMLElement>('detailTitle');
const queuePanel = useTemplateRef<HTMLElement>('queuePanel');
const protectedContent = useTemplateRef<HTMLElement>('protectedContent');
let caseOpener: HTMLElement | null = null;
let categoryRequest: AbortController | undefined;
let suspendedCase: string | undefined;
let suspended = false;

onMounted(() => {
  window.addEventListener('focus', revalidateAccess);
  window.addEventListener('pagehide', pageHide);
  window.addEventListener('pageshow', pageShow);
  void enterQueue();
});
async function enterQueue(id = route.query.case) {
  if (await loadQueue() && !suspended && isResourceId(id)) {
    void showCase(id);
  }
}
watch(() => route.query.case, (id) => {
  if (!suspended && isResourceId(id)) {
    void showCase(id);
  }
});
onBeforeUnmount(() => {
  window.removeEventListener('focus', revalidateAccess);
  window.removeEventListener('pagehide', pageHide);
  window.removeEventListener('pageshow', pageShow);
  categoryRequest?.abort();
});

function pageHide() {
  suspendedCase = selectedCase.value;
  suspended = true;
  if (protectedContent.value) {
    protectedContent.value.hidden = true;
  }
  categoryRequest?.abort();
  suspend();
}

async function pageShow(event: PageTransitionEvent) {
  if (!event.persisted) {
    return;
  }
  await nextTick();
  if (protectedContent.value) {
    protectedContent.value.hidden = false;
  }
  suspended = false;
  void enterQueue(suspendedCase ?? null);
  suspendedCase = undefined;
}

function filterState(values: readonly string[]) {
  const value = values[0];
  const next = value && Object.hasOwn(caseStates, value) ? value as CaseState : undefined;
  void setFilters(next, priority.value);
}

function filterPriority(values: readonly string[]) {
  const value = values[0];
  void setFilters(state.value, value === 'priority' ? true : value === 'ordinary' ? false : undefined);
}

async function showCase(id: string, event?: MouseEvent) {
  caseOpener = event ? event.currentTarget as HTMLElement : null;
  void openCase(id);
  await nextTick();
  detailTitle.value?.focus();
  if (suspended || categories.value.size || categoryRequest) {
    return;
  }
  const request = new AbortController();
  categoryRequest = request;
  try {
    const { items } = await editorApi.listPoiCategories(request.signal);
    if (!request.signal.aborted) {
      categories.value = new Map(items.map(item => [item.category_id, item.label]));
    }
  }
  catch {
    return;
  }
  finally {
    categoryRequest = undefined;
  }
}

async function backToQueue() {
  closeCase();
  await nextTick();
  if (caseOpener?.isConnected) {
    caseOpener.focus();
  }
  else {
    queuePanel.value?.focus();
  }
}

function moreCases() {
  if (queueCursor.value) {
    void loadQueue(queueCursor.value);
  }
}
</script>

<template>
  <main class="workspace-page report-workspace">
    <div class="workspace-page-panel report-workspace__panel">
      <div ref="protectedContent" class="workspace-page-body report-workspace__body">
        <h1 class="workspace-page-title">Жалобы на места</h1>
        <UiEmptyState
          v-if="accessDenied && !queueError"
          illustration="records"
          size="compact"
          title="Модерация мест недоступна"
        >
          <UiButton :loading="queueLoading" @click="enterQueue()">Проверить доступ</UiButton>
        </UiEmptyState>
        <div v-else class="report-workspace__layout" :data-case-selected="!!selectedCase">
          <section
            ref="queuePanel"
            aria-labelledby="poi-report-queue-title"
            class="report-workspace__queue"
            tabindex="-1"
          >
            <h2 id="poi-report-queue-title" class="tk-section-title">Очередь жалоб</h2>
            <div class="report-workspace__filters">
              <UiSelect
                :disabled="submitting"
                label="Статус дела"
                :model-value="[state ?? 'all']"
                :options="states"
                @update:model-value="filterState"
              />
              <UiSelect
                :disabled="submitting"
                label="Приоритет"
                :model-value="selectedPriority"
                :options="priorities"
                @update:model-value="filterPriority"
              />
            </div>
            <div v-if="queueLoading && !items.length" aria-busy="true" class="report-workspace__loading">
              <span class="tk-sr-only" role="status">Загружаем очередь</span>
              <UiSkeleton v-for="index in 3" :key="index" />
            </div>
            <ul v-if="items.length" class="report-workspace__items">
              <li v-for="item in items" :key="item.case_id" :data-scroll-anchor="item.case_id">
                <UiButton
                  :aria-pressed="selectedCase === item.case_id"
                  class="report-workspace__case-button"
                  :disabled="submitting"
                  @click="showCase(item.case_id, $event)"
                >
                  <span class="report-workspace__case-summary">
                    <span>{{ poiReportReasonLabel[item.reason] }}</span>
                    <time :datetime="item.updated_at">{{ dateFormat.format(new Date(item.updated_at)) }}</time>
                    <UiStatus v-if="item.priority" tone="warning">Приоритетная</UiStatus>
                    <UiStatus
                      v-else-if="!state"
                      :tone="caseStates[item.state].tone"
                    >{{ caseStates[item.state].label }}</UiStatus>
                  </span>
                </UiButton>
              </li>
            </ul>
            <UiEmptyState
              v-else-if="!queueLoading && !queueError"
              heading="h3"
              illustration="records"
              size="compact"
              title="Нет дел с такими фильтрами"
            />
            <p v-if="queueError" class="report-workspace__error" role="status">{{ queueError }}</p>
            <UiButton v-if="queueError" :loading="queueLoading" @click="loadQueue(queueCursor ?? undefined)">Повторить</UiButton>
            <UiScrollPagination
              v-else-if="queueCursor"
              :cursor="queueCursor"
              :loading="queueLoading"
              :paused="submitting"
              @more="moreCases"
            />
          </section>

          <section v-if="selectedCase" aria-labelledby="poi-report-case-title" class="report-workspace__detail">
            <div class="report-workspace__detail-header">
              <h2
                id="poi-report-case-title"
                ref="detailTitle"
                class="tk-section-title"
                tabindex="-1"
              >Дело по жалобе</h2>
              <UiButton :disabled="submitting" variant="ghost" @click="backToQueue">К очереди</UiButton>
            </div>
            <UiStatus v-if="notice" role="status" :tone="notice.tone">{{ notice.text }}</UiStatus>
            <UiButton v-if="pendingCommand && !submitting" variant="primary" @click="retryDecision">Повторить отправку</UiButton>
            <UiStatus v-else-if="submitting && !detail" role="status" tone="pending">Отправляем решение</UiStatus>
            <div v-if="detailLoading" aria-busy="true" class="report-workspace__loading">
              <span class="tk-sr-only" role="status">Загружаем дело</span>
              <UiSkeleton v-for="index in 3" :key="index" />
            </div>
            <template v-else-if="detailError">
              <p class="report-workspace__error" role="status">{{ detailError }}</p>
              <UiButton @click="readCase(selectedCase)">Повторить</UiButton>
            </template>
            <PoiReportModerationCase
              v-else-if="detail"
              :key="`${detail.case_revision_id}:${detail.report_revision_id}`"
              :categories="categories"
              :item="detail"
              :reports-error="reportsError"
              :reports-loading="reportsLoading"
              :submitting="submitting"
              @access-denied="clearAccess"
              @decide="decide"
              @evidence-stale="refreshEvidence"
              @more-reports="loadMoreReports"
            />
          </section>
          <p v-else-if="items.length" class="report-workspace__prompt">Выбери дело для проверки.</p>
        </div>
      </div>
    </div>
  </main>
</template>

<style scoped>
.report-workspace__panel {
  background: var(--tk-canvas);
}

.report-workspace__body, .report-workspace__layout, .report-workspace__queue, .report-workspace__detail, .report-workspace__filters {
  display: grid;
  align-content: start;
  min-inline-size: 0;
  gap: var(--tk-space-4);
}

.report-workspace__body[hidden] {
  display: none;
}

.report-workspace__layout {
  grid-template-columns: minmax(0, 17rem) minmax(0, 1fr);
  align-items: start;
}

.report-workspace__queue, .report-workspace__detail {
  padding: var(--tk-space-4);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
}

.report-workspace__detail-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  column-gap: var(--tk-space-2);
}

.report-workspace__items, .report-workspace__loading {
  display: grid;
  gap: var(--tk-space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.report-workspace__loading .tk-skeleton {
  block-size: 3.5rem;
}

.report-workspace__case-button {
  inline-size: 100%;
  justify-content: start;
  text-align: start;
}

.report-workspace__case-button[aria-pressed="true"] {
  border-color: var(--tk-focus);
  background: var(--tk-selected);
}

.report-workspace__case-summary {
  display: grid;
  justify-items: start;
  gap: var(--tk-space-1);
  padding-block: var(--tk-space-2);
  overflow-wrap: anywhere;
}

.report-workspace__case-summary time, .report-workspace__prompt {
  color: var(--tk-muted);
  font-size: var(--tk-text-sm);
}

.report-workspace__prompt, .report-workspace__error {
  margin: 0;
}

.report-workspace__error {
  color: var(--tk-danger);
}

.report-workspace__detail > .tk-status, .report-workspace__detail > .tk-ui-button {
  justify-self: start;
}

@media (max-width: 899px) {
  .report-workspace__layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .report-workspace__filters {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .report-workspace__layout[data-case-selected="true"] .report-workspace__queue, .report-workspace__prompt {
    display: none;
  }
}

@media (max-width: 479px) {
  .report-workspace__queue, .report-workspace__detail {
    padding: var(--tk-space-3);
  }

  .report-workspace__filters {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
