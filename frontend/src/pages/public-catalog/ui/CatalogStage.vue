<script setup lang="ts">
import {
  TripCard,
  useTripRoute,
  useTripViewport,
} from '@fsd/entities/public-trip';
import { TripFavoriteButton } from '@fsd/features/trip-favorite';
import {
  provideTripParticipation,
  TripParticipationAction,
} from '@fsd/features/trip-participation';
import { TripPurchaseOfferAction } from '@fsd/features/trip-purchase';
import type { CheckoutStatus } from '@fsd/features/trip-purchase';
import { RouteMap } from '@fsd/shared/map';
import type {
  MapSelection,
  MapViewport,
} from '@fsd/shared/map';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiScrollPagination,
  UiSegmented,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import type { useCatalogData } from '../model/use-catalog-data';
import { useCatalogExpansion } from '../model/use-catalog-expansion';
import { catalogQuery } from '../model/use-catalog-screens';
import CatalogListSkeleton from './CatalogListSkeleton.vue';
import PublicReadIssue from './PublicReadIssue.vue';
import PublicTripPageView from './PublicTripPage.vue';

const props = defineProps<{ catalog: ReturnType<typeof useCatalogData> }>();
const emit = defineEmits<{ reset: [] }>();
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const nuxt = useNuxtApp();
const config = useRuntimeConfig().public;
const {
  expandedId, expandedTrip, routeView, detailStatus, routeReadFailed, retryDetail, catalogVisited, filters, screens, showNearbyNotice, filterKey, detail,
  results, listLoading, refresh, pending, status, loadingNext, nextError, more,
} = props.catalog;
const hasSearch = computed(() => Boolean(filters.value.q));
const hasFilters = computed(() => showNearbyNotice.value || Object.keys(filters.value).some(key => key !== 'q'));
const filtered = computed(() => hasSearch.value || hasFilters.value);
const emptyResetLabel = computed(() => {
  if (!hasSearch.value) {
    return 'catalog.reset';
  }
  return hasFilters.value ? 'catalog.resetSearchAndFilters' : 'catalog.clearSearch';
});
const { mobile, mode, routeMap, dayNumber, open: openScreen, back } = screens;
const viewOptions = [{ value: 'map', label: t('catalog.map') }, { value: 'list', label: t('catalog.list') }];
const selected = ref('');
const focus = ref<{ kind: 'point'; id: string; request: number } | null>(null);
const board = ref<HTMLElement>();
const sidebar = ref<HTMLElement>();
const list = computed(() => mode.value === 'list' ? board.value : sidebar.value);
const mapElement = ref<HTMLElement>();
const mapReady = ref(false);
const flyFromCatalog = ref(false);
const detailLeaving = ref(false);
const { stage, remember, close: closeDetail, animate, restore, forgetLink } = useCatalogExpansion(expandedId, selected, list, mobile, back);
function enterDetail(element: Element, done: () => void) {
  detailLeaving.value = false;
  animate(element, done, true);
}
function leaveDetail(element: Element, done: () => void) {
  detailLeaving.value = true;
  animate(element, done, false);
}
function afterLeave() {
  detailLeaving.value = false;
  void restore();
}
const viewportTrip = computed(() => routeView.value?.mode === 'viewport' ? routeView.value.trip : null);
const legacy = useTripRoute(expandedTrip);
const { day, segment, pois } = legacy;
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const sessionKey = computed(() => member.value?.id);
const purchaseOrders = shallowRef(new Map<string, CheckoutStatus>());

watch(sessionKey, () => {
  purchaseOrders.value = new Map();
}, { flush: 'sync' });

function receivePurchase(tripId: string, checkout: CheckoutStatus | null) {
  if (checkout && checkout.viewer_id !== sessionKey.value) {
    return;
  }
  const previous = purchaseOrders.value.get(tripId);
  const next = new Map(purchaseOrders.value);
  if (checkout) {
    next.set(tripId, checkout);
  }
  else {
    next.delete(tripId);
  }
  purchaseOrders.value = next;
  if (checkout?.participation === 'confirmed' && previous?.participation !== 'confirmed') {
    void nuxt.hooks.callHook('catalog:participation:refresh', tripId);
  }
}

