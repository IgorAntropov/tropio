<script setup lang="ts">
import {
  PhBell,
  PhCheck,
  PhUsers,
} from '@phosphor-icons/vue';
import {
  computed,
  nextTick,
  ref,
  watch,
} from 'vue';
import type {
  DepartureChangeResult,
  OrganizationDeparture,
} from '@fsd/shared/api';
import { formatCalendarPeriod } from '@fsd/shared/i18n/format-calendar-period';
import { UiDateRange } from '@fsd/shared/ui/date-range';
import {
  UiButton,
  UiDialog,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';
import { useDepartureChange } from '../model/change';
import type { DepartureChangeAction } from '../model/change-attempt';
import '@fsd/shared/ui/kit/kit.css';

const props = defineProps<{
  departure: OrganizationDeparture;
  action: DepartureChangeAction;
  templateTitle: string;
  viewer: string | undefined;
}>();
const open = defineModel<boolean>({ required: true });
const emit = defineEmits<{ refresh: []; accessLost: []; attemptChanged: []; closed: []; changed: [DepartureChangeResult] }>();
const { t, locale } = useI18n();
const start = ref('');
const end = ref('');
const touched = ref(false);
const explanation = ref('');
const stage = ref<HTMLElement>();
const period = ref<HTMLElement>();
const {
  pending,
  message,
  review,
  result,
  attempt,
  code,
  reset,
  edit,
  preview,
  confirm,
} = useDepartureChange(() => props.departure, () => props.viewer, () => emit('refresh'), () => {
  open.value = false;
  emit('accessLost');
}, received => emit('changed', received));
const cancelling = computed(() => (attempt.value?.action ?? props.action) === 'cancel');
const current = computed(() => props.departure.active_publication ?? props.departure);
const shown = computed(() => review.value?.preview);
const needsFreshPreview = computed(() => shown.value?.action === 'reschedule' && explanation.value.trim() !== review.value?.explanation);
const newDates = computed(() => shown.value?.action === 'reschedule'
  ? dates(shown.value.new_start_date, shown.value.new_end_date)
  : '');
const duration = computed(() => Math.round((Date.parse(current.value.end_date) - Date.parse(current.value.start_date)) / 86_400_000) + 1);
const proposedPeriod = computed(() => {
  if (!start.value) {
    return '';
  }
  const finish = new Date(Date.parse(start.value) + (duration.value - 1) * 86_400_000);
  return dates(start.value, finish.toISOString().slice(0, 10));
});
const sameDate = computed(() => start.value === current.value.start_date);
const beforeSalesEnd = computed(() => !!props.departure.sales_end_date && start.value < props.departure.sales_end_date);
const validDate = computed(() => !!start.value && !sameDate.value && !beforeSalesEnd.value);
const dateError = computed(() => {
  if (code.value === 'TRIP_DEPARTURE_DATES_CONFLICT') {
    return t('organizations.duplicateDates');
  }
  if (code.value === 'INVALID_TRIP_DATES') {
    return t('organizations.change.invalidDate');
  }
  if (touched.value && !validDate.value) {
    return t(!start.value
      ? 'organizations.change.dateRequired'
      : sameDate.value ? 'organizations.change.sameDate' : 'organizations.salesAfterStart');
  }
  return undefined;
});
const failure = computed(() => {
  if (dateError.value && !review.value && !attempt.value) {
    return '';
  }
  if (code.value === 'TRIP_REVISION_CONFLICT' || code.value === 'ROUTE_REVISION_CONFLICT') {
    return t('organizations.change.changed');
  }
  if (code.value === 'PUBLICATION_PRECONDITION_FAILED' || code.value === 'PUBLICATION_CANCELLED') {
    return t('organizations.change.unavailable');
  }
  if (code.value === 'PUBLICATION_TIMED_OUT') {
    return t('organizations.change.timedOut');
  }
  if (attempt.value && message.value) {
    return t('organizations.change.uncertain');
  }
  return message.value ? t(message.value) : code.value ? t('organizations.change.unavailable') : '';
});
const recipients = computed(() => shown.value?.recipients ?? {
  confirmed: props.departure.occupied_slots,
  pending: props.departure.pending_applications ?? 0,
});
const title = computed(() => t(cancelling.value ? 'organizations.change.cancelTitle' : 'organizations.change.moveTitle'));
const notice = computed(() => {
  if (!review.value) {
    return '';
  }
  const { preview, explanation: originalExplanation } = review.value;
  const suffix = '\n\n' + originalExplanation;
  const summary = originalExplanation && preview.notification_text.endsWith(suffix)
    ? preview.notification_text.slice(0, -suffix.length)
    : preview.notification_text;
  const rawRange = (first: string, last: string) => first === last ? first : `${first} — ${last}`;
  const previous = rawRange(preview.start_date, preview.end_date);
  const previousLabel = dates(preview.start_date, preview.end_date);
  const rawEnding = preview.action === 'cancel'
    ? ` (${previous}) отменён.`
    : ` перенесён с ${previous} на ${rawRange(preview.new_start_date, preview.new_end_date)}.`;
  let labelEnding = ` (${previousLabel}) отменён.`;
  if (preview.action === 'reschedule') {
    const next = dates(preview.new_start_date, preview.new_end_date);
    labelEnding = ` перенесён с ${previousLabel} на ${next}${next.endsWith('.') ? '' : '.'}`;
  }
  return summary.endsWith(rawEnding) ? summary.slice(0, -rawEnding.length) + labelEnding : summary;
});

function dates(first: string, last?: string | null) {
  return formatCalendarPeriod(t, new Date(first + 'T00:00:00Z'), last ? new Date(last + 'T00:00:00Z') : undefined);
}

function plural(key: string, count: number) {
  return t(key + '.' + new Intl.PluralRules(locale.value).select(count), { count });
}

function showExplanation() {
  return cancelling.value ? review.value?.explanation : explanation.value.trim();
}

function check() {
  if (pending.value || (!cancelling.value && (!validDate.value || dateError.value))) {
    return;
  }
  const reason = explanation.value.trim();
  const details = reason ? { explanation: reason } : {};
  void preview(cancelling.value ? { action: 'cancel', ...details } : { action: 'reschedule', new_start_date: start.value, ...details });
}

watch(open, (opening) => {
  if (opening) {
    start.value = '';
    end.value = '';
    touched.value = false;
    explanation.value = '';
    reset();
    if (attempt.value?.operation) {
      void confirm();
    }
  }
}, { immediate: true });
watch(attempt, () => emit('attemptChanged'));
watch([() => !!review.value, result], async () => {
  await nextTick();
  if (open.value) {
    (stage.value ?? period.value)?.focus();
  }
});
watch(start, () => {
  if (!review.value && !pending.value && !attempt.value) {
    edit();
  }
});
</script>

<template>
  <UiDialog
    v-model="open"
    class="departure-change-dialog"
    layout="compact"
    :persistent="pending"
    size="large"
    :subtitle="templateTitle"
    :title="title"
    @closed="emit('closed')"
  >
    <template v-if="result">
      <div class="departure-change-result">
        <PhCheck v-if="!cancelling" aria-hidden="true" class="departure-change-success-icon" />
        <div>
          <div class="departure-change-result-heading">
            <h3 ref="stage" tabindex="-1">{{ t(cancelling ? 'organizations.change.cancelled' : 'organizations.change.moved') }}</h3>
            <UiStatus v-if="cancelling" tone="danger">{{ t('organizations.change.cancelledStatus') }}</UiStatus>
          </div>
          <p>{{ t(cancelling ? 'organizations.change.dateLine' : 'organizations.change.newDatesLine', { dates: dates(result.start_date, result.end_date) }) }}</p>
          <p>{{ result.notifications_queued
            ? plural('organizations.change.queued', result.notifications_queued)
            : t('organizations.change.noRecipients') }}</p>
          <p v-if="cancelling">{{ t('organizations.change.closed') }}</p>
        </div>
      </div>
    </template>
    <template v-else-if="attempt && !review">
      <div class="departure-change-result">
        <UiStatus v-if="pending" tone="pending">{{ t(attempt.operation ? 'organizations.change.preparing' : 'organizations.change.checking') }}</UiStatus>
        <p v-else role="alert">{{ failure || t('organizations.change.uncertain') }}</p>
      </div>
      <footer v-if="!pending" class="departure-change-actions">
        <UiButton variant="primary" @click="confirm()">{{ t('organizations.change.checkResult') }}</UiButton>
      </footer>
    </template>
    <form
      v-else
      class="departure-change-form"
      novalidate
      @submit.prevent="review ? confirm(explanation.trim()) : check()"
    >
      <div class="departure-change-columns">
        <div class="departure-change-fields">
          <h3 v-if="cancelling && review" ref="stage" tabindex="-1">{{ t('organizations.change.confirmCancelTitle') }}</h3>
          <div ref="period" class="departure-change-period" tabindex="-1">
            <span class="tk-muted">{{ t(cancelling
              ? (review ? 'organizations.change.departureDate' : 'organizations.change.freeDeparture')
              : (review ? 'organizations.change.newDates' : 'organizations.change.currentDates')) }}</span>
            <strong>{{ !cancelling && review ? newDates : dates(shown?.start_date ?? current.start_date, shown?.end_date ?? current.end_date) }}</strong>
          </div>
          <UiDateRange
            v-if="!cancelling && !review"
            v-model:end="end"
            v-model:start="start"
            :disabled="pending"
            :error="dateError"
            :hint="plural('organizations.change.duration', duration)"
            :initial-date="current.start_date"
            :label="t('organizations.change.startDate')"
            :placeholder="t('organizations.change.pickDate')"
            single
            @blur="touched = true"
          />
          <p v-if="!cancelling && !review && proposedPeriod" class="tk-muted">{{ t('organizations.change.newDatesLine', { dates: proposedPeriod }) }}</p>
          <UiTextField
            v-if="cancelling !== !!review"
            v-model="explanation"
            :disabled="pending || !!attempt"
            :label="t('organizations.change.explanation')"
            :max-rows="5"
            :maxlength="500"
            :placeholder="t('organizations.change.reason')"
            :rows="3"
          />
          <p v-if="failure" class="departure-change-error" role="alert">{{ failure }}</p>
        </div>
        <aside class="departure-change-summary">
          <h3><PhBell aria-hidden="true" />{{ t(review ? 'organizations.change.previewTitle' : cancelling ? 'organizations.change.afterCancel' : 'organizations.change.impact') }}</h3>
          <dl class="departure-change-recipients">
            <div><dt>{{ t('organizations.change.confirmed') }}</dt><dd>{{ recipients.confirmed }}</dd></div>
            <div><dt>{{ t('organizations.change.applicants') }}</dt><dd>{{ recipients.pending }}</dd></div>
          </dl>
          <div v-if="review" class="departure-change-notice">
            <strong>{{ t(cancelling ? 'organizations.change.cancelled' : 'organizations.change.moved') }}</strong>
            <p>{{ notice }}</p>
            <p v-if="showExplanation()" class="departure-change-reason">{{ showExplanation() }}</p>
          </div>
          <p v-if="cancelling" class="departure-change-consequence"><PhUsers aria-hidden="true" />{{ t('organizations.change.willClose') }}</p>
          <p v-else-if="!review && departure.sales_end_date" class="departure-change-sales">{{ t('organizations.change.salesEnd', { date: dates(departure.sales_end_date) }) }}</p>
        </aside>
      </div>
      <footer class="departure-change-actions">
        <UiButton v-if="review" :disabled="pending || !!attempt" @click="edit">
          {{ t(cancelling ? 'organizations.change.back' : 'organizations.change.backToDates') }}
        </UiButton>
        <UiButton v-else-if="cancelling && !attempt" :disabled="pending" @click="open = false">
          {{ t('organizations.change.keep') }}
        </UiButton>
        <UiButton
          :disabled="!review && !cancelling && (!validDate || !!dateError)"
          :loading="pending"
          type="submit"
          :variant="cancelling && review ? 'danger' : 'primary'"
        >
          {{ t(attempt?.operation && pending ? 'organizations.change.preparing' : attempt ? 'organizations.change.checkResult' : review
            ? (cancelling ? 'organizations.change.cancelAction' : needsFreshPreview ? 'organizations.change.updatePreview' : 'organizations.change.confirmMove')
            : (cancelling ? 'organizations.change.checkCancel' : 'organizations.change.checkMove')) }}
        </UiButton>
      </footer>
    </form>
  </UiDialog>
</template>

<style scoped>
.departure-change-dialog :deep(.tk-dialog-inner) { padding: 0; gap: 0; }
.departure-change-dialog :deep(.tk-dialog-header) { align-items: center; padding: var(--tk-space-4); border-block-end: 1px solid var(--tk-line); }
.departure-change-columns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.departure-change-fields, .departure-change-summary { min-inline-size: 0; align-content: start; display: grid; gap: var(--tk-space-3); padding: var(--tk-space-4); }
.departure-change-summary { border-inline-start: 1px solid var(--tk-line); background: var(--tk-raised); }
.departure-change-period, .departure-change-notice { display: grid; gap: var(--tk-space-1); padding: var(--tk-space-3); border: 1px solid var(--tk-line); border-radius: var(--tk-radius); }
.departure-change-period { background: var(--tk-raised); }
.departure-change-notice { background: var(--tk-surface); }
.departure-change-dialog h3, .departure-change-dialog p, .departure-change-dialog dl { margin: 0; overflow-wrap: anywhere; }
.departure-change-dialog h3 { font-size: var(--tk-text-md); }
.departure-change-summary h3, .departure-change-consequence, .departure-change-result-heading { display: flex; align-items: center; flex-wrap: wrap; gap: var(--tk-space-2); }
.departure-change-summary svg, .departure-change-success-icon { flex: none; color: var(--tk-accent); }
.departure-change-recipients { display: grid; gap: var(--tk-space-1); }
.departure-change-recipients > div { display: flex; justify-content: space-between; gap: var(--tk-space-2); }
.departure-change-recipients dd { margin: 0; font-weight: 700; }
.departure-change-sales { border-block-start: 1px solid var(--tk-line); padding-block-start: var(--tk-space-2); }
.departure-change-reason { white-space: pre-wrap; }
.departure-change-result { display: flex; align-items: start; gap: var(--tk-space-3); padding: var(--tk-space-4); }
.departure-change-result > div { display: grid; gap: var(--tk-space-2); }
.departure-change-success-icon { box-sizing: content-box; padding: var(--tk-space-2); border-radius: var(--tk-radius); background: var(--tk-raised); }
.departure-change-error { color: var(--tk-danger); }
.departure-change-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: var(--tk-space-2); padding: var(--tk-space-3) var(--tk-space-4); border-block-start: 1px solid var(--tk-line); }
.departure-change-actions > .tk-button { inline-size: auto; }
@media (max-width: 639px) {
  .departure-change-columns { grid-template-columns: minmax(0, 1fr); }
  .departure-change-summary { border-inline-start: 0; border-block-start: 1px solid var(--tk-line); }
  .departure-change-actions { display: grid; grid-template-columns: minmax(0, 1fr); }
  .departure-change-actions > .tk-button { inline-size: 100%; }
}
</style>
