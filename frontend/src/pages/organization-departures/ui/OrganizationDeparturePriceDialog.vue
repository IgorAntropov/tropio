<script setup lang="ts">
import {
  computed,
  ref,
  watch,
} from 'vue';
import { organizationsApi } from '@fsd/shared/api';
import type { OrganizationDeparture } from '@fsd/shared/api';
import { useFormValidation } from '@fsd/shared/ui/form';
import {
  UiButton,
  UiDialog,
  UiSelect,
  UiTextField,
} from '@fsd/shared/ui/kit';
import { useOrganizationMutation } from '../model/mutation';
import {
  organizationCurrencies,
  organizationPriceInput,
  organizationPriceMinor,
} from '../model/price';

const props = defineProps<{ departure: OrganizationDeparture }>();
const open = defineModel<boolean>({ required: true });
const emit = defineEmits<{ saved: [departure: OrganizationDeparture]; accessLost: []; refresh: [] }>();
const { t } = useI18n();
const source = ref(props.departure);
const price = ref('');
const currency = ref<readonly string[]>([]);
const priceMinor = computed(() => organizationPriceMinor(price.value));
const selectedCurrency = computed(() => organizationCurrencies.find(option => option.value === currency.value[0])?.value);
const { pending, problem, message, uncertain, save, clear } = useOrganizationMutation();
const stale = computed(() => problem.value?.status === 409);
const locked = computed(() => pending.value || uncertain.value || stale.value);
const changed = computed(() => priceMinor.value !== source.value.price_minor || selectedCurrency.value !== source.value.currency);
const { errors, valid, touch, reset } = useFormValidation({
  price: () => priceMinor.value === undefined || !selectedCurrency.value ? t('organizations.invalidPrice') : undefined,
});

watch(open, (opening) => {
  if (opening && !(uncertain.value && source.value.id === props.departure.id)) {
    source.value = props.departure;
    price.value = organizationPriceInput(source.value.price_minor);
    currency.value = [source.value.currency];
    reset();
    clear();
  }
}, { immediate: true });

async function submit() {
  if (!valid.value || !changed.value || pending.value || stale.value || priceMinor.value === undefined || !selectedCurrency.value) {
    return;
  }
  const departure = source.value;
  const body = { price_minor: priceMinor.value, currency: selectedCurrency.value, trip_revision_id: departure.trip_revision_id };
  await save(mutation => organizationsApi.updateDeparturePrice(departure, body, mutation), (updated) => {
    open.value = false;
    emit('saved', updated);
  });
  if (problem.value && problem.value.code !== 'CSRF_REJECTED' && [401, 403, 404].includes(problem.value.status)) {
    open.value = false;
    emit('accessLost');
  }
}

function closed() {
  if (uncertain.value || stale.value) {
    emit('refresh');
  }
}
</script>

<template>
  <UiDialog
    v-model="open"
    class="organization-price-dialog"
    layout="compact"
    :persistent="pending"
    :title="t('organizations.editPrice')"
    @closed="closed"
  >
    <form
      v-if="open"
      class="organization-price-form"
      novalidate
      @submit.prevent="submit"
    >
      <div class="organization-price-fields">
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
          :options="organizationCurrencies"
        />
      </div>
      <p v-if="message" class="tk-field-error" role="alert">
        {{ uncertain ? t('organizations.unknownResult') : stale ? t('organizations.priceStale') : t(message) }}
      </p>
      <UiButton
        :disabled="!valid || !changed || stale"
        :loading="pending"
        type="submit"
        variant="primary"
      >
        {{ t(uncertain ? 'catalog.retry' : 'identity.save') }}
      </UiButton>
    </form>
  </UiDialog>
</template>

<style scoped>
.organization-price-form { display: grid; gap: var(--tk-space-3); }
.organization-price-fields { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: var(--tk-space-2); }
.organization-price-form p { margin: 0; }
</style>