function openPurchase(tripId: string) {
  void router.push({ path: '/catalog/' + tripId, query: catalogQuery(route.query), hash: '#participation' });
}

function refreshPurchase() {
  detail.refresh();
  if (catalogVisited.value) {
    refresh();
  }
}

const detailUnavailable = computed(() => Boolean(detailStatus.value && detailStatus.value !== 200));
const routeScreen = computed(() => routeMap.value && !detailUnavailable.value);
const viewport = useTripViewport({
  trip: viewportTrip,
  day,
  segment,
  mapVisible: computed(() => !mobile.value || routeScreen.value),
  schemeVisible: computed(() => !routeScreen.value),
  fail: routeReadFailed,
  sessionKey,
});
const routePoints = computed(() => viewportTrip.value ? viewport.points.value : legacy.points.value);
const tracks = computed(() => viewportTrip.value ? viewport.tracks.value : legacy.tracks.value);
const hasGeometry = computed(() => viewportTrip.value ? viewport.hasGeometry.value : tracks.value.length > 0);
const selection = computed(() => viewportTrip.value ? viewport.selection.value : legacy.selection.value);
const routeFocus = computed(() => viewportTrip.value ? viewport.focus.value : legacy.focus.value);
const schemeSegment = computed({
  get: () => segment.value,
  set: id => viewport.selectFromScheme(id),
});
const mapRouteFocus = computed(() => {
  const target = routeFocus.value;
  return routeMap.value && target ? { ...target } : target;
});
const displayedDay = computed(() => {
  const days = expandedTrip.value?.days;
  return days?.find(item => item.position === dayNumber.value) ?? days?.[0];
});
watch([() => expandedTrip.value?.publication_id, sessionKey], () => {
  day.value = routeScreen.value ? displayedDay.value?.position ?? 0 : 0;
  segment.value = '';
}, { flush: 'sync' });
watch([routeMap, displayedDay, () => expandedTrip.value?.publication_id], () => {
  if (routeMap.value && displayedDay.value) {
    if (day.value !== displayedDay.value.position || selection.value?.kind === 'poi') {
      segment.value = '';
    }
    day.value = displayedDay.value.position;
  }
}, { immediate: true });
const routeTitle = ref<HTMLButtonElement>();
const routePendingDescription = useId();
const legendInset = ref<number>();
const routeBottomInset = ref<number>();
watch([routeTitle, mapReady, mapElement], ([button, ready, element], _previous, onCleanup) => {
  legendInset.value = undefined;
  routeBottomInset.value = undefined;
  if (!button || !ready || !element) {
    return;
  }
  const controls = element.querySelectorAll<HTMLElement>('.maplibregl-ctrl-bottom-left > .maplibregl-ctrl, .maplibregl-ctrl-bottom-right > .maplibregl-ctrl');
  const measure = () => {
    const bottom = element.getBoundingClientRect().bottom;
    legendInset.value = Math.ceil(Math.max(0, ...Array.from(controls, control => bottom - control.getBoundingClientRect().top)));
    routeBottomInset.value = Math.ceil(bottom - button.getBoundingClientRect().top);
  };
  const observer = new ResizeObserver(measure);
  controls.forEach(control => observer.observe(control));
  observer.observe(element);
  observer.observe(button);
  if (button.parentElement) {
    observer.observe(button.parentElement);
  }
  measure();
  onCleanup(() => observer.disconnect());
}, { flush: 'post' });
const preview = computed(() => detail.pending.value && !detailStatus.value
  ? results.value?.items.find(item => item.trip_id === expandedId.value)
  : undefined);
const { viewer, checked, saved, owned, joined, changeFavorite } = provideTripParticipation(
  () => expandedId.value ? (expandedTrip.value ? [expandedTrip.value.trip_id] : []) : results.value?.items.map(item => item.trip_id) ?? [],
  () => {
    if (expandedId.value) {
      detail.refresh();
    }
    if (catalogVisited.value) {
      refresh();
    }
  },
);
function personalActionsReady(tripId: string) {
  return Boolean(viewer.value && viewer.value === member.value?.id && checked.value.has(tripId));
}

