<script setup lang="ts">
import { isResourceId } from '@fsd/shared/api';
import { editorApi } from '@fsd/shared/api/editor';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import '@fsd/shared/styles/workspace-page.css';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiButton,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import '@fsd/shared/ui/kit/kit.css';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page';
import { usePoiPublicationModeration } from '../model/use-poi-publication-moderation';
import PoiPublicationReview from './PoiPublicationReview.vue';

const {
  accessDenied, canRetry, close, cursor, decide, detail, detailError, feedback, items,
  loadingDetail, loadingQueue, loadQueue, open, queueError, retryDecision, selected, submitting, suspend,
} = usePoiPublicationModeration();
const { locale } = useI18n();
const route = useRoute();
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }));
const detailTitle = useTemplateRef<HTMLElement>('detailTitle');
const queueTitle = useTemplateRef<HTMLElement>('queueTitle');
const categoryLabels = shallowRef(new Map<string, string>());
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const linkedPlace = computed(() => isResourceId(route.query.poi) ? route.query.poi.toLowerCase() : undefined);
const linkedCase = computed(() => isResourceId(route.query.reportCase) ? route.query.reportCase.toLowerCase() : undefined);
let categoryRequest: AbortController | undefined;
let opener: HTMLElement | null = null;
const selectedName = computed(() => detail.value?.draft.name
  ?? items.value.find(item => item.poi_id === selected.value)?.draft.name ?? 'Заявка');
const category = computed(() => detail.value && categoryLabels.value.get(detail.value.draft.category_id));

async function loadCategories() {
  if (categoryLabels.value.size || categoryRequest) {
    return;
  }
  const request = new AbortController();
  categoryRequest = request;
  try {
    const { items: categories } = await editorApi.listPoiCategories(request.signal);
    if (!request.signal.aborted) {
      categoryLabels.value = new Map(categories.map(item => [item.category_id, item.label]));
    }
  }
  catch {
    return;
  }
  finally {
    categoryRequest = undefined;
  }
}

onMounted(() => {
  watch(() => member.value?.id, (id) => {
    suspend();
    if (id) {
      void loadQueue();
      openLinkedPlace();
    }
  }, { immediate: true, flush: 'sync' });
  watch(linkedPlace, openLinkedPlace);
  window.addEventListener('pagehide', suspend);
  window.addEventListener('pageshow', restore);
});
onBeforeUnmount(() => {
  categoryRequest?.abort();
  window.removeEventListener('pagehide', suspend);
  window.removeEventListener('pageshow', restore);
});

function restore(event: PageTransitionEvent) {
  if (event.persisted && member.value?.id) {
    void loadQueue();
    openLinkedPlace();
  }
}

function openLinkedPlace() {
  const place = linkedPlace.value;
  if (place && member.value?.id) {
    void show(place);
  }
}

watch(feedback, async (message) => {
  if (message?.tone === 'success') {
    await nextTick();
    queueTitle.value?.focus();
  }
});

async function show(id: string, event?: MouseEvent) {
  opener = (event?.currentTarget as HTMLElement | null) ?? null;
  void open(id);
  void loadCategories();
  await nextTick();
  detailTitle.value?.focus();
}

async function backToQueue() {
  close();
  await nextTick();
  if (opener?.isConnected) {
    opener.focus();
  }
  else {
    queueTitle.value?.focus();
  }
}
</script>

