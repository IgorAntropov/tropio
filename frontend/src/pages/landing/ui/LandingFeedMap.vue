<script setup lang="ts">
import type { Point } from '../model/landing-days';
import { landingOfflineMaps } from '../model/landing-offline-map';
import type { LandingMapThumbnailView } from './use-landing-feed-transition';

const props = withDefaults(defineProps<{ dayIndex: number; chapter?: 'feed' | 'chat'; view?: LandingMapThumbnailView }>(), { chapter: 'feed', view: undefined });
const { t } = useI18n();
const map = computed(() => landingOfflineMaps[props.dayIndex]!);
const staticViewBox = computed(() => {
  const { left, top, width, height } = map.value.bounds;
  const pad = Math.max(width, height) * 0.05;
  return [left - pad, top - pad, width + 2 * pad, height + 2 * pad].join(' ');
});
const moving = computed(() => props.view?.phase === 'moving');
const shade = computed(() => {
  const { left, top, width, height } = map.value.bounds;
  const margin = Math.max(width, height) * 100;
  return `M${left - margin} ${top - margin} H${left + width + margin} V${top + height + margin} H${left - margin} Z ${map.value.coverage}`;
});
function marker([east, south]: Point) {
  const camera = props.view;
  return camera ? `translate(${camera.cameraX + camera.scale * east} ${camera.cameraY + camera.scale * south})` : `translate(${east} ${south})`;
}
const staticMarkerScale = computed(() => Math.max(map.value.bounds.height / 142, map.value.bounds.width / 305) * 0.8);
</script>

<template>
  <div
    :id="chapter + '-map-frame'"
    class="map-thumbnail"
    :data-day="dayIndex + 1"
    :data-phase="view?.phase"
    :data-progress="view?.progress ?? 1"
    :style="moving && view ? {
      left: view.left + 'px',
      top: view.top + 'px',
      width: view.width + 'px',
      height: view.height + 'px',
      borderRadius: view.radius + 'px',
    } : undefined"
  >
    <svg :id="chapter + '-atlas'" aria-hidden="true" :viewBox="view ? `0 0 ${view.width} ${view.height}` : staticViewBox">
      <g :id="chapter + '-map-camera'" :transform="view ? `matrix(${view.scale} 0 0 ${view.scale} ${view.cameraX} ${view.cameraY})` : undefined">
        <use href="#landing-map-ground" />
        <path
          :d="shade"
          fill="#082923"
          fill-rule="evenodd"
          opacity=".36"
        />
        <use href="#offline-coverage" :opacity="view?.coverOpacity ?? 0.37" />
        <use href="#offline-routes" stroke-linecap="round" stroke-linejoin="round" />
      </g>
      <g font-family="Inter,Arial,sans-serif">
        <use
          v-for="(point, i) of map.stops"
          :key="i"
          :href="`#offline-mark-${i + 1}`"
          :transform="`${marker(point)} scale(${view?.markerScale ?? staticMarkerScale})`"
        />
      </g>
      <use
        v-if="moving && view?.walkerOpacity"
        href="#landing-walker-mark"
        :opacity="view.walkerOpacity"
        :transform="marker(map.endpoint)"
      />
    </svg>
    <a
      v-show="!view || view.creditInCard"
      :aria-label="t('landing.days.credit')"
      href="https://www.openstreetmap.org/copyright"
      rel="noopener noreferrer"
      target="_blank"
    >© OpenStreetMap</a>
  </div>
</template>

<style scoped>
.map-thumbnail {
  position: absolute;
  inset: 0;
  z-index: 3;
  overflow: hidden;
  border-radius: inherit;
  background: #25473f;
  pointer-events: none;
}
.map-thumbnail[data-phase="source"] { visibility: hidden; }
.map-thumbnail svg { display: block; width: 100%; height: 100%; }
.map-thumbnail a {
  position: absolute;
  right: 5px;
  bottom: 4px;
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 0 5px;
  border-radius: 3px;
  color: #f2f2df;
  background: #17392fee;
  font: 500 10px/1.25 Inter, Arial, sans-serif;
  text-underline-offset: 2px;
  pointer-events: auto;
}
.map-thumbnail a:focus-visible { outline: 2px solid #ffe1a4; outline-offset: 1px; }
#chat-map-frame { z-index: 4; }
#chat-map-frame a {
  right: 2px;
  bottom: 2px;
  min-height: 0;
  padding: 2px 3px;
  font-size: 8.5px;
  line-height: 1.2;
}
#chat-map-frame a::before { position: absolute; inset: -5px 0 0 -2px; content: ''; }
#chat-map-frame a:focus-visible { outline-offset: -1px; }
</style>
