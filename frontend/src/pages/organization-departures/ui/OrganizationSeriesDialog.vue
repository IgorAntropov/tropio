<script setup lang="ts">
import { PhPlus } from '@phosphor-icons/vue';
import {
  computed,
  useTemplateRef,
  watch,
} from 'vue';
import type { OrganizationDeparture } from '@fsd/shared/api';
import {
  UiButton,
  UiDialog,
  UiScrollArea,
  UiSegmented,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import { useDepartureSeries } from '../model/series';

const props = defineProps<{ source: OrganizationDeparture; templateTitle: string; price: string }>();
const open = defineModel<boolean>({ required: true });
const emit = defineEmits<{ refresh: []; accessLost: [] }>();
const { t, locale } = useI18n();
const plural = computed(() => new Intl.PluralRules(locale.value));
const calendar = computed(() => new Intl.DateTimeFormat(locale.value, {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
}));
const {
  interval, excluded, preview, previewProblem, previewLoading, stale, attempt, result, hasPending,
  message, submitting, selectedCount, canAddDate, canConfirm, addDate, setInterval, setSelected, loadPreview, confirm,
} = useDepartureSeries(() => props.source, () => open.value, () => {
  open.value = false;
  emit('accessLost');
}, () => emit('refresh'));

const intervals = computed(() => [
  { value: '7', label: t('organizations.seriesWeekly') },
  { value: '14', label: t('organizations.seriesFortnightly') },
]);
const createdCount = computed(() => result.value?.items.filter(item => item.status === 'created').length ?? 0);
const skipped = computed(() => preview.value?.items.some(item => item.status === 'skipped') ?? false);
const sourcePlaces = computed(() => t('organizations.places.' + plural.value.select(props.source.capacity), { count: props.source.capacity }));
const resultLabel = computed(() => createdCount.value
  ? t('organizations.seriesCreated.' + plural.value.select(createdCount.value), { count: createdCount.value })
  : t(hasPending.value ? 'organizations.seriesProcessing' : 'organizations.seriesNothingCreated'));
const submitLabel = computed(() => {
  if (attempt.value && !submitting.value) {
    return t('catalog.retry');
  }
  return selectedCount.value
    ? t('organizations.seriesCreateCount.' + plural.value.select(selectedCount.value), { count: selectedCount.value })
    : t('organizations.seriesCreate');
});
const resultTitle = useTemplateRef<HTMLElement>('resultTitle');
watch(resultTitle, title => title?.focus());
const footerMessage = computed(() => {
  if (message.value && attempt.value) {
    return t('organizations.unknownResult');
  }
  if (message.value) {
    return t(message.value);
  }
  if (stale.value) {
    return t('organizations.seriesStale');
  }
  if (skipped.value && !result.value) {
    return t('organizations.seriesSkipsMatches');
  }
  return '';
});

function dates(start: string, end?: string | null) {
  const first = new Date(start + 'T00:00:00Z');
  return end ? calendar.value.formatRange(first, new Date(end + 'T00:00:00Z')) : calendar.value.format(first);
}

function changeSelected(offset: number, event: Event) {
  if (event.target instanceof HTMLInputElement) {
    setSelected(offset, event.target.checked);
  }
}
</script>

<template>
  <UiDialog
    v-model="open"
    class="organization-series-dialog"
    layout="landscape"
    :persistent="submitting"
    size="large"
    :subtitle="t('organizations.fromTemplateTitle', { title: templateTitle })"
    :title="t('organizations.seriesTitle')"
  >
    <div v-if="open" class="organization-series-content">
      <UiScrollArea v-if="result" class="organization-series-result">
        <h3 ref="resultTitle" aria-live="polite" tabindex="-1">{{ resultLabel }}</h3>
        <p v-if="createdCount" class="tk-muted">{{ t('organizations.seriesIndependent') }}</p>
        <ul class="organization-series-list">
          <li v-for="item in result.items" :key="item.offset_days" class="organization-series-result-row">
            <strong>{{ dates(item.start_date, item.end_date) }}</strong>
            <UiStatus v-if="item.status === 'skipped'" tone="warning">{{ t('organizations.seriesDateExists') }}</UiStatus>
            <UiStatus v-else-if="item.status === 'pending'" tone="pending">{{ t('organizations.seriesDatePending') }}</UiStatus>
          </li>
        </ul>
      </UiScrollArea>
      <UiScrollArea v-else-if="attempt && !preview" class="organization-series-result">
        <h3>{{ t('organizations.seriesRecoverTitle') }}</h3>
        <p class="tk-muted">{{ t('organizations.seriesRecoverHint') }}</p>
      </UiScrollArea>
      <UiScrollArea v-else class="organization-series-body">
        <aside class="organization-series-settings">
          <div class="organization-series-source">
            <h3>{{ t('organizations.seriesSource') }}</h3>
            <strong>{{ dates(source.start_date, source.end_date) }}</strong>
            <p class="tk-muted">{{ t('organizations.seriesSourcePrice', { price }) }} · {{ sourcePlaces }}</p>
          </div>
          <fieldset class="organization-series-interval" :disabled="!!attempt">
            <legend>{{ t('organizations.seriesRepeat') }}</legend>
            <UiSegmented
              :label="t('organizations.seriesRepeat')"
              :model-value="interval"
              :options="intervals"
              @update:model-value="setInterval"
            />
          </fieldset>
        </aside>
        <section :aria-busy="previewLoading" class="organization-series-preview">
          <header>
            <h3>{{ t('organizations.seriesPreview') }}</h3>
            <UiButton
              :disabled="!canAddDate || previewLoading"
              size="sm"
              variant="ghost"
              @click="addDate"
            >
              <template #leading><PhPlus aria-hidden="true" /></template>{{ t('organizations.seriesAddDate') }}
            </UiButton>
          </header>
          <SystemErrorState v-if="previewProblem && !preview" compact :status-code="previewProblem">
            <UiButton @click="loadPreview">{{ t('catalog.retry') }}</UiButton>
          </SystemErrorState>
          <template v-else-if="previewLoading && !preview">
            <span class="tk-sr-only" role="status">{{ t('organizations.seriesLoading') }}</span>
            <UiSkeleton v-for="row in 3" :key="row" class="organization-series-skeleton" />
          </template>
          <ul v-if="preview" class="organization-series-list">
            <li v-for="item in preview.items" :key="item.offset_days">
              <label class="organization-series-option">
                <input
                  :checked="item.status === 'available' && !excluded.includes(item.offset_days)"
                  :disabled="item.status === 'skipped' || !!attempt"
                  type="checkbox"
                  @change="changeSelected(item.offset_days, $event)"
                >
                <span>
                  <strong>{{ dates(item.start_date, item.end_date) }}</strong>
                  <UiStatus v-if="item.status === 'skipped'" tone="warning">{{ t('organizations.seriesDateExists') }}</UiStatus>
                  <span v-else-if="item.sales_start_date" class="tk-muted">{{ t('organizations.salesScheduled', { dates: dates(item.sales_start_date, item.sales_end_date) }) }}</span>
                </span>
              </label>
            </li>
          </ul>
          <div v-if="previewProblem && preview" class="organization-series-retry">
            <p class="tk-field-error" role="alert">{{ t('organizations.seriesPreviewUnavailable') }}</p>
            <UiButton size="sm" @click="loadPreview">{{ t('catalog.retry') }}</UiButton>
          </div>
        </section>
      </UiScrollArea>
      <footer class="organization-series-footer">
        <p v-if="footerMessage" :class="message ? 'tk-field-error' : 'tk-muted'" :role="message || stale ? 'status' : undefined">{{ footerMessage }}</p>
        <UiButton v-if="result && !hasPending" variant="primary" @click="open = false">{{ t('organizations.backToDates') }}</UiButton>
        <UiButton
          v-else
          :disabled="!attempt && !canConfirm"
          :loading="submitting"
          variant="primary"
          @click="confirm"
        >
          {{ submitLabel }}
        </UiButton>
      </footer>
    </div>
  </UiDialog>
</template>

<style scoped>
.organization-series-dialog :deep(.tk-dialog-inner) { block-size: 100%; gap: 0; grid-template-rows: auto minmax(0, 1fr); padding: 0; }
.organization-series-dialog :deep(.tk-dialog-header) { align-items: flex-start; padding: var(--tk-space-4) var(--tk-space-5); border-block-end: 1px solid var(--tk-line); }
.organization-series-dialog :deep(.tk-dialog-header p) { margin-block-start: var(--tk-space-1); }
.organization-series-content { display: grid; grid-template-rows: minmax(0, 1fr) auto; min-block-size: 0; }
.organization-series-body { display: grid; grid-template-columns: minmax(0, .74fr) minmax(0, 1.26fr); }
.organization-series-settings { display: grid; align-content: start; gap: var(--tk-space-4); min-inline-size: 0; padding: var(--tk-space-5); background: var(--tk-raised); border-inline-end: 1px solid var(--tk-line); }
.organization-series-source { display: grid; gap: var(--tk-space-1); padding: var(--tk-space-3); background: var(--tk-surface); border: 1px solid var(--tk-line); border-radius: var(--tk-radius); }
.organization-series-source h3, .organization-series-preview h3, .organization-series-result h3, .organization-series-content p { margin: 0; }
.organization-series-source h3 { font-size: var(--tk-text-sm); color: var(--tk-muted); }
.organization-series-interval { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
.organization-series-interval > legend { margin-block-end: var(--tk-space-2); padding: 0; font-weight: 650; }
.organization-series-interval :deep(.tk-segmented) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.organization-series-interval :deep(.tk-segment > span) { height: 100%; justify-content: center; padding-inline: var(--tk-space-2); text-align: center; white-space: normal; }
.organization-series-preview, .organization-series-result { padding: var(--tk-space-5); min-inline-size: 0; }
.organization-series-preview header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--tk-space-2); margin-block-end: var(--tk-space-3); }
.organization-series-preview header .tk-ui-button { inline-size: auto; margin-inline-start: auto; }
.organization-series-preview h3 { font-size: var(--tk-text-md); }
.organization-series-list { display: grid; margin: 0; padding: 0; list-style: none; }
.organization-series-list li { border-block-start: 1px solid var(--tk-line); min-inline-size: 0; }
.organization-series-option { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: var(--tk-space-3); padding-block: var(--tk-space-3); cursor: pointer; }
.organization-series-option:has(input:disabled) { cursor: default; }
.organization-series-option input { inline-size: 1.125rem; block-size: 1.125rem; margin: .125rem 0 0; accent-color: var(--tk-accent); }
.organization-series-option input:focus-visible { outline: 2px solid var(--tk-focus); outline-offset: 3px; }
.organization-series-option > span { display: grid; justify-items: start; gap: var(--tk-space-1); min-inline-size: 0; }
.organization-series-option .tk-muted, .organization-series-footer p { font-size: var(--tk-text-sm); }
.organization-series-option .tk-status, .organization-series-result-row .tk-status { max-inline-size: 100%; white-space: normal; }
.organization-series-skeleton { block-size: 3rem; margin-block-end: var(--tk-space-3); }
.organization-series-result { display: grid; align-content: start; gap: var(--tk-space-3); }
.organization-series-result-row, .organization-series-retry { display: flex; flex-wrap: wrap; gap: var(--tk-space-3); align-items: center; padding-block: var(--tk-space-3); }
.organization-series-retry .tk-ui-button { inline-size: auto; }
.organization-series-footer { display: flex; justify-content: flex-end; align-items: center; gap: var(--tk-space-3); min-block-size: 4.875rem; padding: var(--tk-space-3) var(--tk-space-5); border-block-start: 1px solid var(--tk-line); }
.organization-series-footer p { flex: 1; }
.organization-series-footer .tk-ui-button { inline-size: auto; }
@media (max-width: 639px) {
  .organization-series-dialog :deep(.tk-dialog-header) { padding: max(var(--tk-space-4), env(safe-area-inset-top)) var(--tk-space-4) var(--tk-space-4); }
  .organization-series-body { grid-template-columns: minmax(0, 1fr); align-content: start; }
  .organization-series-settings { padding: var(--tk-space-4); border-inline-end: 0; border-block-end: 1px solid var(--tk-line); }
  .organization-series-preview, .organization-series-result { padding: var(--tk-space-4); }
  .organization-series-preview header { gap: var(--tk-space-1); }
  .organization-series-footer { flex-direction: column; justify-content: flex-end; align-items: stretch; min-block-size: 6rem; padding: var(--tk-space-3) var(--tk-space-4) max(var(--tk-space-3), env(safe-area-inset-bottom)); }
  .organization-series-footer p { flex: none; }
}
</style>
