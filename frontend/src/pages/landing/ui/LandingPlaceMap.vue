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

const props = defineProps<{ day: LandingDay; stopIndex: number }>();
const { t } = useI18n();
const frame = useTemplateRef('frame');
const size = shallowRef({
  width: 1440,
  height: 900,
  dayWidth: 740,
  dayHeight: 610,
});
const progress = ref(1);
const measured = ref(false);
const lines = computed(() => projectLandingLines(props.day));
const route = computed(() => landingRoutePath(lines.value));
const approachLine = computed(() => {
  const first = lines.value[0]!;
  return props.stopIndex === 0 ? [...first].reverse() : first;
});
const approachPath = computed(() => landingRoutePath([approachLine.value]));
const destination = computed(() => approachLine.value.at(-1)!);
const approachSegments = computed(() => {
  let length = 0;
  return approachLine.value.slice(1).map((end, index) => {
    const start = approachLine.value[index]!;
    const distance = Math.hypot(end[0] - start[0], end[1] - start[1]);
    length += distance;
    return {
      start,
      end,
      distance,
      length,
    };
  });
});
const approachLength = computed(() => approachSegments.value.at(-1)!.length);
const initial = computed(() => landingMapCamera(lines.value, size.value.dayWidth, size.value.dayHeight));
function pointAlongApproach(distance: number): Point {
  const segment = approachSegments.value.find(segment => segment.length >= distance && segment.distance > 0);
  if (!segment) {
    return destination.value;
  }
  const fraction = 1 - (segment.length - distance) / segment.distance;
  const [x, y] = segment.start;
  return [x + (segment.end[0] - x) * fraction, y + (segment.end[1] - y) * fraction];
}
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
  const x = (measured.value ? mix(width / 2, endX) : 0) - scale * mix(entryX, east);
  const y = (measured.value ? mix(height * (compact ? 0.64 : 0.53), endY) : 0) - scale * mix(entryY, south);
  const start = Math.max(0, approachLength.value - (compact ? 135 : 210) / endScale);
  const distance = mix(start, approachLength.value);
  const [travellerX, travellerY] = pointAlongApproach(distance);
  const metres = [500, 200, 100, 50, 20, 10].find(n => n * scale < (width < 590 ? 63 : 86)) ?? 10;
  return {
    transform: `translate(${x} ${y}) scale(${scale})`,
    markerX: x + scale * east,
    markerY: y + scale * south,
    travellerX: x + scale * travellerX,
    travellerY: y + scale * travellerY,
    start,
    dash: distance - start,
    scale,
    metres,
  };
});
const markerStyle = computed(() => measured.value
  ? {
      '--place-marker-x': camera.value.markerX + 'px',
      '--place-marker-y': camera.value.markerY + 'px',
      '--place-dot-color': progress.value > 0.92 ? '#ffc16e' : '#efb26d',
    }
  : undefined);
let dispose: (() => void) | undefined;

