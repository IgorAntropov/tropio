<script setup lang="ts">
import type {
  DecidePoiDuplicateCase,
  PoiDuplicateCaseDetail,
} from '@fsd/shared/api/poi-duplicates';
import {
  type MapPoint,
  type MapSelection,
  RouteMap,
} from '@fsd/shared/map';
import {
  UiButton,
  UiSegmented,
  UiSelect,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';
import {
  caseStates,
  decisionActions,
} from '../model/use-poi-duplicate-moderation';

type Action = DecidePoiDuplicateCase['action'];

const props = defineProps<{
  item: PoiDuplicateCaseDetail;
  categories: ReadonlyMap<string, string>;
  submitting: boolean;
  reportsLoading: boolean;
  reportsError: string;
}>();
const emit = defineEmits<{
  decide: [action: Action, reason: string, primary?: string];
  moreReports: [];
}>();
const { locale } = useI18n();
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }));
const coordinateFormat = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 6 }));
const coordinateText = (lat: number, lon: number) => `${coordinateFormat.value.format(lat)}°, ${coordinateFormat.value.format(lon)}°`;
const actionLabels: Record<Action, string> = {
  confirm: 'Подтвердить дубль',
  reject: 'Отклонить жалобу',
  reconfirm: 'Подтвердить решение заново',
  withdraw: 'Снять решение',
};
const actions = computed(() => decisionActions(props.item));
const actionOptions = computed(() => actions.value.map(value => ({ value, label: actionLabels[value] })));
const actionValues = ref<string[]>(actions.value.length === 1 ? [...actions.value] : []);
const action = computed(() => actions.value.find(value => value === actionValues.value[0]));
const primaryValues = ref<string[]>([]);
const primaryOptions = computed(() => props.item.pois.map((poi, index) => ({
  value: poi.poi_id,
  label: `${index + 1}. ${poi.name}`,
})));
const reason = ref('');
const reasonTouched = ref(false);
const reasonError = computed(() => reasonTouched.value && !reason.value.trim() ? 'Укажи основание решения.' : undefined);
const canSubmit = computed(() => !!action.value && !!reason.value.trim()
  && (action.value !== 'confirm' || !!primaryValues.value[0]) && !props.submitting && !props.reportsLoading);
const view = ref('details');
const views = [{ value: 'details', label: 'Дело' }, { value: 'map', label: 'Карта' }];
const markers = computed<MapPoint[]>(() => props.item.pois.map((poi, index) => ({
  id: poi.poi_id,
  position: poi.position,
  label: poi.name,
  number: index + 1,
})));
const mapSelection = ref<MapSelection>();
const mapQuery = ref<MediaQueryList>();
const wide = ref(false);
function updateLayout() {
  wide.value = mapQuery.value?.matches ?? false;
}

onMounted(() => {
  mapQuery.value = window.matchMedia('(min-width: 760px)');
  updateLayout();
  mapQuery.value.addEventListener('change', updateLayout);
});
onBeforeUnmount(() => mapQuery.value?.removeEventListener('change', updateLayout));

function decide() {
  if (canSubmit.value && action.value) {
    emit('decide', action.value, reason.value, primaryValues.value[0]);
  }
}
</script>

