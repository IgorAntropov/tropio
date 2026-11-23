<script setup lang="ts">
import type { Point } from '../model/landing-days';
import { landingDays } from '../model/landing-days';
import {
  landingMapCamera,
  projectLandingLines,
} from '../model/landing-map-layout';
import {
  placeMeetingLabels,
  walkerLabelOpacity,
} from '../model/landing-meeting-labels';
import type { LabelBox } from '../model/landing-meeting-labels';
import { landingPlaces } from '../model/landing-places';
import { useLandingMapTransition } from './landing-map-transition';

const props = defineProps<{ dayIndex: number }>();
const emit = defineEmits<{ 'day-label-opacity': [opacity: number] }>();
const { t } = useI18n();
const transition = useLandingMapTransition();
const { view, preparationView } = transition;
const frame = useTemplateRef('frame');
const measureLabel = useTemplateRef('measure-label');
const day = computed(() => landingDays[props.dayIndex]!);
const lines = computed(() => projectLandingLines(day.value));
const stops = computed(() => [lines.value[0]![0]!, ...lines.value.map(line => line.at(-1)!)]);
const meetingIndex = computed(() => landingPlaces[day.value.district].stopIndex + 1);
const meetingName = computed(() => (meetingIndex.value + 1) + ' · ' + t(day.value.stopKeys[meetingIndex.value]!));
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
  labels: (LabelBox | undefined)[];
  dayLabel: LabelBox;
}>();
const walkerBox = computed<LabelBox | undefined>(() => {
  if (!view.value?.walkerVisible || !layout.value || !view.value.progress) {
    return;
  }
  const size = layout.value.width <= 590 ? 0.86 : 1;
  const [x, y] = view.value.walker;
  return {
    x: x - 14.8 * size,
    y: y - view.value.stopsOffset - 37.8 * size,
    width: 29.6 * size,
    height: 37.8 * size + 3.625,
  };
});
const dayLabelOpacity = computed(() => {
  const walker = walkerBox.value;
  const metrics = layout.value;
  return walker && metrics ? walkerLabelOpacity(walker, metrics.dayLabel, 8) : 1;
});
watch(dayLabelOpacity, opacity => emit('day-label-opacity', opacity));
const markers = computed(() => stops.value.map(([east, south], i) => {
  const camera = view.value;
  const label = layout.value?.labels[i];
  const x = camera ? camera.x + east * camera.scale : east;
  const y = camera ? camera.y + south * camera.scale : south;
  const meeting = i === meetingIndex.value;
  const numberOpacity = meeting ? 1 - (camera?.stationOpacity ?? 1) : 1;
  const walker = walkerBox.value;
  const margin = camera ? Math.max(1, 5 * Math.min(1, (1 - camera.progress) / 0.04)) : 5;
  const clearance = walker && label ? walkerLabelOpacity(walker, { ...label, x: label.x + x, y: label.y + y }, margin) : 1;
  return {
    x,
    y,
    label,
    numberOpacity,
    labelOpacity: numberOpacity * clearance,
  };
}));
const station = computed(() => markers.value[meetingIndex.value]!);

let measure: (() => void) | undefined;
let dispose: (() => void) | undefined;

