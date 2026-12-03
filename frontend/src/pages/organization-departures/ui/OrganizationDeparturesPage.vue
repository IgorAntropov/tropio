<script setup lang="ts">
import {
  PhArrowLeft,
  PhCaretRight,
  PhTicket,
} from '@phosphor-icons/vue';
import {
  computed,
  ref,
  watch,
} from 'vue';
import {
  canRetryRead,
  organizationsApi,
} from '@fsd/shared/api';
import type {
  OrganizationDeparture,
  OrganizationTemplate,
} from '@fsd/shared/api';
import { formatCalendarPeriod } from '@fsd/shared/i18n/format-calendar-period';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiBackLink,
  UiButton,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page';
import { useOrganizationRead } from '../model/read';
import { organizationsPath } from '../paths';
import OrganizationDepartureDialog from './OrganizationDepartureDialog.vue';
import OrganizationTemplateDialog from './OrganizationTemplateDialog.vue';
import '@fsd/shared/ui/kit/kit.css';

const props = defineProps<{ organizationId: string; templateId: string }>();
const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const editing = ref(false);
const creating = ref(false);
const template = useOrganizationRead(() => props.templateId, (id, signal) =>
  organizationsApi.template(props.organizationId, id, signal));
const departures = useOrganizationRead(() => props.templateId, (id, signal) =>
  organizationsApi.departures(props.organizationId, id, signal));
const loading = computed(() => template.loading.value || departures.loading.value);
const status = computed(() => template.status.value ?? departures.status.value);
const activeId = computed(() => typeof route.query.departure === 'string' ? route.query.departure : undefined);
const selected = computed(() => {
  const items = departures.data.value?.items ?? [];
  return items.find(item => item.id === activeId.value) ?? items[0];
});
const viewingDeparture = computed(() => !!activeId.value && selected.value?.id === activeId.value);
const backPath = computed(() => ({ path: organizationsPath, query: { organization: props.organizationId } }));

watch(status, (problem) => {
  if (problem && [401, 403, 404].includes(problem)) {
    editing.value = false;
    creating.value = false;
  }
});

function retry() {
  void template.load();
  void departures.load();
}

function accessLost() {
  template.invalidate(404);
  departures.invalidate(404);
}

function dates(start: string, end?: string | null) {
  return formatCalendarPeriod(t, new Date(start + 'T00:00:00Z'), end ? new Date(end + 'T00:00:00Z') : undefined);
}

function price(departure: OrganizationDeparture) {
  const minor = BigInt(departure.price_minor);
  const fraction = minor % 100n;
  const money = new Intl.NumberFormat(locale.value, {
    style: 'currency',
    currency: departure.currency,
    minimumFractionDigits: fraction ? 2 : 0,
    maximumFractionDigits: fraction ? 2 : 0,
  });
  const digits = new Intl.NumberFormat(locale.value, { minimumIntegerDigits: 2, useGrouping: false });
  return money.formatToParts(minor / 100n).map(part => part.type === 'fraction' ? digits.format(fraction) : part.value).join('');
}

function chooseDeparture(id?: string) {
  return { path: route.path, query: { departure: id } };
}

function acceptTemplate(saved: OrganizationTemplate) {
  template.commit(saved);
}

function acceptDeparture(departure: OrganizationDeparture) {
  const items = departures.data.value?.items ?? [];
  if (!items.some(item => item.id === departure.id)) {
    departures.commit({
      items: [...items, departure].sort((a, b) => a.start_date.localeCompare(b.start_date) || a.end_date.localeCompare(b.end_date)),
    });
  }
  void router.push(chooseDeparture(departure.id));
}
</script>

