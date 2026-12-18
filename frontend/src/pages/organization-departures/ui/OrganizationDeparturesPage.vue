<script setup lang="ts">
import {
  PhArrowLeft,
  PhCalendarMinus,
  PhCalendarPlus,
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
  DepartureChangeResult,
  OrganizationDeparture,
  OrganizationTemplate,
} from '@fsd/shared/api';
import { formatCalendarPeriod } from '@fsd/shared/i18n/format-calendar-period';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiBackLink,
  UiButton,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page';
import {
  clearChangeAttempts,
  readChangeAttempt,
} from '../model/change-attempt';
import type { DepartureChangeAction } from '../model/change-attempt';
import { useOrganizationRead } from '../model/read';
import { clearStoredAttempts } from '../model/series';
import { organizationsPath } from '../paths';
import OrganizationDepartureChangeDialog from './OrganizationDepartureChangeDialog.vue';
import OrganizationDepartureDialog from './OrganizationDepartureDialog.vue';
import OrganizationDeparturePriceDialog from './OrganizationDeparturePriceDialog.vue';
import OrganizationSeriesDialog from './OrganizationSeriesDialog.vue';
import OrganizationTemplateDialog from './OrganizationTemplateDialog.vue';
import '@fsd/shared/ui/kit/kit.css';

const props = defineProps<{ organizationId: string; templateId: string }>();
const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const editing = ref(false);
const creating = ref(false);
const priceOpen = ref(false);
const priceDepartureId = ref<string>();
const seriesOpen = ref(false);
const seriesSourceId = ref<string>();
const changeOpen = ref(false);
const changeDepartureId = ref<string>();
const changeAction = ref<DepartureChangeAction>('reschedule');
const attemptsVersion = ref(0);
const departureHeading = ref<HTMLElement>();
const localDepartureResults = new WeakSet<OrganizationDeparture>();
const scope = () => `${props.organizationId}:${props.templateId}`;
const template = useOrganizationRead(scope, (_, signal) =>
  organizationsApi.template(props.organizationId, props.templateId, signal));
const departures = useOrganizationRead(scope, (_, signal) =>
  organizationsApi.departures(props.organizationId, props.templateId, signal));
const loading = computed(() => template.loading.value || departures.loading.value);
const status = computed(() => template.status.value ?? departures.status.value);
const activeId = computed(() => typeof route.query.departure === 'string' ? route.query.departure : undefined);
const calendarItems = computed(() => (departures.data.value?.items ?? []).toSorted((a, b) => {
  const first = calendarEntry(a);
  const second = calendarEntry(b);
  return first.start_date.localeCompare(second.start_date) || first.end_date.localeCompare(second.end_date);
}));
const seriesSource = computed(() => departures.data.value?.items.find(item => item.id === seriesSourceId.value));
const priceDeparture = computed(() => departures.data.value?.items.find(item => item.id === priceDepartureId.value));
const selected = computed(() => calendarItems.value.find(item => item.id === activeId.value) ?? calendarItems.value[0]);
const changeNeedsRefresh = computed(() => selected.value !== undefined && localDepartureResults.has(selected.value));
const changeDeparture = computed(() => calendarItems.value.find(item => item.id === changeDepartureId.value));
const selectedAttempt = computed(() => {
  if (!import.meta.client || !attemptsVersion.value || !selected.value || !member.value?.id) {
    return undefined;
  }
  return readChangeAttempt(member.value.id, selected.value);
});
const selectedDates = computed(() => selected.value && calendarEntry(selected.value));
const unpublishedChanges = computed(() => {
  const draft = selected.value;
  const current = draft?.active_publication;
  return !!draft && !!current && (draft.start_date !== current.start_date || draft.end_date !== current.end_date || draft.capacity !== current.capacity);
});
const plural = computed(() => new Intl.PluralRules(locale.value));
const viewingDeparture = computed(() => !!activeId.value && selected.value?.id === activeId.value);
const backPath = computed(() => ({ path: organizationsPath, query: { organization: props.organizationId } }));

function closeDialogs() {
  editing.value = false;
  creating.value = false;
  priceOpen.value = false;
  priceDepartureId.value = undefined;
  seriesOpen.value = false;
  seriesSourceId.value = undefined;
  changeOpen.value = false;
  changeDepartureId.value = undefined;
}

