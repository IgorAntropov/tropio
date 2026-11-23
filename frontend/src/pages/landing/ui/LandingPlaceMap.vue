<script setup lang="ts">
import type {
  LandingDay,
  Point,
} from '../model/landing-days';
import {
  landingMapCamera,
  landingRoutePath,
  projectLandingLines,
} from '../model/landing-map-layout';
import atlas from './assets/tomsk-map.svg?url';
import {
  landingApproachScreens,
  measureLandingLeg,
} from '../model/landing-walk';
import { useLandingMapTransition } from './landing-map-transition';
import './landing-atlas.css';

const props = defineProps<{ day: LandingDay; stopIndex: number }>();
const { t } = useI18n();
const frame = useTemplateRef('frame');
const transition = useLandingMapTransition();
const { view, preparationView } = transition;
const size = shallowRef({
  width: 1440,
  height: 900,
  dayWidth: 740,
  dayHeight: 610,
  rail: 0,
  viewportWidth: 1440,
  viewportHeight: 900,
});
const measured = ref(false);
const progress = computed(() => {
  if (!transition.overview.value || transition.reduced.value) {
    return 1;
  }
  const distance = transition.overview.value.sourceTop - transition.scroll.value;
  return Math.max(0, Math.min(1, 1 - distance / (size.value.viewportHeight * landingApproachScreens)));
});
const lines = computed(() => projectLandingLines(props.day));
const route = computed(() => landingRoutePath(lines.value));
const approachLine = computed(() => {
  const first = lines.value[0]!;
  return props.stopIndex === 0 ? [...first].reverse() : first;
});
const approachPath = computed(() => landingRoutePath([approachLine.value]));
const destination = computed(() => approachLine.value.at(-1)!);
const approachLeg = computed(() => measureLandingLeg(approachLine.value));
const groupLeg = computed(() => measureLandingLeg(lines.value[props.stopIndex]!));
const initial = computed(() => landingMapCamera(lines.value, size.value.dayWidth, size.value.dayHeight));
const camera = computed(() => {
  const { width, height, dayWidth, dayHeight } = size.value;
  const compact = width <= 850;
  const endScale = Math.min(3.2, Math.max(0.68, initial.value.scale * (compact ? 2.6 : 2.15)));
  const endX = width * (width < 590 ? 0.52 : compact ? 0.59 : 0.72);
  const endY = height * (compact ? 0.66 : 0.55);
  const fraction = progress.value;
  const smooth = fraction * fraction * (3 - 2 * fraction);
  const mix = (start: number, end: number) => start + (end - start) * smooth;
  const scale = initial.value.scale * (endScale / initial.value.scale) ** smooth;
  const [east, south] = destination.value;
  const entryX = initial.value.left + dayWidth / (2 * initial.value.scale);
  const entryY = initial.value.top + dayHeight / (2 * initial.value.scale);
  const firstY = height * (compact ? 0.64 : 0.53);
  const length = approachLeg.value.length;
  const start = Math.max(0, length - (compact ? 135 : 210) / endScale);
  const midScale = Math.sqrt(initial.value.scale * endScale);
  const midPoint = approachLeg.value.sample((start + length) / 2).point;
  const midX = (width / 2 + endX) / 2 + midScale * (midPoint[0] - (entryX + east) / 2);
  const midY = (firstY + endY) / 2 + midScale * (midPoint[1] - (entryY + south) / 2);
  const remaining = Math.min(1, (1 - fraction) * 2);
  const correction = remaining * remaining * (3 - 2 * remaining);
  const x = (measured.value ? mix(width / 2, endX) + correction * (size.value.rail - midX) : 0) - scale * mix(entryX, east);
  const y = (measured.value ? mix(firstY, endY) - correction * midY : 0) - scale * mix(entryY, south);
  const distance = mix(start, length);
  const [travellerX, travellerY] = approachLeg.value.sample(distance).point;
  const metres = [500, 200, 100, 50, 20, 10].find(n => n * scale < (width < 590 ? 63 : 86)) ?? 10;
  return {
    x,
    y,
    transform: `translate(${x} ${y}) scale(${scale})`,
    markerX: x + scale * east,
    markerY: y + scale * south,
    approachPoint: [x + scale * travellerX, y + scale * travellerY] as Point,
    start,
    dash: distance - start,
    scale,
    metres,
  };
});
watchEffect(() => {
  if (measured.value) {
    const { x, y, scale, approachPoint } = camera.value;
    const { viewportWidth, viewportHeight } = size.value;
    transition.closeup.value = {
      x,
      y,
      scale,
      approachPoint,
      viewportWidth,
      viewportHeight,
      groupLeg: groupLeg.value,
    };
  }
});
const markerStyle = computed(() => measured.value
  ? {
      '--place-marker-x': camera.value.markerX + 'px',
      '--place-marker-y': camera.value.markerY + 'px',
      '--out-x': (view.value?.markerX ?? 0) + 'px',
      '--out-y': (view.value?.markerY ?? 0) + 'px',
      '--out-label': view.value?.markerOpacity ?? 1,
      '--out-shade': view.value?.shadeOpacity ?? 1,
      '--out-edge-depth': (view.value?.edgeDepth ?? 0) + 'px',
      '--place-dot-color': progress.value > 0.92 ? '#ffc16e' : '#efb26d',
    }
  : undefined);
