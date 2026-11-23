<script setup lang="ts">
import { landingRoutePath } from '../model/landing-map-layout';
import {
  fitPreparationWalk,
  placePreparationCaption,
  preparationWalks,
} from '../model/landing-preparation';
import { useLandingMapTransition } from './landing-map-transition';

const props = defineProps<{ dayIndex: number }>();
const { t } = useI18n();
const { preparation, preparationView: view, offlineView } = useLandingMapTransition();
const frame = useTemplateRef('frame');
const nameText = useTemplateRef('name-text');
const distanceText = useTemplateRef('distance-text');
const walk = computed(() => preparationWalks[props.dayIndex]!);
const path = computed(() => landingRoutePath([walk.value.leg.points]));
const distance = computed(() => t('landing.preparation.distance', { value: Math.round(walk.value.leg.length) }));
const staticViewBox = computed(() => {
  const { left, top, width, height } = walk.value;
  const padding = Math.max(width, height) * 0.17;
  return [left - padding, top - padding, width + 2 * padding, height + 2 * padding].join(' ');
});
const layout = shallowRef<{ width: number; height: number; labelWidth: number; labelX: number; labelY: number }>();
const markers = computed(() => {
  const camera = offlineView.value?.crossing ? offlineView.value.preparationCamera : view.value?.camera;
  const { scale, x, y } = camera ?? { scale: 1, x: 0, y: 0 };
  const { points } = walk.value.leg;
  return [points[0]!, points.at(-1)!].map(([east, south]) => `translate(${x + scale * east} ${y + scale * south})`);
});
let measure: (() => void) | undefined;
let dispose: (() => void) | undefined;
onMounted(() => {
  const pane = frame.value!;
  const section = pane.closest('section')!;
  const story = section.closest('main')!;
  const region = section.querySelector<HTMLElement>('#preparation-route-space')!;
  const intro = section.querySelector<HTMLElement>('.preparation-intro')!;
  const sheet = section.querySelector<HTMLElement>('.preparation-sheet')!;
  measure = () => {
    const area = pane.getBoundingClientRect();
    const box = region.getBoundingClientRect();
    if (!area.width || !area.height || !box.width || !box.height) {
      return;
    }
    const slot = {
      x: box.left - area.left,
      y: box.top - area.top,
      width: box.width,
      height: box.height,
    };
    const camera = fitPreparationWalk(walk.value, slot, document.documentElement.clientWidth <= 850);
    const labelWidth = Math.ceil(Math.max(nameText.value!.getComputedTextLength(), distanceText.value!.getComputedTextLength())) + 18;
    const [labelX, labelY] = placePreparationCaption(
      walk.value.leg.points.map(([east, south]) => [camera.x + camera.scale * east, camera.y + camera.scale * south]),
      labelWidth,
      slot,
    );
    layout.value = {
      width: area.width,
      height: area.height,
      labelWidth,
      labelX,
      labelY,
    };
    preparation.value = {
      ...camera,
      leg: walk.value.leg,
      sectionTop: area.top + window.scrollY,
      introBottom: intro.getBoundingClientRect().bottom - area.top,
      sheetTop: sheet.getBoundingClientRect().top - area.top,
    };
  };
  const observer = new ResizeObserver(measure);
  for (const element of [story, section, region, intro, sheet]) {
    observer.observe(element);
  }
  window.addEventListener('resize', measure);
  window.addEventListener('pageshow', measure);
  document.fonts.addEventListener('loadingdone', measure);
  measure();
  dispose = () => {
    observer.disconnect();
    window.removeEventListener('resize', measure!);
    window.removeEventListener('pageshow', measure!);
    document.fonts.removeEventListener('loadingdone', measure!);
    preparation.value = undefined;
  };
});
watch(walk, () => measure?.(), { flush: 'post' });
onBeforeUnmount(() => dispose?.());
</script>

<template>
  <div id="preparation-map" ref="frame" aria-hidden="true">
    <svg
      id="preparation-atlas"
      :class="{ 'preparation-overview': !view || !layout }"
      :data-day="dayIndex + 1"
      :data-progress="view?.progress ?? 1"
      :data-walked="view?.walked ?? 1"
      :viewBox="view && layout ? `0 0 ${layout.width} ${layout.height}` : staticViewBox"
    >
      <defs>
        <g
          id="preparation-linework"
          fill="none"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path
            id="preparation-route"
            :d="path"
            :opacity="view?.guideOpacity ?? 0"
            stroke="#f5d9a6"
            stroke-dasharray="2 6"
            stroke-width="2"
            vector-effect="non-scaling-stroke"
          />
          <path
            id="preparation-ink"
            :d="view?.inkPath ?? path"
            :opacity="view?.inkOpacity ?? 1"
            stroke="#ffcd85"
            stroke-width="3.8"
            vector-effect="non-scaling-stroke"
          />
        </g>
      </defs>
      <g id="preparation-map-camera" :transform="offlineView?.crossing ? offlineView.preparationTransform : view?.preparationTransform">
        <use href="#landing-map-ground" />
        <use href="#preparation-linework" :opacity="offlineView?.crossing ? 1 - offlineView.routeOpacity : 1" />
        <use v-if="offlineView?.crossing" href="#offline-linework" :opacity="offlineView.overlayOpacity" />
      </g>
      <g id="preparation-stops" :opacity="offlineView?.crossing ? offlineView.oldStopsOpacity : 1">
        <circle
          id="preparation-origin"
          fill="#245443"
          :opacity="view?.originOpacity ?? 1"
          r="4.5"
          stroke="#ffdb9e"
          stroke-width="2"
          :transform="markers[0]"
        />
        <g id="preparation-station" :opacity="view?.stationOpacity ?? 1" :transform="markers[1]">
          <circle
            fill="#274c40"
            r="10"
            stroke="#ffdda6"
            stroke-width="1.7"
          />
          <circle fill="#f4c487" r="4.4" />
          <g id="preparation-caption" font-family="Inter,Arial,sans-serif" :transform="`translate(${layout?.labelX ?? 16} ${layout?.labelY ?? -18.5})`">
            <rect
              fill="#163c34"
              height="37"
              rx="6"
              stroke="#d9d2a62b"
              :width="layout?.labelWidth ?? 168"
            />
            <text
              ref="name-text"
              fill="#ffdfb2"
              font-size="12"
              font-weight="620"
              x="9"
              y="15"
            >{{ t(walk.name) }}</text>
            <text
              ref="distance-text"
              fill="#e2e8da"
              font-size="10.5"
              font-weight="500"
              x="9"
              y="29"
            >{{ distance }}</text>
          </g>
        </g>
      </g>
      <use v-if="offlineView?.crossing" href="#offline-stops" :transform="`translate(0 ${offlineView.stopsOffset})`" />
    </svg>
  </div>
</template>

<style scoped>
#preparation-map {
  position: absolute;
  inset: 0;
  overflow: hidden;
  overflow-anchor: none;
  contain: paint;
  pointer-events: none;
  background: #25473f;
}
#preparation-atlas {
  display: block;
  width: 100%;
  height: 100%;
}
#preparation-atlas.preparation-overview {
  position: absolute;
  left: 52%;
  top: 23%;
  width: 40%;
  height: 54%;
  overflow: visible;
}
@media (max-width: 850px) {
  #preparation-atlas.preparation-overview { left: 8%; top: 31%; width: 84%; height: 25%; }
}
</style>
