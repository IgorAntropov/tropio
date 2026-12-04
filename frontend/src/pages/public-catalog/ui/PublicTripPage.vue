<script setup lang="ts">
import {
  TripCard,
  TripCloseButton,
  TripEquipmentList,
  TripTimeline,
} from '@fsd/entities/public-trip';
import { TripCompletionAction } from '@fsd/features/confirm-trip-completion';
import { OpenConversationButton } from '@fsd/features/open-conversation';
import { TripFavoriteButton } from '@fsd/features/trip-favorite';
import { TripParticipationAction } from '@fsd/features/trip-participation';
import { TripPurchasePanel } from '@fsd/features/trip-purchase';
import type { CheckoutStatus } from '@fsd/features/trip-purchase';
import { TripReviews } from '@fsd/features/trip-reviews';
import type {
  PublicTripDetail,
  PublicTripRouteScheme,
  PublicTripSummary,
} from '@fsd/shared/api';
import { isResourceId } from '@fsd/shared/api';
import type { WorkspaceMember } from '@fsd/shared/session';
import { workspaceMemberKey } from '@fsd/shared/session';
import {
  UiBackLink,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { catalogQuery } from '../model/use-catalog-screens';
import CatalogDetailSkeleton from './CatalogDetailSkeleton.vue';
import CatalogTimelineSkeleton from './CatalogTimelineSkeleton.vue';
import PublicReadIssue from './PublicReadIssue.vue';

const props = withDefaults(defineProps<{ tripId: string; trip: PublicTripDetail | null; scheme?: PublicTripRouteScheme | null; preview?: PublicTripSummary; status?: number; pending: boolean; mobile: boolean; favorite?: boolean; own: boolean; chatViewer?: string }>(), {
  chatViewer: undefined,
  scheme: null,
  preview: undefined,
  status: undefined,
  favorite: undefined,
});
const day = defineModel<number>('day', { required: true });
const segment = defineModel<string>('segment', { required: true });
const emit = defineEmits<{ close: []; showMap: []; retry: []; favorite: [saved: boolean]; order: [checkout: CheckoutStatus | null]; purchaseChanged: [] }>();
const { t } = useI18n();
const route = useRoute();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const panel = ref<HTMLElement>();
const card = computed(() => props.trip ?? props.preview);
const recoveredOrder = shallowRef<CheckoutStatus | null>(null);
const recoverOrder = computed(() => !!member.value && isResourceId(props.tripId) && [403, 404, 410].includes(props.status ?? 0));
const hasRecoveredOrder = computed(() => !!recoveredOrder.value && recoveredOrder.value.viewer_id === member.value?.id);

function receiveOrder(checkout: CheckoutStatus | null) {
  recoveredOrder.value = checkout;
  emit('order', checkout);
}
let focusTarget: HTMLElement | undefined;
function focusDetails() {
  if (!panel.value) {
    return;
  }
  const anchor = route.hash === '#participation' && Boolean(props.trip || recoverOrder.value);
  if (route.hash === '#participation' && !props.trip && (card.value || props.pending)) {
    return;
  }
  const target = panel.value.querySelector<HTMLElement>(anchor ? '#participation' : '.catalog-close-trip');
  if (!target || target === focusTarget) {
    return;
  }
  if (!focusTarget || document.activeElement === document.body) {
    target.focus({ preventScroll: !anchor });
  }
  focusTarget = target;
}
onMounted(focusDetails);
watch(() => [props.trip?.trip_id, props.pending, props.status, route.hash], focusDetails, { flush: 'post' });
</script>

<template>
  <section :aria-label="card?.title ?? t('catalog.short')" class="catalog-expanded" :class="{ 'catalog-expanded-unavailable': status && status !== 200 }">
    <div
      ref="panel"
      class="catalog-expanded-card"
      :data-scroll-pending="pending || undefined"
      data-scroll-region="catalog-detail"
    >
      <span v-if="pending && !trip" class="tk-sr-only" role="status">{{ t('catalog.loadingTrip') }}</span>
      <TripCard
        v-if="card"
        :class="{ 'catalog-paid-checkout': !!trip?.paid_offer && !own }"
        expanded
        :show-map-action="mobile && !!trip"
        :trip="card"
        @close="emit('close')"
        @locate="emit('showMap')"
      >
        <template v-if="trip && favorite !== undefined && !own" #favorite>
          <TripFavoriteButton
            :key="trip.trip_id"
            :saved="favorite"
            :title="trip.title"
            :trip-id="trip.trip_id"
            @changed="emit('favorite', $event)"
          />
        </template>
        <template #participation>
          <div v-if="trip" class="catalog-personal-actions">
            <TripPurchasePanel
              v-if="trip.paid_offer && !own"
              :offer="trip.paid_offer"
              :trip-id="trip.trip_id"
              @changed="emit('purchaseChanged')"
              @order="receiveOrder"
            />
            <TripParticipationAction v-else :trip="trip" />
            <TripCompletionAction v-if="!trip.organization_id && trip.lifecycle === 'completed'" :trip-id="trip.trip_id" />
            <OpenConversationButton
              v-if="chatViewer"
              kind="trip"
              :target-id="trip.trip_id"
              :viewer-id="chatViewer"
            />
            <NuxtLink v-if="own" class="tk-button" :to="{ path: '/trips/' + trip.trip_id, hash: '#members' }">{{ t('accountTrips.manageRoster') }}</NuxtLink>
          </div>
          <UiSkeleton v-else class="catalog-participation-skeleton" />
        </template>
        <template #timeline>
          <TripTimeline
            v-if="trip"
            v-model:day="day"
            v-model:segment="segment"
            :scheme="scheme"
            :trip="trip"
          />
          <CatalogTimelineSkeleton v-else :days="card.day_count" />
          <TripEquipmentList v-if="trip" :items="trip.equipment" />
          <TripReviews
            v-if="!trip?.organization_id && trip?.lifecycle === 'completed'"
            :key="trip.trip_id"
            :title="trip.title"
            :trip-id="trip.trip_id"
          />
        </template>
      </TripCard>
      <CatalogDetailSkeleton v-else-if="!status || status === 200" @close="emit('close')" />
      <div v-else class="catalog-detail-issue">
        <TripCloseButton @click="emit('close')" />
        <div
          v-if="recoverOrder"
          id="participation"
          class="catalog-order-recovery"
          tabindex="-1"
        >
          <TripPurchasePanel :trip-id="tripId" @changed="emit('purchaseChanged')" @order="receiveOrder" />
        </div>
        <PublicReadIssue
          v-if="!recoverOrder || !hasRecoveredOrder"
          detail
          :pending="pending"
          :status="status"
          @retry="emit('retry')"
        >
          <template #returnToCatalog>
            <UiBackLink class="tk-button" :to="{ path: '/catalog', query: catalogQuery(route.query) }">{{ t('catalog.open') }}</UiBackLink>
          </template>
        </PublicReadIssue>
      </div>
    </div>
  </section>
</template>

<style scoped>
.catalog-personal-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--tk-space-2); }
.catalog-paid-checkout :deep(.catalog-card-actions) { display: grid; grid-template-columns: minmax(0, 1fr); }
.catalog-paid-checkout :deep(.catalog-participation) { margin-inline-start: 0; }
.catalog-order-recovery:has(> section) { padding: var(--tk-space-4); }
.catalog-participation-skeleton { inline-size: 9rem; max-inline-size: 100%; block-size: var(--tk-target); }
</style>
