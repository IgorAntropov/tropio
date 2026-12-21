<script setup lang="ts">
import {
  computed,
  useId,
} from 'vue';
import type {
  PublicTripDetail,
  PublicTripRouteScheme,
} from '@fsd/shared/api';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import { UiSkeleton } from '@fsd/shared/ui/kit';
import {
  RouteScheme,
  routeSchemeWindowLimit,
} from '@fsd/shared/ui/route-scheme';
import type { SchemeSelection } from '@fsd/shared/ui/route-scheme';
import { routeScheme } from '../trip-route';

const props = defineProps<{ trip: PublicTripDetail; scheme?: PublicTripRouteScheme | null }>();
const day = defineModel<number>('day', { required: true });
const segment = defineModel<string>('segment', { required: true });
const { t, locale } = useI18n();
const id = useId();
const hasDuplicateDescription = computed(() => props.trip.days.length === 1 && props.trip.days[0]?.description === props.trip.description);
const dates = computed(() => new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'long', timeZone: 'UTC' }));
const days = computed(() => props.trip.days.map((item) => {
  const scheme = 'route_id' in item && props.scheme?.route_id === item.route_id && props.scheme.route_revision_id === item.route_revision_id
    ? props.scheme
    : undefined;
  const route = 'lines' in item
    ? routeScheme(item)
    : {
        points: scheme?.points.map((point, index, points) => ({
          id: point.point_id,
          label: point.name,
          position: { lon: point.position[0], lat: point.position[1] },
          stop: index === 0 ? 'start' as const : index === points.length - 1 ? 'finish' as const : 'stop' as const,
        })) ?? [],
        tracks: scheme?.tracks.map(track => ({
          id: track.track_id,
          name: track.name,
          transportMode: track.transport_mode,
          distance: track.distance_m,
        })) ?? [],
      };
  const points = route.points.map((point, index) => ({
    ...point,
    label: point.label || t('catalog.routeStops.' + point.stop, { number: index + 1 }),
  }));
  const tracks = route.tracks.map((track, index) => {
    const mode = track.transportMode && t('catalog.types.' + track.transportMode);
    return {
      id: track.id,
      label: track.name || mode || t('catalog.routeLeg', { number: index + 1 }),
      transportMode: track.transportMode,
      distance: track.distance,
      detail: track.name ? mode : undefined,
    };
  });
  return {
    ...item,
    points,
    tracks,
    waitingForScheme: 'route_id' in item && !scheme,
  };
}));
const selection = computed<SchemeSelection | undefined>(() => {
  const route = days.value.find(item => item.position === day.value);
  if (route?.points.some(point => point.id === segment.value)) {
    return { type: 'point', id: segment.value };
  }
  if (route?.tracks.some(track => track.id === segment.value)) {
    return { type: 'track', id: segment.value };
  }
  return undefined;
});
function toggle(position: number) {
  segment.value = '';
  day.value = day.value === position ? 0 : position;
}
</script>