<template>
  <WorkspacePage>
    <div class="workspace-page-body poi-publication-moderation">
      <h1 class="workspace-page-title">Публикации POI</h1>
      <UiEmptyState
        v-if="accessDenied"
        illustration="records"
        size="compact"
        title="Модерация POI недоступна"
      >
        <UiButton @click="loadQueue()">Проверить доступ</UiButton>
      </UiEmptyState>
      <template v-else>
        <UiStatus v-if="feedback" role="status" :tone="feedback.tone">{{ feedback.text }}</UiStatus>
        <div class="poi-review-layout" :data-selected="!!selected">
          <section aria-labelledby="poi-review-queue-title" class="poi-review-pane poi-review-queue">
            <h2
              id="poi-review-queue-title"
              ref="queueTitle"
              class="tk-section-title"
              tabindex="-1"
            >На проверке</h2>
            <div v-if="loadingQueue && !items.length" aria-busy="true" class="poi-review-placeholder">
              <span class="tk-sr-only" role="status">Загружаем заявки</span>
              <UiSkeleton v-for="index in 3" :key="index" />
            </div>
            <ul v-if="items.length" class="poi-review-items">
              <li v-for="item in items" :key="item.poi_id">
                <UiButton
                  :aria-pressed="selected === item.poi_id"
                  class="poi-review-item"
                  :disabled="submitting"
                  @click="show(item.poi_id, $event)"
                >
                  <span class="poi-review-item-copy">
                    <span>{{ item.draft.name }}</span>
                    <time :datetime="item.updated_at">{{ dateFormat.format(new Date(item.updated_at)) }}</time>
                  </span>
                </UiButton>
              </li>
            </ul>
            <UiEmptyState
              v-else-if="!loadingQueue && !queueError"
              heading="h3"
              illustration="records"
              size="compact"
              title="Заявок на проверку пока нет"
            />
            <p v-if="queueError" class="tk-field-error" role="status">Не удалось загрузить заявки.</p>
            <UiButton
              v-if="cursor || queueError"
              :loading="loadingQueue"
              @click="loadQueue(cursor ?? undefined)"
            >{{ queueError ? 'Повторить' : 'Показать ещё' }}</UiButton>
          </section>
          <section v-if="selected" aria-labelledby="poi-review-title" class="poi-review-pane poi-review-detail">
            <div class="poi-review-header">
              <h2
                id="poi-review-title"
                ref="detailTitle"
                class="tk-section-title"
                tabindex="-1"
              >{{ selectedName }}</h2>
              <UiButton :disabled="submitting" variant="ghost" @click="backToQueue">К очереди</UiButton>
            </div>
            <UiButton v-if="canRetry" @click="retryDecision">Повторить отправку</UiButton>
            <UiStatus v-if="submitting" role="status" tone="pending">Отправляем решение</UiStatus>
            <div v-if="loadingDetail" aria-busy="true" class="poi-review-placeholder">
              <span class="tk-sr-only" role="status">Загружаем заявку</span>
              <UiSkeleton v-for="index in 3" :key="index" />
            </div>
            <template v-else-if="detailError">
              <p class="tk-field-error" role="status">Не удалось загрузить заявку.</p>
              <UiButton @click="open(selected)">Повторить</UiButton>
            </template>
            <PoiPublicationReview
              v-else-if="detail"
              :key="detail.workflow_revision_id ?? detail.poi_id"
              :category="category"
              :disabled="submitting || canRetry"
              :item="detail"
              :linked-case="selected === linkedPlace ? linkedCase : undefined"
              @decide="decide"
            />
          </section>
          <p v-else-if="items.length" class="poi-review-prompt">Выбери заявку для проверки.</p>
        </div>
      </template>
    </div>
  </WorkspacePage>
</template>

<style scoped>
.poi-publication-moderation, .poi-review-layout, .poi-review-pane {
  display: grid;
  gap: var(--tk-space-4);
  min-inline-size: 0;
}
.poi-publication-moderation { align-content: start; }
.poi-publication-moderation > .tk-status { justify-self: start; }
.poi-review-layout { grid-template-columns: minmax(0, 17rem) minmax(0, 1fr); align-items: start; }
.poi-review-pane {
  align-content: start;
  padding: var(--tk-space-4);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
}
.poi-review-header {
  display: flex;
  flex-wrap: wrap;
  align-items: start;
  justify-content: space-between;
  column-gap: var(--tk-space-2);
}
.poi-review-header h2 { min-inline-size: 0; overflow-wrap: anywhere; }
.poi-review-items, .poi-review-placeholder {
  display: grid;
  gap: var(--tk-space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.poi-review-placeholder .tk-skeleton { block-size: 3.5rem; }
.poi-review-item { inline-size: 100%; justify-content: start; text-align: start; }
.poi-review-item[aria-pressed="true"] { border-color: var(--tk-focus); background: var(--tk-selected); }
.poi-review-item-copy { display: grid; min-inline-size: 0; gap: var(--tk-space-1); overflow-wrap: anywhere; }
.poi-review-item-copy time, .poi-review-prompt { color: var(--tk-muted); font-size: var(--tk-text-sm); }
.poi-review-prompt { margin: var(--tk-space-4); }

@media (max-width: 899px) {
  .poi-review-layout { grid-template-columns: minmax(0, 1fr); }
  .poi-review-layout[data-selected="true"] .poi-review-queue, .poi-review-prompt { display: none; }
}

@media (max-width: 479px) {
  .poi-review-pane { padding: var(--tk-space-3); }
}
</style>