<template>
  <WorkspacePage :data-scroll-pending="loading || undefined">
    <section :aria-label="t('organizations.departures')" class="organization-departures" :data-viewing-departure="viewingDeparture || undefined">
      <header class="organization-departures-header">
        <div class="organization-heading">
          <UiBackLink class="organization-back" :to="backPath">
            <PhArrowLeft aria-hidden="true" />{{ t('organizations.templates') }}
          </UiBackLink>
          <h1 class="workspace-page-title">{{ t('organizations.departures') }}</h1>
          <p v-if="template.data.value && !status" class="tk-muted">{{ template.data.value.title }}</p>
          <UiSkeleton v-else-if="template.loading.value" class="organization-title-skeleton" />
        </div>
        <div v-if="template.data.value && !status" class="organization-departures-actions">
          <UiButton @click="editing = true">{{ t('organizations.editTemplate') }}</UiButton>
          <UiButton variant="primary" @click="creating = true">{{ t('organizations.newDeparture') }}</UiButton>
        </div>
      </header>
      <SystemErrorState v-if="status" compact :status-code="status">
        <UiButton v-if="canRetryRead(status)" @click="retry">{{ t('catalog.retry') }}</UiButton>
      </SystemErrorState>
      <div v-else class="organization-departures-layout">
        <section :aria-label="t('organizations.dates')" class="organization-departures-list">
          <h2>{{ t('organizations.dates') }}</h2>
          <template v-if="departures.loading.value">
            <span class="tk-sr-only" role="status">{{ t('organizations.loading') }}</span>
            <UiSkeleton v-for="row in 3" :key="row" class="organization-departure-skeleton" />
          </template>
          <ul v-else-if="departures.data.value?.items.length">
            <li v-for="departure in departures.data.value.items" :key="departure.id">
              <NuxtLink
                :aria-current="departure.id === selected?.id ? 'true' : undefined"
                class="tk-button"
                :to="chooseDeparture(departure.id)"
              >
                <span class="organization-date-label">
                  <strong>{{ dates(departure.start_date, departure.end_date) }}</strong>
                  <span class="tk-muted">{{ t('organizations.draft') }} · {{ t('organizations.places', { count: departure.capacity }) }}</span>
                </span>
                <PhCaretRight aria-hidden="true" class="organization-date-caret" />
              </NuxtLink>
            </li>
          </ul>
          <UiEmptyState
            v-else
            :description="t('organizations.noDepartures')"
            illustration="trips"
            role="status"
          />
        </section>
        <section
          v-if="selected"
          :aria-label="t('organizations.departureDetails')"
          class="organization-departure-details"
        >
          <UiBackLink class="organization-back organization-departure-back" :to="chooseDeparture()">
            <PhArrowLeft aria-hidden="true" />{{ t('organizations.backToDates') }}
          </UiBackLink>
          <header>
            <h2>{{ dates(selected.start_date, selected.end_date) }}</h2>
            <UiStatus tone="muted">{{ t('organizations.draft') }}</UiStatus>
          </header>
          <dl class="organization-departure-facts">
            <div>
              <dt>{{ t('organizations.price') }}</dt>
              <dd>{{ price(selected) }}</dd>
            </div>
            <div>
              <dt>{{ t('organizations.occupied') }}</dt>
              <dd>{{ t('organizations.seatsTaken', { occupied: 0, capacity: selected.capacity }) }}</dd>
            </div>
          </dl>
          <p v-if="selected.sales_start_date" class="organization-sales-period tk-muted">
            <PhTicket aria-hidden="true" />
            {{ t('organizations.salesScheduled', { dates: dates(selected.sales_start_date, selected.sales_end_date) }) }}
          </p>
          <NuxtLink
            class="tk-button"
            :to="{ path: `/trips/${selected.id}`, query: { returnTo: router.resolve(chooseDeparture(selected.id)).fullPath } }"
          >{{ t('organizations.openDraft') }}</NuxtLink>
        </section>
      </div>
      <template v-if="template.data.value && !status">
        <OrganizationTemplateDialog
          v-model="editing"
          :organization-id="organizationId"
          :template="template.data.value"
          @access-lost="accessLost"
          @refresh="template.load"
          @saved="acceptTemplate"
        />
        <OrganizationDepartureDialog
          v-model="creating"
          :template="template.data.value"
          @access-lost="accessLost"
          @refresh="retry"
          @saved="acceptDeparture"
        />
      </template>
    </section>
  </WorkspacePage>
</template>

<style scoped>
.organization-departures { display: grid; align-content: start; min-block-size: 100%; }
.organization-departures-header { display: flex; justify-content: space-between; align-items: flex-end; flex-wrap: wrap; gap: var(--tk-space-3); padding: var(--tk-space-4); border-block-end: 1px solid var(--tk-line); }
.organization-heading { display: grid; justify-items: start; gap: var(--tk-space-2); }
.organization-back { display: inline-flex; align-items: center; gap: var(--tk-space-2); color: var(--tk-accent); font-weight: 650; text-decoration: none; }
.organization-departures h1, .organization-departures h2, .organization-departures p, .organization-departure-facts { margin: 0; overflow-wrap: anywhere; }
.organization-departures-actions { display: flex; flex-wrap: wrap; gap: var(--tk-space-2); }
.organization-departures-actions .tk-ui-button { inline-size: auto; }
.organization-title-skeleton { inline-size: min(60vw, 14rem); block-size: 1.25rem; }
.organization-departures-layout { display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1fr); align-content: start; }
.organization-departures-list, .organization-departure-details { display: grid; align-content: start; gap: var(--tk-space-3); min-inline-size: 0; padding: var(--tk-space-4); }
.organization-departures-list h2 { font-size: var(--tk-text-md); }
.organization-departures-list ul { display: grid; gap: var(--tk-space-2); margin: 0; padding: 0; list-style: none; }
.organization-departures-list .tk-button { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--tk-space-2); inline-size: 100%; text-align: start; text-decoration: none; overflow-wrap: anywhere; }
.organization-date-label { display: grid; gap: var(--tk-space-1); }
.organization-date-label .tk-muted { font-size: var(--tk-text-sm); font-weight: normal; }
.organization-date-caret, .organization-sales-period svg { color: var(--tk-accent); flex-shrink: 0; }
.organization-departures-list .tk-button[aria-current="true"] { border-color: var(--tk-accent); background: var(--tk-raised); }
.organization-departure-skeleton { block-size: 3.75rem; }
.organization-departure-details { border-inline-start: 1px solid var(--tk-line); }
.organization-departure-details header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--tk-space-2); }
.organization-departure-details > .tk-button { justify-self: start; text-decoration: none; }
.organization-sales-period { display: flex; align-items: center; gap: var(--tk-space-2); }
.organization-departure-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border: 1px solid var(--tk-line); border-radius: var(--tk-radius); background: var(--tk-raised); }
.organization-departure-facts > div { padding: var(--tk-space-3); }
.organization-departure-facts > div + div { border-inline-start: 1px solid var(--tk-line); }
.organization-departure-facts dt { color: var(--tk-muted); font-size: var(--tk-text-sm); }
.organization-departure-facts dd { margin: var(--tk-space-1) 0 0; font-weight: 700; }
.organization-departure-back { display: none; }
@media (max-width: 639px) {
  .organization-departures-layout { grid-template-columns: minmax(0, 1fr); }
  .organization-departures:not([data-viewing-departure]) .organization-departure-details,
  .organization-departures[data-viewing-departure] .organization-departures-list { display: none; }
  .organization-departure-details { border-inline-start: 0; }
  .organization-departure-back { display: inline-flex; justify-self: start; }
}
</style>