let dispose: (() => void) | undefined;

onMounted(() => {
  const map = frame.value!;
  const story = map.closest('main')!;
  const dayMap = story.querySelector<HTMLElement>('#route-map')!;
  const station = story.querySelector<HTMLElement>('#days-pin')!;
  function measure() {
    if (!map.clientWidth || !map.clientHeight || !dayMap.clientWidth || !dayMap.clientHeight) {
      return;
    }
    size.value = {
      width: map.clientWidth,
      height: map.clientHeight,
      dayWidth: dayMap.clientWidth,
      dayHeight: dayMap.clientHeight,
      rail: station.getBoundingClientRect().left - map.getBoundingClientRect().left,
      viewportWidth: document.documentElement.clientWidth,
      viewportHeight: document.documentElement.clientHeight,
    };
    measured.value = true;
  }
  const observer = new ResizeObserver(measure);
  observer.observe(map);
  observer.observe(dayMap);
  observer.observe(story);
  window.addEventListener('resize', measure);
  window.addEventListener('pageshow', measure);
  measure();
  dispose = () => {
    observer.disconnect();
    window.removeEventListener('resize', measure);
    window.removeEventListener('pageshow', measure);
    transition.closeup.value = undefined;
  };
});
onBeforeUnmount(() => dispose?.());
</script>

