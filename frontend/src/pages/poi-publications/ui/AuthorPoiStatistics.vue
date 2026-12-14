<script setup lang="ts">
import {
  computed,
  ref,
  shallowRef,
  watch,
} from 'vue';
import { readFailureStatus } from '@fsd/shared/api';
import { poiStatisticsApi } from '@fsd/shared/api/poi-statistics';
import type { OwnPoiStatistics } from '@fsd/shared/api/poi-statistics';
import {
  UiButton,
  UiDialog,
  UiSkeleton,
} from '@fsd/shared/ui/kit';

const props = defineProps<{
  poiId: string;
  placeName: string;
  viewerId: string;
  publicationRevision: string | null;
}>();

const metrics = [
  { key: 'views', label: 'Просмотры после входа' },
  { key: 'likes', label: 'Лайки' },
  { key: 'comments', label: 'Видимые комментарии' },
  { key: 'saves', label: 'Сохранения' },
  { key: 'trip_use_count_floor', label: 'Добавили в поездки' },
] as const;
const numberFormat = new Intl.NumberFormat('ru-RU');
const open = ref(false);
const attempt = ref(0);
const loading = ref(false);
const issue = ref<number>();
const result = shallowRef<OwnPoiStatistics>();
let trigger: HTMLElement | null = null;

const rows = computed(() => {
  const statistics = result.value;
  if (!statistics || statistics.views === null) {
    return [];
  }
  const availableMetrics = statistics.likes === null ? metrics.slice(0, 1) : metrics;
  return availableMetrics.map(({ key, label }) => {
    const count = statistics[key];
    const value = count === null ? '—' : numberFormat.format(count) + (key === 'trip_use_count_floor' ? '+' : '');
    return { key, label, value };
  });
});

watch([() => props.poiId, () => props.viewerId, () => props.publicationRevision], () => {
  open.value = false;
}, { flush: 'sync' });

watch([open, attempt], async ([showing], _, cleanup) => {
  result.value = undefined;
  issue.value = undefined;
  loading.value = showing;
  if (!showing) {
    return;
  }

  const poiId = props.poiId;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
  try {
    const statistics = await poiStatisticsApi.get(poiId, signal);
    signal.throwIfAborted();
    if (statistics.poi_id !== poiId) {
      throw new Error('Unexpected statistics subject');
    }
    result.value = statistics;
  }
  catch (error) {
    if (!controller.signal.aborted) {
      issue.value = readFailureStatus(error);
    }
  }
  finally {
    if (!controller.signal.aborted) {
      loading.value = false;
    }
  }
}, { flush: 'sync' });

function show(event: MouseEvent) {
  trigger = event.currentTarget as HTMLElement;
  open.value = true;
}

function restoreFocus() {
  if (trigger?.isConnected) {
    trigger.focus({ preventScroll: true });
  }
  trigger = null;
}
</script>

<template>
  <UiButton aria-haspopup="dialog" class="poi-statistics-trigger" @click="show">Статистика</UiButton>
  <UiDialog
    v-model="open"
    class="poi-statistics-dialog"
    layout="compact"
    :subtitle="placeName"
    title="Статистика"
    @closed="restoreFocus"
  >
    <div class="poi-statistics-dialog__body">
      <template v-if="loading">
        <p class="tk-sr-only" role="status">Загружаем статистику</p>
        <div aria-hidden="true" class="poi-statistics-dialog__metrics">
          <div v-for="metric in metrics" :key="metric.key" class="poi-statistics-dialog__row">
            <UiSkeleton class="poi-statistics-dialog__label-skeleton" />
            <UiSkeleton class="poi-statistics-dialog__value-skeleton" />
          </div>
        </div>
      </template>
      <div v-else-if="issue !== undefined" class="poi-statistics-dialog__feedback">
        <p class="tk-muted" role="alert">
          {{ issue === 404 ? 'Место недоступно.' : issue === 401 ? 'Войди снова, чтобы открыть статистику.' : 'Не удалось загрузить статистику.' }}
        </p>
        <UiButton v-if="issue !== 404 && issue !== 401" @click="attempt++">Повторить</UiButton>
      </div>
      <p v-else-if="result?.views === null" class="tk-muted">Статистика появится после публикации.</p>
      <template v-else-if="rows.length">
        <dl aria-label="Показатели места" class="poi-statistics-dialog__metrics">
          <div v-for="row in rows" :key="row.key" class="poi-statistics-dialog__row">
            <dt>{{ row.label }}</dt>
            <dd>{{ row.value }}</dd>
          </div>
        </dl>
        <p v-if="rows.length > 1" class="poi-statistics-dialog__note tk-muted">
          Сохранения и добавления обновляются раз в сутки UTC. Количество добавивших в поездки показывается от 10.
        </p>
      </template>
    </div>
  </UiDialog>
</template>

<style scoped>
.poi-statistics-trigger { inline-size: auto; margin-inline-start: auto; }
.poi-statistics-dialog { block-size: min(26rem, var(--tk-dialog-max-height)); }
.poi-statistics-dialog :deep(.tk-dialog-inner) {
  box-sizing: border-box;
  block-size: 100%;
  grid-template-rows: auto minmax(0, 1fr);
}
.poi-statistics-dialog :deep(.tk-dialog-header) { align-items: start; }
.poi-statistics-dialog :deep(.tk-dialog-header > div) { min-inline-size: 0; overflow-wrap: anywhere; }
.poi-statistics-dialog .poi-statistics-dialog__body { min-block-size: 0; overflow: auto; }
.poi-statistics-dialog__body p, .poi-statistics-dialog__metrics { margin: 0; }
.poi-statistics-dialog__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(3rem, max-content);
  align-items: center;
  gap: var(--tk-space-3);
  min-block-size: var(--tk-target);
  border-block-end: 1px solid var(--tk-line);
  overflow-wrap: anywhere;
}
.poi-statistics-dialog__row dd { margin: 0; text-align: end; font-weight: 650; font-variant-numeric: tabular-nums; }
.poi-statistics-dialog__label-skeleton { inline-size: min(80%, 10rem); }
.poi-statistics-dialog__value-skeleton { inline-size: 2rem; justify-self: end; }
.poi-statistics-dialog__body .poi-statistics-dialog__note { margin-block-start: var(--tk-space-3); font-size: var(--tk-text-sm); }
.poi-statistics-dialog__feedback { display: grid; justify-items: start; gap: var(--tk-space-3); }
</style>
