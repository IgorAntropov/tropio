<script setup lang="ts">
import {
  computed,
  ref,
  watch,
} from 'vue';
import { organizationsApi } from '@fsd/shared/api';
import type {
  CreateOrganizationDeparture,
  OrganizationDeparture,
  OrganizationTemplate,
} from '@fsd/shared/api';
import { UiDateRange } from '@fsd/shared/ui/date-range';
import { useFormValidation } from '@fsd/shared/ui/form';
import {
  UiButton,
  UiDialog,
  UiSelect,
  UiTextField,
} from '@fsd/shared/ui/kit';
import { useOrganizationMutation } from '../model/mutation';

const props = defineProps<{ template: OrganizationTemplate }>();
const open = defineModel<boolean>({ required: true });
const emit = defineEmits<{ saved: [departure: OrganizationDeparture]; accessLost: []; refresh: [] }>();
const { t } = useI18n();
const start = ref('');
const end = ref('');
const capacity = ref('');
const price = ref('');
const currency = ref<readonly string[]>(['RUB']);
const salesStart = ref('');
const salesEnd = ref('');
const duplicateDates = ref('');
const source = ref(props.template);
const { pending, problem, message, uncertain, save, clear } = useOrganizationMutation();
const revisionChanged = computed(() => problem.value?.code === 'TRIP_REVISION_CONFLICT');
const locked = computed(() => pending.value || uncertain.value || revisionChanged.value);
const currencies: { value: CreateOrganizationDeparture['currency']; label: string }[] = [
  { value: 'RUB', label: '₽ RUB' },
  { value: 'EUR', label: '€ EUR' },
  { value: 'USD', label: '$ USD' },
];
const selectedCurrency = computed(() => currencies.find(option => option.value === currency.value[0])?.value);
const lastDate = computed(() => end.value || start.value);
const dates = computed(() => [start.value, lastDate.value].join(':'));
const priceMinor = computed(() => {
  const value = price.value.trim();
  if (!/^(?:\d{1,14}|\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,4})(?:[.,]\d{1,2})?$/.test(value)) {
    return;
  }
  const [whole, fraction = ''] = value.replace(/[ \u00a0\u202f]/g, '').split(/[.,]/);
  const minor = Number(whole + fraction.padEnd(2, '0'));
  return Number.isSafeInteger(minor) ? minor : undefined;
});

const { errors, valid, touch, reset } = useFormValidation({
  dates: () => {
    if (!start.value) {
      return t('organizations.datesRequired');
    }
    if (Date.parse(lastDate.value) - Date.parse(start.value) < (source.value.days.length - 1) * 86_400_000) {
      return t('organizations.shortPeriod', { count: source.value.days.length });
    }
    if (duplicateDates.value === dates.value) {
      return t('organizations.duplicateDates');
    }
  },
  capacity: () => {
    if (!/^\d+$/.test(capacity.value.trim()) || Number(capacity.value) < 1 || Number(capacity.value) > 2_147_483_647) {
      return t('tripDrafts.invalidCapacity');
    }
  },
  price: () => priceMinor.value === undefined || !selectedCurrency.value ? t('organizations.invalidPrice') : undefined,
  sales: () => (salesEnd.value || salesStart.value) > start.value && !!start.value ? t('organizations.salesAfterStart') : undefined,
});

watch(open, (opening) => {
  if (opening) {
    source.value = props.template;
    start.value = '';
    end.value = '';
    capacity.value = '';
    price.value = '';
    currency.value = ['RUB'];
    salesStart.value = '';
    salesEnd.value = '';
    duplicateDates.value = '';
    reset();
    clear();
  }
});

function closed() {
  if (uncertain.value || revisionChanged.value) {
    emit('refresh');
  }
}

async function submit() {
  if (!valid.value || pending.value || revisionChanged.value || priceMinor.value === undefined || !selectedCurrency.value) {
    return;
  }
  const base = source.value;
  const body: CreateOrganizationDeparture = {
    template_revision_id: base.template_revision_id,
    start_date: start.value,
    end_date: lastDate.value,
    capacity: Number(capacity.value),
    price_minor: priceMinor.value,
    currency: selectedCurrency.value,
    sales_start_date: salesStart.value || null,
    sales_end_date: salesEnd.value || salesStart.value || null,
  };
  await save(
    mutation => organizationsApi.createDeparture(base.organization_id, base.id, body, mutation),
    (departure) => {
      open.value = false;
      emit('saved', departure);
    },
  );
  if (problem.value?.code === 'TRIP_DEPARTURE_DATES_CONFLICT') {
    duplicateDates.value = dates.value;
    touch('dates');
    clear();
  }
  else if (problem.value && [401, 403, 404].includes(problem.value.status)) {
    open.value = false;
    emit('accessLost');
  }
}
</script>

