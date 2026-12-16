<script setup lang="ts">
import {
  poiReportReasonLabel,
  poiReportTargetLabel,
} from '@fsd/shared/i18n/poi-report-labels';
import {
  UiButton,
  UiSelect,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';
import {
  type Action,
  actionLabels,
  type CaseDetail,
  caseStates,
  correctionTarget,
  createDecision,
  type Decision,
  type Reason,
  validBasis,
} from '../model/poi-report-moderation';
import PoiReportEvidence from './PoiReportEvidence.vue';

const props = defineProps<{
  categories: ReadonlyMap<string, string>;
  item: CaseDetail;
  reportsError: string;
  reportsLoading: boolean;
  submitting: boolean;
}>();
const emit = defineEmits<{ accessDenied: []; decide: [body: Decision]; evidenceStale: []; moreReports: [] }>();
const { locale } = useI18n();
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }));
const coordinateFormat = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 6 }));
const time = (value: string) => dateFormat.value.format(new Date(value));
const category = (id: string) => props.categories.get(id) ?? 'Тип места недоступен';
const materials = computed(() => props.item.materials);
const card = computed(() => materials.value?.current_card);
const fragment = computed(() => materials.value?.reviewed_fragment);
const linkedPlace = computed(() => materials.value?.poi_id ?? card.value?.poi_id);
const differentRevision = computed(() => !!materials.value && props.item.report_revision_id
  && materials.value.reviewed_report_revision_id !== props.item.report_revision_id);
const actions = computed(() => props.item.available_actions.map(value => ({ value, label: actionLabels[value].label })));
const actionValues = ref<string[]>([]);
const action = computed(() => props.item.available_actions.find(value => value === actionValues.value[0]));
const authorReasons = Object.entries(poiReportReasonLabel).map(([value, label]) => ({ value, label }));
const reasonValues = ref<string[]>([props.item.reason]);
const authorReason = computed(() => authorReasons.find(option => option.value === reasonValues.value[0])?.value as Reason | undefined);
const basis = ref('');
const touched = ref(false);
const basisError = computed(() => touched.value && !validBasis(basis.value) ? 'Укажи основание решения.' : undefined);
const requestsCorrection = computed(() => correctionTarget(props.item));
const affectsAuthor = computed(() => action.value === 'request_correction' || action.value === 'hide_photo' || action.value === 'withdraw_publication');
const decision = computed(() => action.value && (!affectsAuthor.value || authorReason.value)
  ? createDecision(props.item, action.value, basis.value, authorReason.value ?? props.item.reason)
  : undefined);

function submit() {
  if (decision.value && !props.submitting && !props.reportsLoading) {
    emit('decide', decision.value);
  }
}

function buttonVariant(option: Action | undefined) {
  return option === 'withdraw_publication' || option === 'hide_photo' ? 'danger' : 'primary';
}
</script>