<template>
  <div
    id="place-map"
    ref="frame"
    :aria-label="t('landing.places.mapLabel')"
    class="place-map"
    :data-camera-leaving="view?.leaving || undefined"
    role="group"
    :style="markerStyle"
  >
    <svg id="place-atlas" aria-hidden="true" :data-measured="measured">
      <g id="places-zoom-out" :transform="view?.placesTransform">
        <g
          id="place-geography"
          stroke-linecap="round"
          stroke-linejoin="round"
          :transform="camera.transform"
        >
          <g id="place-world">
            <g id="landing-map-ground">
              <use :href="atlas + '#tomsk'" />
              <use :href="atlas + '#' + day.district" />
            </g>
            <g :opacity="preparationView?.previousInkOpacity ?? 1">
              <path
                :d="route"
                fill="none"
                stroke="#23443a"
                stroke-width="8"
                vector-effect="non-scaling-stroke"
              />
              <path
                :d="route"
                data-route="active"
                fill="none"
                stroke="#f5cc90"
                stroke-width="4.7"
                vector-effect="non-scaling-stroke"
              />
              <path
                :d="approachPath"
                data-approach=""
                fill="none"
                :opacity="view?.approachOpacity ?? 1"
                stroke="#ffe5ad"
                :stroke-dasharray="`${camera.dash} ${approachLeg.length + 1}`"
                :stroke-dashoffset="-camera.start"
                :stroke-width="5 / camera.scale"
              />
              <path
                id="group-ink"
                :d="view?.inkPath"
                fill="none"
                stroke="#ffcd85"
                stroke-width="3.8"
                vector-effect="non-scaling-stroke"
              />
            </g>
          </g>
        </g>
      </g>
      <use v-if="view?.leaving" href="#together-map-stops" :transform="`translate(0 ${view.stopsOffset})`" />
    </svg>
    <div class="place-map-shade" />
    <div aria-hidden="true" class="place-cartography">
      <span>{{ t('landing.days.north') }}</span><span class="place-north-arrow" />
    </div>
    <div class="place-marker-layer" :inert="(view?.markerOpacity ?? 1) < 0.08"><slot name="marker" /></div>
    <div aria-hidden="true" class="atlas-scale">
      <span id="place-scale">{{ t('landing.days.metres', { value: camera.metres }) }}</span>
      <i :style="{ width: camera.metres * camera.scale + 'px' }" />
    </div>
  </div>
</template>

<style scoped>
.place-map, #place-atlas, .place-map-shade {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.place-map {
  overflow-anchor: none;
  overflow: hidden;
  --place-marker-x: 72%;
  --place-marker-y: 55%;
}
#place-atlas[data-measured="false"] #place-geography {
  translate: var(--place-marker-x) var(--place-marker-y);
}
.place-map-shade {
  pointer-events: none;
  background: linear-gradient(90deg,#14332ef9 4%,#14332ee8 24%,#14332e79 41%,transparent 64%);
}
.place-marker-layer {
  display: contents;
}
.place-marker-layer :deep(#place-marker) {
  translate: var(--out-x, 0px) var(--out-y, 0px);
  opacity: var(--out-label, 1);
}
.place-map-shade { opacity: var(--out-shade, 1); }
.place-map[data-camera-leaving] .place-map-shade {
  mask-image: linear-gradient(to bottom, black calc(100% - var(--out-edge-depth)), transparent);
}
.place-cartography, .atlas-scale { opacity: var(--out-label, 1); }
.place-cartography {
  position: absolute;
  right: var(--gutter);
  top: 37px;
  display: grid;
  justify-items: center;
  gap: 6px;
  pointer-events: none;
  color: #e3eedc;
  font-size: 11px;
}
.place-north-arrow {
  width: 14px;
  height: 23px;
  clip-path: polygon(50% 0,100% 100%,48% 70%,0 100%);
  background: linear-gradient(90deg,#9dab96 50%,#e8ebd9 50%);
}
.atlas-scale {
  position: absolute;
  bottom: 18px;
  font-size: 10px;
  color: #e3eddb;
  line-height: 1.5;
}
.atlas-scale { left: max(var(--gutter),calc((100% - 1640px)/2)); font-variant-numeric: tabular-nums; }
.atlas-scale span { display: block; }
.atlas-scale i { display: block; height: 5px; border: solid #e5e8d2; border-width: 0 1px 1px; min-width: 25px; }

@media (max-width: 850px) {
  .place-map { --place-marker-x: 59%; --place-marker-y: 66%; }
  .place-map-shade { background: linear-gradient(180deg,#16392ff7 1%,#17392ff0 22%,#1d4036b5 39%,transparent 60%); }
  .place-cartography { top: auto; bottom: 68px; }
}
@media (max-width: 590px) {
  .place-map { --place-marker-x: 52%; }
  .atlas-scale { left: 18px; bottom: 15px; }
}
@media (max-width: 390px) {
  .atlas-scale { bottom: calc(44px + env(safe-area-inset-bottom)); }
}
</style>
