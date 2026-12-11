<script setup lang="ts">
import { editorApi } from '@fsd/shared/api/editor';
import type { PoiDuplicateCaseState } from '@fsd/shared/api/poi-duplicates';
import '@fsd/shared/styles/workspace-page.css';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiButton,
  UiSelect,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import '@fsd/shared/ui/kit/kit.css';
import {
  caseStates,
  usePoiDuplicateModeration,
} from '../model/use-poi-duplicate-moderation';
import PoiDuplicateCase from './PoiDuplicateCase.vue';

const {
  accessDenied, canRetryDecision, changeState, closeCase, detail, detailError, detailLoading, feedback, items,
  loadMoreReports, loadQueue, openCase, queueCursor, queueError, queueLoading, reportsError, reportsLoading,
  retryDecision, selectedCase, state, submitDecision, submitting,
} = usePoiDuplicateModeration();
const { locale } = useI18n();
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }));
const filters = Object.entries(caseStates).map(([value, option]) => ({ value, label: option.filter }));
const filterValue = computed(() => [state.value]);
const categories = shallowRef(new Map<string, string>());
const detailTitle = useTemplateRef<HTMLElement>('detailTitle');
const queuePanel = useTemplateRef<HTMLElement>('queuePanel');
let caseOpener: HTMLElement | null = null;
let categoryRequest: AbortController | undefined;

onMounted(() => {
  void loadQueue();
});
onBeforeUnmount(() => categoryRequest?.abort());

function filter(values: readonly string[]) {
  const value = values[0];
  if (value && Object.hasOwn(caseStates, value)) {
    void changeState(value as PoiDuplicateCaseState);
  }
}