onMounted(() => {
  const map = frame.value!;
  const story = map.closest('main')!;
  const dayMap = story.querySelector<HTMLElement>('#route-map')!;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let nextFrame = 0;
  function paint() {
    nextFrame = 0;
    const range = document.documentElement.clientHeight * 0.88;
    progress.value = motion.matches ? 1 : Math.max(0, Math.min(1, 1 - map.getBoundingClientRect().top / range));
  }
  function schedule() {
    if (!nextFrame) {
      nextFrame = window.requestAnimationFrame(paint);
    }
  }
  function measure() {
    if (!map.clientWidth || !map.clientHeight || !dayMap.clientWidth || !dayMap.clientHeight) {
      return;
    }
    size.value = {
      width: map.clientWidth,
      height: map.clientHeight,
      dayWidth: dayMap.clientWidth,
      dayHeight: dayMap.clientHeight,
    };
    measured.value = true;
    paint();
  }
  const observer = new ResizeObserver(measure);
  observer.observe(map);
  observer.observe(dayMap);
  observer.observe(story);
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('pageshow', measure);
  motion.addEventListener('change', schedule);
  measure();
  dispose = () => {
    observer.disconnect();
    window.cancelAnimationFrame(nextFrame);
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('pageshow', measure);
    motion.removeEventListener('change', schedule);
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
    role="group"
    :style="markerStyle"
  >
    <svg id="place-atlas" aria-hidden="true" :data-measured="measured">
      <g
        id="place-geography"
        stroke-linecap="round"
        stroke-linejoin="round"
        :transform="camera.transform"
      >
        <use :href="atlas + '#tomsk'" />
        <use :href="atlas + '#' + day.district" />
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
          stroke="#ffe5ad"
          :stroke-dasharray="`${camera.dash} ${approachLength + 1}`"
          :stroke-dashoffset="-camera.start"
          :stroke-width="5 / camera.scale"
        />
      </g>
      <g
        id="place-arrival"
        :opacity="Math.min(1, (1 - progress) * 10)"
        :transform="`translate(${camera.travellerX} ${camera.travellerY})`"
      >
        <circle
          fill="#153d37"
          r="9"
          stroke="#ffe5ad"
          stroke-width="2"
        />
        <circle fill="#ffe5ad" r="3.5" />
      </g>
    </svg>
    <div class="place-map-shade" />
    <div aria-hidden="true" class="place-cartography">
      <span>{{ t('landing.days.north') }}</span><span class="place-north-arrow" />
    </div>
    <slot name="marker" />
    <div aria-hidden="true" class="atlas-scale">
      <span id="place-scale">{{ t('landing.days.metres', { value: camera.metres }) }}</span>
      <i :style="{ width: camera.metres * camera.scale + 'px' }" />
    </div>
    <div class="place-attribution">
      <slot name="credit" />
      <a
        :aria-label="t('landing.days.credit')"
        href="https://www.openstreetmap.org/copyright"
        rel="noopener noreferrer"
        target="_blank"
      >© OpenStreetMap</a>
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
  overflow: hidden;
  --place-marker-x: 72%;
  --place-marker-y: 55%;
}
#place-atlas {
  background: #25473f;
  --atlas-block: #2f4d41;
  --atlas-park: #305740;
  --atlas-park-edge: #406247;
  --atlas-water: #2b6162;
  --atlas-water-edge: #427671;
  --atlas-stream: #517d77;
  --atlas-building: #3f5949;
  --atlas-building-edge: #475e4e;
  --atlas-minor: #72806a;
  --atlas-street-edge: #486153;
  --atlas-street: #94a38a;
  --atlas-arterial-edge: #536a58;
  --atlas-arterial: #b4b59b;
  --atlas-footway-edge: #58735b;
  --atlas-footway: #91a084;
  --atlas-steps: #afb599;
}
#place-atlas[data-measured="false"] #place-geography {
  translate: var(--place-marker-x) var(--place-marker-y);
}
.place-map-shade {
  pointer-events: none;
  background: linear-gradient(90deg,#14332ef9 4%,#14332ee8 24%,#14332e79 41%,transparent 64%);
}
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
.place-attribution, .atlas-scale {
  position: absolute;
  bottom: 18px;
  font-size: 10px;
  color: #e3eddb;
  line-height: 1.5;
}
.place-attribution {
  right: var(--gutter);
  display: flex;
  align-items: center;
  gap: 14px;
  border-radius: 3px;
  background: #17392fc9;
  padding: 3px 6px;
}
.place-attribution :deep(a) { color: inherit; text-underline-offset: 2px; }
.atlas-scale { left: max(var(--gutter),calc((100% - 1640px)/2)); font-variant-numeric: tabular-nums; }
.atlas-scale span { display: block; }
.atlas-scale i { display: block; height: 5px; border: solid #e5e8d2; border-width: 0 1px 1px; min-width: 25px; }

@media (max-width: 850px) {
  .place-map { --place-marker-x: 59%; --place-marker-y: 66%; }
  .place-map-shade { background: linear-gradient(180deg,#16392ff7 1%,#17392ff0 22%,#1d4036b5 39%,transparent 60%); }
  .place-cartography { top: auto; bottom: 68px; }
  .place-attribution { gap: 7px; font-size: 9px; }
}
@media (max-width: 590px) {
  .place-map { --place-marker-x: 52%; }
  .place-attribution { bottom: max(11px,env(safe-area-inset-bottom)); right: 12px; max-width: 72%; flex-wrap: wrap; justify-content: flex-end; gap: 0 7px; }
  .atlas-scale { left: 18px; bottom: 15px; }
}
</style>