<template>
  <div class="poi-case">
    <UiSegmented
      v-if="item.pois.length && !wide"
      v-model="view"
      label="Вид дела"
      :options="views"
    />
    <div v-if="wide || view === 'details'" class="poi-case__main">
      <UiStatus class="poi-case__status" :tone="caseStates[item.state].tone">{{ caseStates[item.state].label }}</UiStatus>
      <section aria-labelledby="poi-comparison-title" class="poi-case__section">
        <h3 id="poi-comparison-title" class="tk-section-title">Места в деле</h3>
        <ol v-if="item.pois.length" class="poi-case__places">
          <li v-for="(poi, index) in item.pois" :key="poi.poi_id" class="poi-case__place">
            <NuxtLink
              class="tk-text-link"
              rel="noopener noreferrer"
              target="_blank"
              :to="`/pois/${poi.poi_id}`"
            >
              {{ index + 1 }}. {{ poi.name }}
            </NuxtLink>
            <span v-if="categories.has(poi.category_id)" class="poi-case__muted">{{ categories.get(poi.category_id) }}</span>
            <span class="poi-case__muted">{{ coordinateText(poi.position.lat, poi.position.lon) }}</span>
            <UiStatus v-if="item.current_decision?.primary_poi_id === poi.poi_id" tone="success">Основное место</UiStatus>
            <UiStatus v-else-if="item.current_decision?.duplicate_poi_id === poi.poi_id" tone="muted">Дубль</UiStatus>
          </li>
        </ol>
        <p v-if="item.pois.length < 2" class="poi-case__muted">
          {{ item.pois.length ? 'Второе место больше недоступно.' : 'Оба места больше недоступны.' }}
        </p>
        <div v-if="wide && markers.length" class="poi-case__map">
          <RouteMap
            kit-zoom
            :points="markers"
            :route-key="item.case_revision_id"
            :selection="mapSelection"
            unavailable-text="Карта недоступна. Координаты указаны в карточках мест."
            @select="mapSelection = $event"
          />
        </div>
      </section>

      <section v-if="item.reports" aria-labelledby="poi-case-reports-title" class="poi-case__section">
        <h3 id="poi-case-reports-title" class="tk-section-title">Жалобы</h3>
        <ul class="poi-case__reports">
          <li v-for="report in item.reports" :key="report.report_id" class="poi-case__report">
            <time class="poi-case__muted" :datetime="report.created_at">{{ dateFormat.format(new Date(report.created_at)) }}</time>
            <p>{{ report.reason }}</p>
          </li>
        </ul>
        <p v-if="!item.reports.length" class="poi-case__muted">Нет жалоб.</p>
        <p v-if="reportsError" class="poi-case__error" role="status">{{ reportsError }}</p>
        <UiButton
          v-if="item.next_reports_cursor"
          :disabled="submitting"
          :loading="reportsLoading"
          @click="emit('moreReports')"
        >
          {{ reportsError ? 'Повторить' : 'Загрузить ещё жалобы' }}
        </UiButton>
      </section>

      <form
        v-if="actions.length"
        class="poi-case__section poi-case__decision"
        novalidate
        @submit.prevent="decide"
      >
        <h3 class="tk-section-title">Решение по делу</h3>
        <UiSelect
          v-if="actions.length > 1"
          v-model="actionValues"
          :disabled="submitting"
          label="Действие"
          :options="actionOptions"
          placeholder="Выбери действие"
        />
        <UiSelect
          v-if="action === 'confirm'"
          v-model="primaryValues"
          :disabled="submitting"
          label="Основное место"
          :options="primaryOptions"
          placeholder="Выбери основное место"
        />
        <p v-if="action === 'reconfirm'" class="poi-case__muted">Ранее выбранное основное место сохранится.</p>
        <p v-if="action === 'withdraw'" class="poi-case__muted">Дубль вернётся в поиск, если место доступно на общей карте.</p>
        <UiTextField
          v-model="reason"
          :disabled="submitting"
          :error="reasonError"
          label="Основание решения"
          :max-rows="5"
          :maxlength="1000"
          name="reason"
          required
          :rows="3"
          @blur="reasonTouched = true"
        />
        <UiButton
          :disabled="!canSubmit"
          :loading="submitting"
          type="submit"
          :variant="action === 'withdraw' ? 'danger' : 'primary'"
        >
          {{ action ? actionLabels[action] : 'Сохранить решение' }}
        </UiButton>
      </form>
    </div>

    <div v-else-if="markers.length" class="poi-case__map poi-case__map--mobile">
      <RouteMap
        kit-zoom
        :points="markers"
        :route-key="item.case_revision_id"
        :selection="mapSelection"
        unavailable-text="Карта недоступна. Координаты указаны в разделе «Дело»."
        @select="mapSelection = $event"
      />
    </div>
  </div>
</template>

<style scoped>
.poi-case, .poi-case__main, .poi-case__section {
  display: grid;
  min-inline-size: 0;
  gap: var(--tk-space-4);
}

.poi-case__status, .poi-case__section > .tk-ui-button {
  justify-self: start;
}

.poi-case__places, .poi-case__reports {
  display: grid;
  gap: var(--tk-space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.poi-case__places {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
}

.poi-case__place, .poi-case__report {
  display: grid;
  justify-items: start;
  align-content: start;
  gap: var(--tk-space-1);
  min-inline-size: 0;
  padding: var(--tk-space-3);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
  overflow-wrap: anywhere;
}

.poi-case__place .tk-text-link {
  min-block-size: var(--tk-target);
  align-content: center;
}

.poi-case__report p {
  margin: 0;
  white-space: pre-wrap;
}

.poi-case__muted, .poi-case__error {
  margin: 0;
  color: var(--tk-muted);
  font-size: var(--tk-text-sm);
}

.poi-case__error {
  color: var(--tk-danger);
}

.poi-case__map {
  block-size: clamp(14rem, 33dvh, 23rem);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  overflow: clip;
}

.poi-case__map--mobile {
  block-size: clamp(12rem, 59dvh, 37rem);
}

.poi-case__decision {
  max-inline-size: 40rem;
}
</style>