<template>
  <section :aria-labelledby="id + '-program-heading'" class="trip-timeline">
    <h2 :id="id + '-program-heading'" class="tk-section-title">{{ t('catalog.program') }}</h2>
    <UiEmptyState
      v-if="!days.length"
      :description="t('tripDrafts.noDays')"
      illustration="route"
      size="compact"
    />
    <ol v-else class="trip-days" :style="{ '--trip-day-count': days.length }">
      <li
        v-for="(item, index) in days"
        :key="item.position"
        class="trip-day"
        :style="{ '--trip-day-index': index }"
      >
        <button
          :aria-controls="id + '-route-' + item.position"
          :aria-expanded="day === item.position"
          class="trip-day-toggle"
          type="button"
          @click="toggle(item.position)"
        >
          <span>{{ t('catalog.day', { day: item.position }) }}</span>
          <time v-if="item.local_date" :datetime="item.local_date">{{ dates.format(new Date(item.local_date + 'T00:00:00Z')) }}</time>
          <i aria-hidden="true" class="tk-chevron" />
        </button>
        <div
          :id="id + '-route-' + item.position"
          class="trip-day-scheme"
          :class="{ 'is-open': day === item.position }"
          :inert="day !== item.position"
        >
          <div>
            <p v-if="item.description && !hasDuplicateDescription" class="trip-day-description">{{ item.description }}</p>
            <div v-if="day === item.position && item.waitingForScheme" aria-busy="true" class="trip-scheme-loading">
              <span class="tk-sr-only" role="status">{{ t('catalog.loadingTrip') }}</span>
              <UiSkeleton v-for="line in 3" :key="line" />
            </div>
            <UiEmptyState
              v-else-if="day === item.position && !item.points.length && !item.tracks.length"
              :description="t('catalog.noRouteGeometry')"
              illustration="route"
              size="compact"
            />
            <RouteScheme
              v-else-if="!item.waitingForScheme && item.points.length && (day === item.position || item.points.length + item.tracks.length <= routeSchemeWindowLimit)"
              interactive
              :label="t('catalog.routeScheme')"
              :points="item.points"
              :selection="selection"
              :tracks="item.tracks"
              @select="target => segment = target.id"
            />
          </div>
        </div>
      </li>
    </ol>
    <template v-if="trip.pois.length">
      <h3 class="trip-places-title">{{ t('publication.pois') }}</h3>
      <ul class="trip-places">
        <li v-for="poi in trip.pois" :key="poi.poi_id">
          <button :aria-pressed="segment === poi.poi_id" type="button" @click="segment = poi.poi_id">{{ poi.name }}</button>
          <NuxtLink
            v-if="segment === poi.poi_id"
            class="tk-text-link trip-place-card-link"
            :to="`/pois/${poi.poi_id}`"
          >{{ t('publication.openPoiCard') }}</NuxtLink>
        </li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.trip-timeline { min-width: 0; border-top: 1px solid var(--tk-line); padding-block-start: var(--tk-space-3); }
.trip-timeline h3 { margin: 0 0 var(--tk-space-2); font-size: .9375rem; }
.trip-days, .trip-places { list-style: none; margin: 0; padding: 0; }
.trip-timeline .trip-places-title { margin-block-start: var(--tk-space-3); }
.trip-day { position: relative; --trip-day-indent: calc(var(--tk-space-2) + var(--tk-space-3)); }
.trip-day::before { content: ''; position: absolute; left: 0; top: 18px; width: 8px; height: 8px; border: 2px solid var(--tk-accent); border-radius: 50%; background: var(--tk-surface); }
.trip-day:not(:last-child)::after { content: ''; position: absolute; left: 3px; top: 26px; bottom: -18px; width: 2px; background: var(--tk-line); }
.trip-day-toggle { display: flex; align-items: center; width: 100%; min-height: var(--tk-target); gap: var(--tk-space-2); border: 0; padding: 0; padding-inline-start: var(--trip-day-indent); background: transparent; color: var(--tk-ink); text-align: start; font: 650 .88rem/1.3 Inter, sans-serif; cursor: pointer; }
.trip-day-toggle time { color: var(--tk-muted); font-size: .78rem; font-weight: 500; }
.trip-day-toggle .tk-chevron { margin-inline-start: auto; }
.trip-day-toggle[aria-expanded=true] .tk-chevron { transform: rotate(225deg); }
.trip-day-scheme { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 180ms ease; }
.trip-day-scheme.is-open { grid-template-rows: 1fr; }
.trip-day-scheme > div { min-height: 0; overflow: hidden; }
.trip-day-description { color: var(--tk-muted); margin: .25rem 0 .45rem; padding-inline-start: var(--trip-day-indent); font-size: .8125rem; }
.trip-scheme-loading { display: grid; gap: var(--tk-space-2); padding-block: var(--tk-space-2); padding-inline-start: var(--trip-day-indent); }
.trip-scheme-loading :deep(.tk-skeleton) { inline-size: min(65%, 10rem); block-size: 1.25rem; }
.trip-places { border-inline-start: 2px solid var(--tk-line); margin: 0 0 .5rem .35rem; padding-inline-start: .4rem; }
.trip-places button { display: flex; align-items: center; gap: .4rem; width: 100%; min-height: 44px; border: 0; border-radius: .4rem; padding: .25rem .4rem; background: transparent; color: var(--tk-ink); text-align: start; font: 500 .8125rem/1.3 Inter, sans-serif; cursor: pointer; }
.trip-places button:is(:hover, [aria-pressed=true]) { color: var(--tk-accent); background: var(--tk-selected); }
.trip-place-card-link { display: inline-flex; align-items: center; min-block-size: var(--tk-target); margin-inline-start: var(--tk-space-2); font-size: .8125rem; }
@media (prefers-reduced-motion: reduce) { .trip-day-scheme { transition: none; } }
</style>
