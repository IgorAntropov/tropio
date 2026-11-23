<script setup lang="ts">
import type { Point } from '../model/landing-days';
import { landingOfflineMaps } from '../model/landing-offline-map';
import { useLandingMapTransition } from './landing-map-transition';

const props = defineProps<{ dayIndex: number }>();
const { offline, offlineView: view } = useLandingMapTransition();
const frame = useTemplateRef('frame');
const map = computed(() => landingOfflineMaps[props.dayIndex]!);
const layout = shallowRef<{ width: number; height: number }>();
const staticViewBox = computed(() => {
  const { left, top, width, height } = map.value.bounds;
  const padding = Math.max(width, height) * 0.06;
  return [left - padding, top - padding, width + padding * 2, height + padding * 2].join(' ');
});

function marker([east, south]: Point) {
  const { scale, x, y } = view.value?.camera ?? { scale: 1, x: 0, y: 0 };
  return `translate(${x + scale * east} ${y + scale * south})`;
}

onMounted(() => {
  const pane = frame.value!;
  const section = pane.closest('section')!;
  const region = section.querySelector<HTMLElement>('#offline-route-space')!;
  const intro = section.querySelector<HTMLElement>('.offline-intro')!;
  function measure() {
    const area = pane.getBoundingClientRect();
    const box = region.getBoundingClientRect();
    if (!area.width || !area.height || !box.width || !box.height) {
      return;
    }
    const bounds = map.value.bounds;
    const padX = Math.min(28, box.width * 0.045);
    const padY = Math.min(30, box.height * 0.065);
    const scale = Math.min((box.width - 2 * padX) / bounds.width, (box.height - 2 * padY) / bounds.height);
    const title = intro.getBoundingClientRect();
    layout.value = { width: area.width, height: area.height };
    offline.value = {
      scale,
      x: box.left - area.left + box.width / 2 - scale * (bounds.left + bounds.width / 2),
      y: box.top - area.top + box.height / 2 - scale * (bounds.top + bounds.height / 2),
      sectionTop: area.top + window.scrollY,
      introTop: title.top - area.top,
      introBottom: title.bottom - area.top,
    };
  }
  const observer = new ResizeObserver(measure);
  for (const element of [section.closest('main')!, section, intro, region]) {
    observer.observe(element);
  }
  const listeners = new AbortController();
  const { signal } = listeners;
  window.addEventListener('resize', measure, { signal });
  window.addEventListener('pageshow', measure, { signal });
  document.fonts.addEventListener('loadingdone', measure, { signal });
  watch(map, measure, { flush: 'post' });
  measure();
  onBeforeUnmount(() => {
    observer.disconnect();
    listeners.abort();
    offline.value = undefined;
  });
});
</script>

<template>
  <div id="offline-map" ref="frame" aria-hidden="true">
    <svg
      id="offline-atlas"
      :class="{ 'offline-overview': !view || !layout }"
      :data-day="dayIndex + 1"
      :data-progress="view?.progress ?? 1"
      :viewBox="view && layout ? `0 0 ${layout.width} ${layout.height}` : staticViewBox"
    >
      <defs>
        <g id="offline-linework" stroke-linecap="round" stroke-linejoin="round">
          <path
            v-if="view"
            id="offline-surroundings"
            :d="view.viewportPath + map.coverage"
            fill="#082923"
            fill-rule="evenodd"
            opacity=".36"
          />
          <path
            id="offline-coverage"
            :d="map.coverage"
            fill="#a2d9b9"
            fill-opacity=".105"
            stroke="#acdabd"
            stroke-width="1.7"
            vector-effect="non-scaling-stroke"
          />
          <g id="offline-routes" fill="none" :opacity="view?.routeOpacity ?? 1">
            <path
              :d="map.route"
              stroke="#254536"
              stroke-width="6"
              vector-effect="non-scaling-stroke"
            />
            <path
              id="offline-walk"
              :d="map.route"
              stroke="#ffd18e"
              stroke-width="3.4"
              vector-effect="non-scaling-stroke"
            />
            <path
              id="offline-approach"
              :d="map.approach"
              stroke="#f7d9a8"
              stroke-dasharray="2 4"
              stroke-width="2.2"
              vector-effect="non-scaling-stroke"
            />
          </g>
        </g>
      </defs>
      <g id="offline-map-camera" :transform="view?.offlineTransform">
        <use href="#landing-map-ground" />
        <use v-if="view" href="#preparation-linework" :opacity="1 - view.routeOpacity" />
        <use href="#offline-linework" :opacity="view?.overlayOpacity ?? 1" />
        <use v-if="view" class="feed-departure-shade" href="#offline-surroundings" />
      </g>
      <g id="offline-stops" font-family="Inter,Arial,sans-serif" :opacity="view?.stopsOpacity ?? 1">
        <circle
          v-if="map.approach"
          fill="#fff0cb"
          r="3.7"
          stroke="#344e3e"
          stroke-width="1.5"
          :transform="marker(map.endpoint)"
        />
        <g
          v-for="(point, i) of map.stops"
          :key="i"
          :data-offline-stop="i + 1"
          :transform="marker(point)"
        >
          <g :id="'offline-mark-' + (i + 1)">
            <circle
              :fill="i === map.stops.length - 1 ? '#ffd295' : '#204c3d'"
              r="8.6"
              stroke="#ffe4af"
              stroke-width="1.5"
            />
            <text
              :fill="i === map.stops.length - 1 ? '#163c32' : '#ffeaca'"
              font-size="10.2"
              font-weight="700"
              text-anchor="middle"
              y="3.5"
            >{{ i + 1 }}</text>
          </g>
        </g>
      </g>
    </svg>
  </div>
</template>

<style scoped>
#offline-map {
  position: absolute;
  inset: 0;
  overflow: hidden;
  overflow-anchor: none;
  contain: paint;
  pointer-events: none;
  background: #25473f;
}
#offline-atlas { display: block; width: 100%; height: 100%; }
#offline-atlas.offline-overview {
  position: absolute;
  left: 52%;
  top: 23%;
  width: 40%;
  height: 54%;
  overflow: visible;
}
@media (max-width: 850px) {
  #offline-atlas.offline-overview { left: 8%; top: 31%; width: 84%; height: 25%; }
}
</style>
