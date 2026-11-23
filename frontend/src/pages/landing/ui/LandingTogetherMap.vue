<script setup lang="ts">
import type { Point } from '../model/landing-days';
import { landingDays } from '../model/landing-days';
import {
  landingMapCamera,
  projectLandingLines,
} from '../model/landing-map-layout';
import { landingPlaces } from '../model/landing-places';
import { useLandingMapTransition } from './landing-map-transition';

const props = defineProps<{ dayIndex: number }>();
const { t } = useI18n();
const transition = useLandingMapTransition();
const { view } = transition;
const frame = useTemplateRef('frame');
const day = computed(() => landingDays[props.dayIndex]!);
const lines = computed(() => projectLandingLines(day.value));
const stops = computed(() => [lines.value[0]![0]!, ...lines.value.map(line => line.at(-1)!)]);
const bounds = computed(() => {
  const points = lines.value.flat();
  const xs = points.map(point => point[0]);
  const ys = points.map(point => point[1]);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return {
    left,
    top,
    width: Math.max(...xs) - left,
    height: Math.max(...ys) - top,
  };
});
const staticViewBox = computed(() => {
  const { left, top, width, height } = bounds.value;
  const padding = Math.max(width, height) * 0.11;
  return [left - padding, top - padding, width + 2 * padding, height + 2 * padding].join(' ');
});
const layout = shallowRef<{
  width: number;
  height: number;
  font: number;
  labels: (Point | undefined)[];
}>();
interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function labelOffsets(sites: Point[], widths: number[], font: number, region: Box) {
  const occupied = sites.map(([x, y]) => ({
    left: x - 11,
    top: y - 11,
    right: x + 11,
    bottom: y + 11,
  }));
  return sites.map(([x, y], index): Point | undefined => {
    const width = widths[index]!;
    const choices = [
      [15, 3], [-width - 15, 3], [-width / 2, -16], [-width / 2, font + 16],
      [15, -11], [-width - 15, -11], [15, font + 10], [-width - 15, font + 10],
    ] as const;
    for (const [dx, dy] of choices) {
      const left = Math.min(region.right - width - 2, Math.max(region.left + 2, x + dx));
      const right = left + width;
      const bottom = y + dy + 3;
      const top = bottom - font - 4;
      if (top < region.top + 28 || bottom > region.bottom || occupied.some(box => box.left < right && left < box.right && box.top < bottom && top < box.bottom)) {
        continue;
      }
      occupied.push({
        left: left - 2,
        top: top - 2,
        right: right + 2,
        bottom: bottom + 2,
      });
      return [left - x, dy];
    }
  });
}

let measure: (() => void) | undefined;
let dispose: (() => void) | undefined;

onMounted(() => {
  const pane = frame.value!;
  const section = pane.closest('section')!;
  const story = section.closest('main')!;
  const windowBox = section.querySelector<HTMLElement>('#together-route-space')!;
  const places = story.querySelector<HTMLElement>('#place-map')!;
  const dayMap = story.querySelector<HTMLElement>('#route-map')!;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const text = document.createElement('canvas').getContext('2d')!;
  let nextFrame = 0;
  function position() {
    nextFrame = 0;
    transition.scroll.value = window.scrollY;
  }
  function schedule() {
    if (!nextFrame) {
      nextFrame = requestAnimationFrame(position);
    }
  }
  measure = () => {
    const area = pane.getBoundingClientRect();
    const target = windowBox.getBoundingClientRect();
    const source = places.getBoundingClientRect();
    const viewport = document.documentElement.clientHeight;
    if (!target.width || !target.height || !area.width || !area.height) {
      return;
    }
    const compact = area.width < 600;
    const font = compact ? 10.5 : 12.5;
    const topPad = compact ? 39 : 48;
    const bottomPad = 46;
    const sidePad = compact ? 24 : Math.min(80, target.width * 0.13);
    const dayCamera = landingMapCamera(lines.value, dayMap.clientWidth, dayMap.clientHeight);
    const closeup = Math.min(3.2, Math.max(0.68, dayCamera.scale * (source.width <= 850 ? 2.6 : 2.15)));
    const { left, top, width, height } = bounds.value;
    const fit = Math.min((target.width - sidePad * 2) / Math.max(1, width), (target.height - topPad - bottomPad) / Math.max(1, height));
    const scale = Math.max(0.02, Math.min(fit, closeup * 0.68));
    const region = {
      left: target.left - area.left,
      top: target.top - area.top,
      right: target.right - area.left,
      bottom: target.bottom - area.top,
    };
    const x = region.left + target.width / 2 - (left + width / 2) * scale;
    const y = region.top + (target.height + topPad - bottomPad) / 2 - (top + height / 2) * scale;
    text.font = '575 ' + font + 'px Inter, Arial, sans-serif';
    const sites: Point[] = stops.value.map(([px, py]) => [x + scale * px, y + scale * py]);
    const widths = day.value.stopKeys.map(key => text.measureText(t(key)).width + 3);
    layout.value = {
      width: area.width,
      height: area.height,
      font,
      labels: labelOffsets(sites, widths, font, region),
    };
    section.style.setProperty('--together-route-top', region.top + 'px');
    section.style.setProperty('--together-route-bottom', region.bottom + 'px');
    transition.reduced.value = motion.matches;
    const targetTop = window.scrollY + area.top;
    const sourceTop = window.scrollY + source.top;
    transition.overview.value = {
      x,
      y,
      scale,
      origin: stops.value[landingPlaces[day.value.district].stopIndex]!,
      sourceTop,
      targetTop,
      departure: Math.max(sourceTop, targetTop - viewport),
    };
    position();
  };
  const observer = new ResizeObserver(measure);
  for (const element of [story, section, windowBox, places, dayMap]) {
    observer.observe(element);
  }
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', measure);
  window.addEventListener('pageshow', measure);
  document.fonts.addEventListener('loadingdone', measure);
  motion.addEventListener('change', measure);
  measure();
  dispose = () => {
    observer.disconnect();
    cancelAnimationFrame(nextFrame);
    window.removeEventListener('scroll', schedule);
    window.removeEventListener('resize', measure!);
    window.removeEventListener('pageshow', measure!);
    document.fonts.removeEventListener('loadingdone', measure!);
    motion.removeEventListener('change', measure!);
    section.style.removeProperty('--together-route-top');
    section.style.removeProperty('--together-route-bottom');
    transition.overview.value = undefined;
  };
});
watch(day, () => measure?.(), { flush: 'post' });
onBeforeUnmount(() => dispose?.());
</script>