onMounted(() => {
  const pane = frame.value!;
  const section = pane.closest('section')!;
  const story = section.closest('main')!;
  const windowBox = section.querySelector<HTMLElement>('#together-route-space')!;
  const places = story.querySelector<HTMLElement>('#place-map')!;
  const dayMap = story.querySelector<HTMLElement>('#route-map')!;
  const dayLabel = section.querySelector<HTMLElement>('#together-day-label')!;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const ruler = measureLabel.value!;
  function labelWidth(label: string, font: number, weight: number, spacing = 0) {
    ruler.setAttribute('font-size', String(font));
    ruler.setAttribute('font-weight', String(weight));
    ruler.setAttribute('letter-spacing', String(spacing));
    ruler.textContent = label;
    return ruler.getComputedTextLength();
  }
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
    const topPad = compact ? 76 : 65;
    const bottomPad = 46;
    const sidePad = compact ? 24 : Math.min(80, target.width * 0.13);
    const dayCamera = landingMapCamera(lines.value, dayMap.clientWidth, dayMap.clientHeight);
    const closeup = Math.min(3.2, Math.max(0.68, dayCamera.scale * (source.width <= 850 ? 2.6 : 2.15)));
    const { left, top, width, height } = bounds.value;
    const fit = Math.min((target.width - sidePad * 2) / Math.max(1, width), (target.height - topPad - bottomPad) / Math.max(1, height));
    const scale = Math.max(0.02, Math.min(fit, closeup * 0.68));
    const region = {
      x: target.left - area.left,
      y: target.top - area.top,
      width: target.width,
      height: target.height,
    };
    const x = region.x + target.width / 2 - (left + width / 2) * scale;
    const y = region.y + (target.height + topPad - bottomPad) / 2 - (top + height / 2) * scale;
    const sites: Point[] = stops.value.map(([px, py]) => [x + scale * px, y + scale * py]);
    const widths = day.value.stopKeys.map(key => labelWidth(t(key), font, 575) + 6);
    const headingWidth = labelWidth(t('landing.together.meeting'), 11.5, 650, -0.12);
    const placeWidth = labelWidth(meetingName.value, 10.5, 500, -0.12);
    widths[meetingIndex.value] = Math.ceil(Math.max(headingWidth, placeWidth)) + 18;
    const heading = dayLabel.getBoundingClientRect();
    layout.value = {
      width: area.width,
      height: area.height,
      font,
      labels: placeMeetingLabels(sites, widths, meetingIndex.value, font, region),
      dayLabel: {
        x: heading.left - area.left,
        y: heading.top - area.top,
        width: heading.width,
        height: heading.height,
      },
    };
    section.style.setProperty('--together-route-top', region.y + 'px');
    section.style.setProperty('--together-route-bottom', region.y + region.height + 'px');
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
    <svg class="label-measure" height="1" width="1">
      <text ref="measure-label" font-family="Inter,Arial,sans-serif" />
    </svg>
    <svg
      id="together-atlas"
      :class="{ 'together-overview': !view || !layout }"
      :data-day="props.dayIndex + 1"
      :data-progress="view?.progress ?? 1"
      :viewBox="view && layout ? `0 0 ${layout.width} ${layout.height}` : staticViewBox"
    >
      <template v-if="!view || !layout">
        <use href="#place-world" />
        <g v-for="([east, south], i) of stops" :key="i" :transform="`translate(${east} ${south})`">
          <circle
            :fill="i === meetingIndex ? '#f4c487' : '#215246'"
            :r="Math.max(bounds.width, bounds.height) * 0.025"
            stroke="#ffe7bc"
            stroke-width="2"
            vector-effect="non-scaling-stroke"
          />
          <text
            dominant-baseline="central"
            :fill="i === meetingIndex ? '#173e34' : '#fff5df'"
            :font-size="Math.max(bounds.width, bounds.height) * 0.035"
            font-weight="700"
            text-anchor="middle"
          >{{ i + 1 }}</text>
        </g>
      </template>
      <template v-else>
        <g id="together-map-camera" :transform="preparationView?.crossing ? preparationView.togetherTransform : view.togetherTransform">
          <use :href="preparationView?.crossing ? '#place-world' : '#place-geography'" />
        </g>
        <g
          v-if="preparationView"
          id="together-preparation-lines"
          :opacity="preparationView.overlayOpacity"
          :transform="preparationView.togetherTransform"
        ><use href="#preparation-linework" /></g>
        <g
          id="together-map-stops"
          font-family="Inter,Arial,sans-serif"
          :opacity="view.stopOpacity * (preparationView?.meetingOpacity ?? 1)"
          :transform="preparationView?.stopsTransform"
        >
          <g
            v-for="(marker, i) of markers"
            :key="i"
            :data-together-stop="i + 1"
            :transform="`translate(${marker.x} ${marker.y})`"
          >
            <circle
              :fill="i === stops.length - 1 ? '#f4c487' : '#215246'"
              :opacity="marker.numberOpacity"
              r="9.5"
              stroke="#ffe7bc"
              stroke-width="1.9"
            />
            <text
              :fill="i === stops.length - 1 ? '#173e34' : '#fff5df'"
              font-size="10.5"
              font-weight="700"
              :opacity="marker.numberOpacity"
              text-anchor="middle"
              y="3.4"
            >{{ i + 1 }}</text>
            <text
              v-if="marker.label"
              fill="#fff4d9"
              :font-size="layout.font"
              font-weight="575"
              :opacity="marker.labelOpacity"
              paint-order="stroke fill"
              stroke="#274c3e"
              stroke-linejoin="round"
              stroke-width="3.8"
              :x="marker.label.x + 3"
              :y="marker.label.y + marker.label.height - 4"
            >{{ t(day.stopKeys[i]!) }}</text>
          </g>
          <g id="group-station" :opacity="view.stationOpacity" :transform="`translate(${station.x} ${station.y})`">
            <circle
              fill="#20473d"
              r="15"
              stroke="#ffdea6"
              stroke-width="1.8"
            />
            <circle fill="#f4c487" r="10.3" />
            <g v-if="station.label" id="group-station-caption" :transform="`translate(${station.label.x} ${station.label.y})`">
              <rect
                fill="#163c34"
                height="37"
                rx="6"
                stroke="#d7be9211"
                :width="station.label.width"
              />
              <text
                fill="#ffdfb2"
                font-size="11.5"
                font-weight="650"
                x="9"
                y="14"
              >{{ t('landing.together.meeting') }}</text>
              <text
                id="group-station-place"
                fill="#e2e8da"
                font-size="10.5"
                font-weight="500"
                x="9"
                y="28"
              >{{ meetingName }}</text>
            </g>
          </g>
        </g>
        <use v-if="preparationView?.crossing" href="#preparation-stops" :transform="`translate(0 ${preparationView.stopsOffset})`" />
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
.label-measure { position: absolute; visibility: hidden; }
#together-atlas.together-overview {
  position: absolute;
  left: 52%;
  top: 23%;
  width: 40%;
  height: 54%;
  overflow: visible;
}
#group-station-caption { letter-spacing: -.12px; }
@media (max-width: 850px) {
  #together-atlas.together-overview { left: 8%; top: 28.5%; width: 84%; height: 21.5%; }
}
</style>