<template>
  <div class="moderation-case">
    <div class="moderation-case__headline">
      <h3 class="tk-section-title">{{ poiReportReasonLabel[item.reason] }}</h3>
      <div class="moderation-case__states">
        <UiStatus :tone="caseStates[item.state].tone">{{ caseStates[item.state].label }}</UiStatus>
        <UiStatus v-if="item.priority" tone="warning">Приоритетная</UiStatus>
      </div>
    </div>

    <template v-if="materials">
      <section aria-labelledby="poi-report-subject" class="moderation-case__section">
        <h3 id="poi-report-subject" class="tk-section-title">Предмет жалобы</h3>
        <p>{{ poiReportTargetLabel[materials.target.kind] }}</p>
        <p v-if="differentRevision" class="moderation-case__muted">Карточка изменилась после подачи жалобы.</p>
        <details class="moderation-case__revisions">
          <summary>Ревизии карточки</summary>
          <dl>
            <div><dt>Проверяемая</dt><dd>{{ materials.reviewed_report_revision_id }}</dd></div>
            <div><dt>Текущая</dt><dd>{{ item.report_revision_id ?? 'Карточка недоступна' }}</dd></div>
          </dl>
        </details>
        <div v-if="fragment" class="moderation-case__block">
          <p class="moderation-case__muted">На момент жалобы</p>
          <p>{{ fragment.kind === 'category' ? category(fragment.category_id) : fragment.excerpt }}</p>
        </div>
        <div v-if="card" class="moderation-case__block">
          <p class="moderation-case__muted">Текущая публичная карточка</p>
          <NuxtLink class="tk-text-link" :to="`/pois/${card.poi_id}`">{{ card.name }}</NuxtLink>
          <p class="moderation-case__muted">
            {{ category(card.category_id) }}<br>
            {{ coordinateFormat.format(card.position.lat) }}°, {{ coordinateFormat.format(card.position.lon) }}°
          </p>
          <p v-if="card.description" class="moderation-case__details">{{ card.description }}</p>
        </div>
        <p v-else class="moderation-case__muted">Место больше недоступно посетителям.</p>
      </section>

      <section v-if="materials.photos.length" aria-labelledby="poi-report-evidence-title" class="moderation-case__section">
        <h3 id="poi-report-evidence-title" class="tk-section-title">Фото по жалобе</h3>
        <PoiReportEvidence
          v-for="photo in materials.photos"
          :key="photo.media_id"
          :case-id="item.case_id"
          :disabled="submitting"
          :photo="photo"
          :revision="item.case_revision_id"
          @access-denied="emit('accessDenied')"
          @stale="emit('evidenceStale')"
        />
      </section>

      <section aria-labelledby="poi-report-messages" class="moderation-case__section">
        <h3 id="poi-report-messages" class="tk-section-title">Жалобы</h3>
        <ul class="moderation-case__reports">
          <li v-for="report in materials.reports" :key="report.report_id" class="moderation-case__block">
            <time class="moderation-case__muted" :datetime="report.created_at">{{ time(report.created_at) }}</time>
            <p v-if="report.details" class="moderation-case__details">{{ report.details }}</p>
            <p v-else class="moderation-case__muted">Пояснение недоступно.</p>
          </li>
        </ul>
        <p v-if="!materials.reports.length" class="moderation-case__muted">Нет доступных жалоб.</p>
        <p v-if="reportsError" class="moderation-case__error" role="status">{{ reportsError }}</p>
        <UiButton
          v-if="materials.next_reports_cursor"
          :disabled="submitting"
          :loading="reportsLoading"
          @click="emit('moreReports')"
        >{{ reportsError ? 'Повторить' : 'Загрузить ещё жалобы' }}</UiButton>
      </section>

      <section v-if="item.state === 'correction_requested'" aria-labelledby="poi-report-correction-title" class="moderation-case__section">
        <h3 id="poi-report-correction-title" class="tk-section-title">Проверка исправления</h3>
        <p>Подтверди устранение этого нарушения при одобрении правки в очереди публикаций.</p>
        <NuxtLink
          v-if="linkedPlace"
          class="tk-text-link"
          :to="{ path: '/moderation/poi-publications', query: { poi: linkedPlace, reportCase: item.case_id } }"
        >К проверке публикации</NuxtLink>
      </section>
    </template>
    <p v-else class="moderation-case__muted">Материалы дела недоступны.</p>
    <p v-if="item.closed_at" class="moderation-case__muted">Дело закрыто {{ time(item.closed_at) }}</p>

    <form
      v-if="actions.length"
      aria-labelledby="poi-report-decision-title"
      class="moderation-case__section"
      @submit.prevent="submit"
    >
      <h3 id="poi-report-decision-title" class="tk-section-title">Решение</h3>
      <UiSelect
        v-model="actionValues"
        :disabled="submitting"
        label="Действие"
        :options="actions"
        placeholder="Выбери действие"
      />
      <p v-if="action" class="moderation-case__muted">{{ actionLabels[action].effect }}</p>
      <p v-if="action === 'request_correction' && requestsCorrection">
        Что исправить — {{ poiReportTargetLabel[requestsCorrection.kind].toLowerCase() }}
      </p>
      <UiSelect
        v-if="affectsAuthor"
        v-model="reasonValues"
        :disabled="submitting"
        label="Причина для автора"
        :options="authorReasons"
      />
      <UiTextField
        v-model="basis"
        :disabled="submitting"
        :error="basisError"
        label="Основание решения"
        :max-rows="5"
        :maxlength="1000"
        name="decision-basis"
        required
        :rows="3"
        @blur="touched = true"
      />
      <UiButton
        :disabled="!decision || submitting || reportsLoading"
        :loading="submitting"
        type="submit"
        :variant="buttonVariant(action)"
      >Сохранить решение</UiButton>
    </form>
  </div>
</template>

<style scoped>
.moderation-case, .moderation-case__headline, .moderation-case__section, .moderation-case__block, .moderation-case__reports {
  display: grid;
  gap: var(--tk-space-2);
  min-inline-size: 0;
}

.moderation-case {
  gap: var(--tk-space-4);
}

.moderation-case p, .moderation-case__revisions dl, .moderation-case__revisions dd, .moderation-case__reports {
  margin: 0;
}

.moderation-case .tk-text-link { color: var(--tk-accent); }

.moderation-case__states {
  display: flex;
  flex-wrap: wrap;
  gap: var(--tk-space-2);
}

.moderation-case__section {
  justify-items: start;
  border-block-start: 1px solid var(--tk-line);
  padding-block-start: var(--tk-space-3);
}

.moderation-case__section > .tk-field, .moderation-case__reports, .moderation-case__block {
  inline-size: 100%;
}

.moderation-case__block {
  padding: var(--tk-space-3);
  border-radius: var(--tk-radius);
  background: var(--tk-canvas);
}

.moderation-case__muted, .moderation-case__revisions {
  color: var(--tk-muted);
  font-size: var(--tk-text-sm);
}

.moderation-case__revisions {
  max-inline-size: 100%;
  overflow-wrap: anywhere;
}

.moderation-case__revisions dl {
  padding-block-start: var(--tk-space-2);
}

.moderation-case__revisions dd {
  margin-block-end: var(--tk-space-2);
}

.moderation-case__revisions summary {
  cursor: pointer;
}

.moderation-case__reports {
  padding: 0;
  list-style: none;
}

.moderation-case__details {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.moderation-case__error {
  color: var(--tk-danger);
}
</style>