watch(status, (problem) => {
  if (problem && [401, 403, 404].includes(problem)) {
    if (member.value?.id) {
      clearStoredAttempts(member.value.id, props.organizationId, props.templateId);
      clearChangeAttempts(member.value.id, props.organizationId, props.templateId);
      attemptsVersion.value++;
    }
    closeDialogs();
  }
});
watch([scope, () => member.value?.id], ([, viewer], [, previous]) => {
  if (previous && viewer !== previous) {
    clearStoredAttempts(previous);
    clearChangeAttempts(previous);
  }
  closeDialogs();
}, { flush: 'sync' });
onMounted(() => attemptsVersion.value++);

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

function calendarEntry(departure: OrganizationDeparture) {
  return departure.active_publication ?? departure;
}

function calendarDates(departure: OrganizationDeparture) {
  const entry = calendarEntry(departure);
  return dates(entry.start_date, entry.end_date);
}

function places(departure: OrganizationDeparture) {
  const count = calendarEntry(departure).capacity;
  return t('organizations.places.' + plural.value.select(count), { count });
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

function openSeries(departure: OrganizationDeparture) {
  seriesSourceId.value = departure.id;
  seriesOpen.value = true;
}

function editPrice(departure: OrganizationDeparture) {
  priceDepartureId.value = departure.id;
  priceOpen.value = true;
}

function displayStatus(departure: OrganizationDeparture) {
  return t(departure.lifecycle === 'cancelled'
    ? 'organizations.change.cancelledStatus'
    : departure.status === 'published' ? 'organizations.published' : 'organizations.draft');
}

function openChange(departure: OrganizationDeparture, action: DepartureChangeAction) {
  changeDepartureId.value = departure.id;
  changeAction.value = action;
  changeOpen.value = true;
}

function restoreDepartureFocus() {
  if (document.activeElement === document.body) {
    departureHeading.value?.focus();
  }
}

function acceptTemplate(saved: OrganizationTemplate) {
  template.commit(saved);
}

function receiveDeparture(departure: OrganizationDeparture) {
  const items = departures.data.value?.items ?? [];
  departures.commit({
    items: [...items.filter(item => item.id !== departure.id), departure],
  });
}

function acceptDeparture(departure: OrganizationDeparture) {
  receiveDeparture(departure);
  void router.push(chooseDeparture(departure.id));
}

function receiveChange(result: DepartureChangeResult) {
  const current = calendarItems.value.find(departure => departure.id === result.departure_id);
  if (!current) {
    return;
  }
  const { start_date, end_date, lifecycle } = result;
  const updated: OrganizationDeparture = {
    ...current,
    lifecycle,
    available_actions: [],
    active_publication: { start_date, end_date, capacity: calendarEntry(current).capacity },
  };
  if (result.action === 'reschedule') {
    updated.start_date = start_date;
    updated.end_date = end_date;
    updated.trip_revision_id = result.trip_revision_id;
    updated.active_publication_id = result.publication_id;
  }
  else {
    updated.pending_applications = 0;
  }
  localDepartureResults.add(updated);
  receiveDeparture(updated);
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
          <ul v-else-if="calendarItems.length">
            <li v-for="departure in calendarItems" :key="departure.id">
              <NuxtLink
                :aria-current="departure.id === selected?.id ? 'true' : undefined"
                class="tk-button"
                :to="chooseDeparture(departure.id)"
              >
                <span class="organization-date-label">
                  <strong>{{ calendarDates(departure) }}</strong>
                  <span class="tk-muted">{{ displayStatus(departure) }}<template v-if="departure.lifecycle !== 'cancelled'"> · {{ places(departure) }}</template></span>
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
          v-if="selected && selectedDates"
          :aria-label="t('organizations.departureDetails')"
          class="organization-departure-details"
        >
          <UiBackLink class="organization-back organization-departure-back" :to="chooseDeparture()">
            <PhArrowLeft aria-hidden="true" />{{ t('organizations.backToDates') }}
          </UiBackLink>
          <header>
            <h2 ref="departureHeading" tabindex="-1">{{ dates(selectedDates.start_date, selectedDates.end_date) }}</h2>
            <UiStatus :tone="selected.lifecycle === 'cancelled' ? 'danger' : selected.status === 'published' ? 'success' : 'muted'">{{ displayStatus(selected) }}</UiStatus>
          </header>
          <dl class="organization-departure-facts">
            <div>
              <dt>{{ t('organizations.price') }}</dt>
              <dd>{{ price(selected) }}</dd>
            </div>
            <div>
              <dt>{{ t('organizations.occupied') }}</dt>
              <dd>{{ t('organizations.seatsTaken', { occupied: selected.occupied_slots, capacity: selectedDates.capacity }) }}</dd>
            </div>
          </dl>
          <p v-if="selected.sales_start_date" class="organization-sales-period tk-muted">
            <PhTicket aria-hidden="true" />
            {{ t('organizations.salesScheduled', { dates: dates(selected.sales_start_date, selected.sales_end_date) }) }}
          </p>
          <p v-if="unpublishedChanges" class="tk-muted">{{ t('organizations.unpublishedCalendarChanges') }}</p>
          <div class="organization-departure-tools">
            <NuxtLink
              class="tk-button tk-button-primary"
              :to="{ path: `/trips/${selected.id}`, query: { returnTo: router.resolve(chooseDeparture(selected.id)).fullPath } }"
            >{{ t(selected.status === 'published' ? 'organizations.openDeparture' : 'organizations.openDraft') }}</NuxtLink>
            <UiButton v-if="selected.price_editable" @click="editPrice(selected)">{{ t('organizations.editPrice') }}</UiButton>
            <UiButton @click="openSeries(selected)">
              <template #leading><PhCalendarPlus aria-hidden="true" /></template>{{ t('organizations.seriesTitle') }}
            </UiButton>
            <UiButton v-if="selectedAttempt" @click="openChange(selected, selectedAttempt.action)">{{ t('organizations.change.checkResult') }}</UiButton>
            <UiButton v-else-if="changeNeedsRefresh" @click="departures.load">{{ t('organizations.change.refreshDeparture') }}</UiButton>
            <template v-else>
              <UiButton v-if="selected.available_actions?.includes('reschedule')" @click="openChange(selected, 'reschedule')">{{ t('organizations.change.moveAction') }}</UiButton>
              <UiButton v-if="selected.available_actions?.includes('cancel')" @click="openChange(selected, 'cancel')">
                <template #leading><PhCalendarMinus aria-hidden="true" /></template>{{ t('organizations.change.cancelAction') }}
              </UiButton>
            </template>
          </div>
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
        <OrganizationDeparturePriceDialog
          v-if="priceDeparture"
          v-model="priceOpen"
          :departure="priceDeparture"
          @access-lost="accessLost"
          @refresh="departures.load"
          @saved="receiveDeparture"
        />
        <OrganizationSeriesDialog
          v-if="seriesSource"
          v-model="seriesOpen"
          :price="price(seriesSource)"
          :source="seriesSource"
          :template-title="template.data.value.title"
          @access-lost="accessLost"
          @refresh="retry"
        />
        <OrganizationDepartureChangeDialog
          v-if="changeDeparture"
          :key="changeDeparture.id"
          v-model="changeOpen"
          :action="changeAction"
          :departure="changeDeparture"
          :template-title="template.data.value.title"
          :viewer="member?.id"
          @access-lost="accessLost"
          @attempt-changed="attemptsVersion++"
          @changed="receiveChange"
          @closed="restoreDepartureFocus"
          @refresh="departures.load"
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
.organization-departure-details { container-type: inline-size; border-inline-start: 1px solid var(--tk-line); }
.organization-departure-details header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--tk-space-2); }
.organization-departure-tools { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--tk-space-2); }
.organization-departure-tools > .tk-button { inline-size: 100%; text-align: center; text-decoration: none; text-wrap: balance; }
.organization-departure-tools > .tk-ui-button { --tk-control-padding: var(--tk-space-2); }
.organization-departure-tools > a, .organization-departure-tools > button:only-of-type { grid-column: 1 / -1; }
.organization-sales-period { display: flex; align-items: center; gap: var(--tk-space-2); }
.organization-departure-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); border: 1px solid var(--tk-line); border-radius: var(--tk-radius); background: var(--tk-raised); }
.organization-departure-facts > div { padding: var(--tk-space-3); }
.organization-departure-facts > div + div { border-inline-start: 1px solid var(--tk-line); }
.organization-departure-facts dt { color: var(--tk-muted); font-size: var(--tk-text-sm); }
.organization-departure-facts dd { margin: var(--tk-space-1) 0 0; font-weight: 700; }
.organization-departure-back { display: none; }
@container (min-width: 33rem) {
  .organization-departure-tools { display: flex; flex-wrap: wrap; }
  .organization-departure-tools > .tk-button { flex: 1 0 auto; inline-size: auto; max-inline-size: 100%; }
  .organization-departure-tools > a { flex-grow: 2; }
}
@media (max-width: 639px) {
  .organization-departures-layout { grid-template-columns: minmax(0, 1fr); }
  .organization-departures:not([data-viewing-departure]) .organization-departure-details,
  .organization-departures[data-viewing-departure] .organization-departures-list { display: none; }
  .organization-departure-details { border-inline-start: 0; }
  .organization-departure-back { display: inline-flex; justify-self: start; }
}
</style>