<template>
  <UiDialog
    v-model="open"
    class="organization-departure-dialog"
    layout="landscape"
    :persistent="pending"
    size="large"
    :subtitle="t('organizations.fromTemplateTitle', { title: template.title })"
    :title="t('organizations.newDeparture')"
    @closed="closed"
  >
    <form
      v-if="open"
      class="organization-departure-form"
      novalidate
      @submit.prevent="submit"
    >
      <div class="organization-departure-body">
        <div class="organization-departure-fields">
          <UiDateRange
            v-model:end="end"
            v-model:start="start"
            :disabled="locked"
            :error="errors.dates"
            :label="t('organizations.requiredField', { field: t('organizations.datesField') })"
            :placeholder="t('organizations.selectDates')"
            :start-only-label="t('tripDrafts.useStart')"
            @blur="touch('dates')"
          />
          <UiTextField
            v-model="capacity"
            :disabled="locked"
            :error="errors.capacity"
            :label="t('organizations.capacity')"
            :maxlength="10"
            :placeholder="t('organizations.capacityExample')"
            required
            @blur="touch('capacity')"
          />
          <div class="organization-departure-price">
            <UiTextField
              v-model="price"
              :disabled="locked"
              :error="errors.price"
              :label="t('organizations.price')"
              :maxlength="22"
              :placeholder="t('organizations.priceExample')"
              required
              @blur="touch('price')"
            />
            <UiSelect
              v-model="currency"
              :disabled="locked"
              :label="t('organizations.currency')"
              label-hidden
              :options="currencies"
            />
          </div>
          <UiDateRange
            v-model:end="salesEnd"
            v-model:start="salesStart"
            :disabled="locked"
            :error="errors.sales"
            :label="t('organizations.salesPeriod')"
            :placeholder="t('organizations.selectSalesPeriod')"
            :start-only-label="t('tripDrafts.useStart')"
            @blur="touch('sales')"
          />
        </div>
        <aside class="organization-departure-source">
          <h3>{{ t('organizations.fromTemplate') }}</h3>
          <p>{{ t('organizations.inheritance') }}</p>
        </aside>
      </div>
      <footer class="organization-departure-footer">
        <p v-if="message" class="tk-field-error" role="alert">
          {{ uncertain ? t('organizations.unknownResult') : revisionChanged ? t('organizations.templateChanged') : t(message) }}
        </p>
        <UiButton
          :disabled="!valid || revisionChanged"
          :loading="pending"
          type="submit"
          variant="primary"
        >{{ t(uncertain ? 'catalog.retry' : 'organizations.saveDraft') }}</UiButton>
      </footer>
    </form>
  </UiDialog>
</template>

<style scoped>
.organization-departure-dialog :deep(.tk-dialog-inner) { block-size: 100%; grid-template-rows: auto minmax(0, 1fr); }
.organization-departure-form { display: grid; grid-template-rows: minmax(0, 1fr) auto; gap: var(--tk-space-4); min-block-size: 0; }
.organization-departure-body { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, .9fr); gap: var(--tk-space-4); overflow: auto; }
.organization-departure-fields { display: grid; align-content: start; gap: var(--tk-space-4); min-inline-size: 0; }
.organization-departure-price { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--tk-space-2); align-items: start; }
.organization-departure-source { padding: var(--tk-space-4); background: var(--tk-raised); border-radius: var(--tk-radius); }
.organization-departure-source h3, .organization-departure-source p, .organization-departure-footer p { margin: 0; }
.organization-departure-source p { margin-block-start: var(--tk-space-2); color: var(--tk-muted); }
.organization-departure-footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--tk-space-3); padding-block-start: var(--tk-space-3); border-block-start: 1px solid var(--tk-line); }
.organization-departure-footer p { flex: 1; }
.organization-departure-footer .tk-ui-button { inline-size: auto; }
@media (max-width: 639px) {
  .organization-departure-body { grid-template-columns: minmax(0, 1fr); align-content: start; }
  .organization-departure-footer { align-items: stretch; flex-direction: column; }
}
</style>