watch(expandedId, (id, previous) => {
  if (id) {
    flyFromCatalog.value = !previous && catalogVisited.value && mode.value === 'map' && mapReady.value;
    selected.value = id;
  }
});
watch(detailStatus, (code) => {
  if (code && [403, 404, 410].includes(code)) {
    if (selected.value === expandedId.value) {
      selected.value = '';
    }
    if (focus.value?.id === expandedId.value) {
      focus.value = null;
    }
    forgetLink();
  }
});
watch(filterKey, () => {
  selected.value = '';
});
const points = computed(() => (results.value?.items ?? []).map(trip => ({ id: trip.trip_id, label: trip.title, position: trip.start })));
const current = computed(() => results.value?.items.find(item => item.trip_id === selected.value) ?? results.value?.items[0]);
const mapVisible = computed(() => expandedId.value
  ? !detailUnavailable.value && (!mobile.value || routeScreen.value)
  : (!mobile.value && detailLeaving.value) || (mode.value === 'map' && (listLoading.value || !!current.value)));
const routeName = computed(() => (expandedTrip.value ?? preview.value)?.title);
const routeDay = computed(() => displayedDay.value?.position ?? dayNumber.value);
function showRoute(id: string) {
  const position = day.value || expandedTrip.value?.days[0]?.position || 1;
  void openScreen(id, position);
}
watch(routeScreen, async (shown) => {
  if (shown) {
    await nextTick();
    routeTitle.value?.focus({ preventScroll: true });
  }
});
watch(expandedId, (id, previous) => {
  if (!id && previous && mobile.value) {
    void restore();
  }
});
const mapFlight = computed(() => {
  if (!expandedId.value) {
    return null;
  }
  const trip = expandedTrip.value ?? preview.value;
  const start = displayedDay.value && 'route_id' in displayedDay.value ? displayedDay.value.start : undefined;
  const position = routeScreen.value ? (start ? { lon: start[0], lat: start[1] } : routePoints.value[0]?.position ?? trip?.start) : trip?.start;
  const marker = trip && position ? { id: trip.trip_id, label: trip.title, position } : undefined;
  const id = routeScreen.value ? expandedId.value + ':day:' + routeDay.value : expandedId.value;
  return {
    id,
    marker,
    publicationId: expandedTrip.value?.publication_id,
    ready: !!expandedTrip.value,
    animate: flyFromCatalog.value,
    bottomInset: routeScreen.value ? routeBottomInset.value : undefined,
  };
});
const mapSelection = computed<MapSelection | null>(() => expandedId.value ? selection.value : current.value ? { kind: 'point', id: current.value.trip_id } : null);
const mapRouteKey = computed(() => expandedId.value ? expandedId.value + ':' + (expandedTrip.value?.publication_id ?? '') + ':' + day.value : filterKey.value);
function observeViewport(frame: MapViewport, key?: string) {
  if (key === mapRouteKey.value) {
    viewport.observe(frame);
  }
}
function resetRouteCamera(fitRoute: () => void) {
  viewport.showOverview();
  fitRoute();
}
function selectMapItem(item: MapSelection) {
  if (!expandedId.value && mobile.value) {
    selected.value = item.id;
    forgetLink();
    void openScreen(item.id, 1);
  }
  else if (!expandedId.value) {
    selectMarker(item.id);
  }
  else if (item.kind !== 'point' || item.id !== expandedId.value) {
    if (viewportTrip.value) {
      viewport.select(item);
    }
    else {
      legacy.select(item);
    }
  }
}
function selectMarker(id: string) {
  selected.value = id;
  const row = list.value?.querySelector<HTMLElement>(`[data-trip="${CSS.escape(id)}"]`);
  if (list.value && row) {
    list.value.scrollTop += row.getBoundingClientRect().top - list.value.getBoundingClientRect().top - 12;
  }
}
async function focusMarker(id: string) {
  if (mobile.value) {
    await openScreen(id, 1);
    return;
  }
  selectMarker(id);
  mapElement.value?.scrollIntoView({ block: 'nearest' });
  focus.value = { kind: 'point', id, request: (focus.value?.request ?? 0) + 1 };
}
</script>