async function showCase(id: string, event: MouseEvent) {
  caseOpener = event.currentTarget as HTMLElement;
  void openCase(id);
  await nextTick();
  detailTitle.value?.focus();
  if (categories.value.size || categoryRequest) {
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
  <main class="workspace-page poi-moderation">
    <div class="workspace-page-panel poi-moderation__panel">
      <div class="workspace-page-body poi-moderation__body">
        <h1 class="workspace-page-title">Модерация POI</h1>
        <UiEmptyState
          v-if="accessDenied"
          illustration="records"
          size="compact"
          title="Модерация POI недоступна"
        >
          <UiButton @click="loadQueue()">Проверить доступ</UiButton>
        </UiEmptyState>
        <div v-else class="poi-moderation__layout" :data-case-selected="!!selectedCase">
          <section
            ref="queuePanel"
            aria-labelledby="poi-moderation-queue-title"
            class="poi-moderation__queue"
            tabindex="-1"
          >
            <h2 id="poi-moderation-queue-title" class="tk-section-title">Жалобы на дубли</h2>
            <UiSelect
              :disabled="submitting"
              label="Статус дела"
              :model-value="filterValue"
              :options="filters"
              @update:model-value="filter"
            />
            <div v-if="queueLoading && !items.length" aria-busy="true" class="poi-moderation__loading">
              <span class="tk-sr-only" role="status">Загружаем очередь</span>
              <UiSkeleton v-for="index in 3" :key="index" />
            </div>
            <ul v-if="items.length" class="poi-moderation__items">
              <li v-for="item in items" :key="item.case_id">
                <UiButton
                  :aria-pressed="selectedCase === item.case_id"
                  class="poi-moderation__case-button"
                  :disabled="submitting"
                  @click="showCase(item.case_id, $event)"
                >
                  <span class="poi-moderation__case-summary">
                    <span>Дело {{ item.case_id.slice(0, 8) }}</span>
                    <time :datetime="item.updated_at">{{ dateFormat.format(new Date(item.updated_at)) }}</time>
                  </span>
                </UiButton>
              </li>
            </ul>
            <UiEmptyState
              v-else-if="!queueLoading && !queueError"
              heading="h3"
              illustration="records"
              size="compact"
              title="Нет дел с таким статусом"
            />
            <p v-if="queueError" class="poi-moderation__error" role="status">{{ queueError }}</p>
            <UiButton
              v-if="queueCursor"
              :disabled="submitting"
              :loading="queueLoading"
              @click="moreCases"
            >
              {{ queueError ? 'Повторить' : 'Загрузить ещё дела' }}
            </UiButton>
            <UiButton v-else-if="queueError" :loading="queueLoading" @click="loadQueue()">Повторить</UiButton>
          </section>

          <section v-if="selectedCase" aria-labelledby="poi-case-title" class="poi-moderation__detail">
            <div class="poi-moderation__detail-header">
              <h2
                id="poi-case-title"
                ref="detailTitle"
                class="tk-section-title"
                tabindex="-1"
              >Дело {{ selectedCase.slice(0, 8) }}</h2>
              <UiButton :disabled="submitting" variant="ghost" @click="backToQueue">К очереди</UiButton>
            </div>

            <UiStatus v-if="feedback" role="status" :tone="feedback.tone">{{ feedback.text }}</UiStatus>
            <UiButton v-if="canRetryDecision" variant="primary" @click="retryDecision">Повторить отправку</UiButton>
            <UiStatus v-else-if="submitting && !detail" role="status" tone="pending">Отправляем решение</UiStatus>

            <div v-if="detailLoading" aria-busy="true" class="poi-moderation__loading poi-moderation__loading--detail">
              <span class="tk-sr-only" role="status">Загружаем дело</span>
              <UiSkeleton v-for="index in 3" :key="index" />
            </div>
            <template v-else-if="detailError">
              <p class="poi-moderation__error" role="status">{{ detailError }}</p>
              <UiButton @click="openCase(selectedCase)">Повторить</UiButton>
            </template>
            <PoiDuplicateCase
              v-else-if="detail"
              :key="`${detail.case_revision_id}:${detail.state}:${detail.pois.map(poi => poi.poi_revision_id).join(',')}`"
              :categories="categories"
              :item="detail"
              :reports-error="reportsError"
              :reports-loading="reportsLoading"
              :submitting="submitting"
              @decide="submitDecision"
              @more-reports="loadMoreReports"
            />
          </section>

          <div v-else class="poi-moderation__prompt">
            <p v-if="items.length">Выбери дело для проверки.</p>
          </div>
        </div>
      </div>
    </div>
  </main>
</template>

<style scoped>
.poi-moderation__panel {
  background: var(--tk-canvas);
}

.poi-moderation__body, .poi-moderation__layout, .poi-moderation__queue, .poi-moderation__detail {
  display: grid;
  align-content: start;
  min-inline-size: 0;
  gap: var(--tk-space-4);
}

.poi-moderation__layout {
  grid-template-columns: minmax(0, 15rem) minmax(0, 1fr);
  align-items: start;
}

.poi-moderation__queue, .poi-moderation__detail {
  padding: var(--tk-space-4);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
}

.poi-moderation__detail-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  column-gap: var(--tk-space-2);
}

.poi-moderation__items, .poi-moderation__loading {
  display: grid;
  gap: var(--tk-space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.poi-moderation__loading .tk-skeleton {
  block-size: 3.5rem;
}

.poi-moderation__loading--detail .tk-skeleton:nth-of-type(3) {
  block-size: clamp(10rem, 26dvh, 20rem);
}

.poi-moderation__case-button {
  inline-size: 100%;
}

.poi-moderation__case-button[aria-pressed="true"] {
  border-color: var(--tk-focus);
  background: var(--tk-selected);
}

.poi-moderation__case-summary {
  display: grid;
  justify-items: start;
  gap: var(--tk-space-1);
  padding-block: var(--tk-space-1);
}

.poi-moderation__case-summary time, .poi-moderation__prompt {
  color: var(--tk-muted);
  font-size: var(--tk-text-sm);
}

.poi-moderation__prompt {
  padding-inline: var(--tk-space-4);
}

.poi-moderation__prompt p, .poi-moderation__error {
  margin: 0;
}

.poi-moderation__error {
  color: var(--tk-danger);
}

.poi-moderation__detail > .tk-status, .poi-moderation__detail > .tk-ui-button {
  justify-self: start;
}

@media (max-width: 899px) {
  .poi-moderation__layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .poi-moderation__layout[data-case-selected="true"] .poi-moderation__queue, .poi-moderation__prompt {
    display: none;
  }
}

@media (max-width: 479px) {
  .poi-moderation__queue, .poi-moderation__detail {
    padding: var(--tk-space-3);
  }
}
</style>