<template>
  <div id="together-map" ref="frame" aria-hidden="true">
    <svg
      id="together-atlas"
      :class="{ 'together-overview': !view || !layout }"
      :data-day="props.dayIndex + 1"
      :data-progress="view?.progress ?? 1"
      :viewBox="view && layout ? `0 0 ${layout.width} ${layout.height}` : staticViewBox"
    >
      <template v-if="!view || !layout">
        <use href="#place-world" />
        <circle
          v-for="([east, south], index) of stops"
          :key="index"
          :cx="east"
          :cy="south"
          fill="#215246"
          :r="Math.max(bounds.width, bounds.height) * 0.016"
          stroke="#ffe7bc"
          stroke-width="2"
          vector-effect="non-scaling-stroke"
        />
      </template>
      <template v-else>
        <g id="together-map-camera" :transform="view.togetherTransform"><use href="#place-geography" /></g>
        <g id="together-map-stops" font-family="Inter,Arial,sans-serif" :opacity="view.stopOpacity">
          <g
            v-for="([x, y], i) of stops"
            :key="i"
            :data-together-stop="i + 1"
            :transform="`translate(${view.x + view.scale * x} ${view.y + view.scale * y})`"
          >
            <circle
              :fill="i === stops.length - 1 ? '#f4c487' : '#215246'"
              r="9.5"
              stroke="#ffe7bc"
              stroke-width="1.9"
            />
            <text
              :fill="i === stops.length - 1 ? '#173e34' : '#fff5df'"
              font-size="10.5"
              font-weight="700"
              text-anchor="middle"
              y="3.4"
            >{{ i + 1 }}</text>
            <text
              v-if="layout.labels[i]"
              fill="#fff4d9"
              :font-size="layout.font"
              font-weight="575"
              paint-order="stroke fill"
              stroke="#274c3e"
              stroke-linejoin="round"
              stroke-width="3.8"
              :x="layout.labels[i]![0]"
              :y="layout.labels[i]![1]"
            >{{ t(day.stopKeys[i]!) }}</text>
          </g>
        </g>
      </template>
    </svg>
  </div>
</template>

<style scoped>
#together-map {
  position: absolute;
  inset: 0;
  overflow: hidden;
  overflow-anchor: none;
  pointer-events: none;
  background: #25473f;
}
#together-atlas {
  display: block;
  width: 100%;
  height: 100%;
  stroke-linecap: round;
  stroke-linejoin: round;
}
#together-atlas.together-overview {
  position: absolute;
  left: 52%;
  top: 23%;
  width: 40%;
  height: 54%;
  overflow: visible;
}
@media (max-width: 850px) {
  #together-atlas.together-overview { left: 8%; top: 26%; width: 84%; height: 25%; }
}
</style>