<template>
  <div
    ref="stage"
    class="catalog-stage"
    :class="{ 'catalog-stage-detail': !!expandedId, 'catalog-stage-route': routeScreen }"
    data-map-frame
  >
    <div
      v-if="catalogVisited"
      ref="board"
      class="catalog-board"
      :data-scroll-pending="pending || undefined"
      :data-scroll-region="mode === 'list' ? 'catalog-list' : undefined"
      :inert="!!expandedId || detailLeaving"
      @click.capture="remember"
    >
      <div class="catalog-view" data-map-overlay><UiSegmented
        v-model="mode"
        :glass="mode === 'map'"
        :label="t('catalog.view')"
        :options="viewOptions"
      /></div>
      <p v-if="showNearbyNotice && mode === 'list'" class="catalog-location">{{ t('catalog.nearbyActive') }}</p>
      <span v-if="!mobile || mode === 'list'" class="tk-sr-only" role="status">{{ listLoading ? t('catalog.loading') : '' }}</span>
      <template v-if="listLoading || results?.items.length || results?.next_cursor">
        <aside
          ref="sidebar"
          :aria-busy="listLoading"
          :aria-label="t('catalog.list')"
          class="catalog-results"
          :data-scroll-region="mode === 'list' ? undefined : 'catalog-list'"
        >
          <CatalogListSkeleton v-if="listLoading" />
          <div v-else-if="results" class="catalog-rows">
            <div
              v-for="trip in results.items"
              :key="trip.trip_id"
              class="catalog-row"
              :data-scroll-anchor="trip.trip_id"
              :data-trip="trip.trip_id"
            >
              <TripCard
                :active="mode === 'map' && current?.trip_id === trip.trip_id"
                :link-query="route.query"
                :short-map-label="mobile"
                :trip="trip"
                @locate="focusMarker"
              >
                <template v-if="personalActionsReady(trip.trip_id) && !owned.has(trip.trip_id)" #favorite>
                  <TripFavoriteButton
                    :saved="saved.has(trip.trip_id)"
                    :title="trip.title"
                    :trip-id="trip.trip_id"
                    @changed="changeFavorite(trip.trip_id, $event)"
                  />
                </template>
                <template #participation>
                  <TripPurchaseOfferAction
                    v-if="trip.paid_offer"
                    :checkout="purchaseOrders.get(trip.trip_id)"
                    :offer="trip.paid_offer"
                    :own="owned.has(trip.trip_id)"
                    @open="openPurchase(trip.trip_id)"
                  />
                  <TripParticipationAction v-else :short-apply-label="mobile" :trip="trip" />
                </template>
              </TripCard>
            </div>
          </div>
          <SystemErrorState
            v-if="nextError"
            class="catalog-more"
            compact
            :description="t('accountTrips.unavailableHint')"
            :status-code="nextError"
            :title="t('accountTrips.moreError')"
          >
            <button class="tk-button" type="button" @click="more">{{ t('catalog.retry') }}</button>
          </SystemErrorState>
          <UiScrollPagination
            v-else-if="results?.next_cursor"
            class="catalog-more"
            :cursor="results.next_cursor"
            :loading="loadingNext"
            :paused="pending || !!expandedId || detailLeaving || (mobile && mode !== 'list')"
            :root="list"
            @more="more"
          />
        </aside>
      </template>
      <UiEmptyState
        v-else-if="results && status === 200"
        class="catalog-empty"
        :description="t(filtered ? 'catalog.emptyFilters' : 'catalog.emptyHint')"
        :illustration="filtered ? 'search' : 'catalog'"
        :title="t(filtered ? 'catalog.noMatches' : 'catalog.empty')"
      >
        <template v-if="filtered" #default>
          <button class="tk-button" type="button" @click="emit('reset')">{{ t(emptyResetLabel) }}</button>
        </template>
      </UiEmptyState>
      <PublicReadIssue
        v-else
        :pending="pending"
        :status="status"
        @retry="refresh"
      />
    </div>
    <div
      v-if="mapReady || mapVisible"
      v-show="mapVisible"
      ref="mapElement"
      class="catalog-map"
      :class="{ 'catalog-expanded-map': !!expandedId || detailLeaving }"
    >
      <RouteMap
        :bounds="viewport.bounds.value"
        cluster-points
        :focus="expandedId ? mapRouteFocus : focus"
        :keep-camera="viewport.keepCamera.value"
        :layered-points="!!viewportTrip"
        :loading-view="expandedId ? 'surface' : 'mosaic'"
        :points="expandedId ? routePoints : points"
        :pois="routeScreen ? [] : pois"
        :report-viewport="!!viewportTrip && mapVisible"
        :route-key="mapRouteKey"
        :selected-track="viewport.selectedTrack.value"
        :selection="mapSelection"
        :style="routeBottomInset === undefined ? undefined : { '--route-fit-bottom': routeBottomInset + 22 + 'px' }"
        :style-url="config.routeMapStyle"
        :tracks="tracks"
        :trip-flight="mapFlight"
        trip-markers
        :unavailable-text="t(expandedId ? 'catalog.detailMapUnavailable' : 'catalog.mapUnavailable')"
        @ready="mapReady = true"
        @select="selectMapItem"
        @viewport="observeViewport"
      >
        <template #tools="{ fitRoute, ready }">
          <button
            v-if="viewportTrip && ready && viewport.bounds.value"
            :aria-label="t('catalog.fitRoute')"
            class="tk-button tk-icon-button catalog-fit-route"
            data-map-overlay
            :title="t('catalog.fitRoute')"
            type="button"
            @click="resetRouteCamera(fitRoute)"
          ><UiIcon name="fit" /></button>
        </template>
      </RouteMap>
      <p v-if="mobile && !expandedId && mapReady && listLoading" class="catalog-map-results-loading" role="status">{{ t('catalog.loading') }}</p>
    </div>
    <nav
      v-if="routeScreen"
      :aria-label="t('catalog.routeScheme')"
      class="catalog-route-nav"
      :style="{ '--catalog-legend-inset': legendInset === undefined ? undefined : legendInset + 'px' }"
    >
      <button
        :aria-label="t('catalog.back')"
        class="tk-button tk-icon-button catalog-route-back"
        data-map-overlay
        type="button"
        @click="closeDetail"
      >
        <svg
          aria-hidden="true"
          fill="none"
          height="20"
          stroke="currentColor"
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="1.8"
          viewBox="0 0 24 24"
          width="20"
        ><path d="m14 6-6 6 6 6" /></svg>
      </button>
      <span
        v-if="!expandedTrip"
        :id="routePendingDescription"
        class="tk-sr-only"
        role="status"
      >{{ t('catalog.loadingTrip') }}</span>
      <UiEmptyState
        v-if="expandedTrip && !hasGeometry"
        class="catalog-route-empty"
        :description="t('catalog.noRouteGeometry')"
        illustration="route"
        role="status"
        size="inline"
      />
      <button
        ref="routeTitle"
        :aria-describedby="!expandedTrip ? routePendingDescription : undefined"
        :aria-label="routeName ? t('catalog.routeDayTitle', { title: routeName, day: routeDay }) : t('catalog.routeTimeline')"
        class="tk-button catalog-route-title"
        data-map-overlay
        type="button"
        @click="openScreen(expandedId)"
      >
        <span v-if="routeName" class="catalog-route-name">{{ routeName }}</span>
        <UiSkeleton v-else class="catalog-route-name-skeleton" />
        <span v-if="routeName" class="catalog-route-day">· {{ t('catalog.day', { day: routeDay }) }}</span>
      </button>
    </nav>
    <Transition
      :css="false"
      @after-leave="afterLeave"
      @enter="enterDetail"
      @leave="leaveDetail"
    >
      <PublicTripPageView
        v-if="expandedId && !routeScreen"
        :key="expandedId"
        v-model:day="day"
        v-model:segment="schemeSegment"
        :chat-viewer="personalActionsReady(expandedId) && (owned.has(expandedId) || joined.has(expandedId)) ? viewer ?? undefined : undefined"
        :favorite="personalActionsReady(expandedId) && !owned.has(expandedId) ? saved.has(expandedId) : undefined"
        :mobile="mobile"
        :own="personalActionsReady(expandedId) && owned.has(expandedId)"
        :pending="detail.pending.value"
        :preview="preview"
        :scheme="viewport.scheme.value"
        :status="detailStatus"
        :trip="expandedTrip"
        :trip-id="expandedId"
        @close="closeDetail"
        @favorite="changeFavorite(expandedId, $event)"
        @order="receivePurchase(expandedId, $event)"
        @purchase-changed="refreshPurchase"
        @retry="retryDetail"
        @show-map="showRoute(expandedId)"
      />
    </Transition>
  </div>
</template>
