<script setup lang="ts">
import type { LandingDay } from '../model/landing-days';
import { layoutLandingMap } from '../model/landing-map-layout';
import atlas from './assets/tomsk-map.svg?url';

const props = defineProps<{ day: LandingDay }>();
const { t } = useI18n();
const frame = useTemplateRef('frame');
const size = shallowRef({ width: 740, height: 610 });
const textMeasure = shallowRef<CanvasRenderingContext2D | null>(null);
const names = computed(() => props.day.stopKeys.map(key => t(key)));
const fontSize = computed(() => size.value.width < 460 ? 11 : 12);
const geometry = computed(() => {
  const widths = names.value.map((name) => {
    if (!textMeasure.value) {
      return name.length * 6.3;
    }
    textMeasure.value.font = '570 ' + fontSize.value + 'px Inter, Arial, sans-serif';
    return textMeasure.value.measureText(name).width;
  });
  return layoutLandingMap(props.day, size.value.width, size.value.height, names.value, widths);
});
const waterRows = computed(() => props.day.district === 'lake-walk' ? t('landing.days.lake').split(' ') : [t('landing.days.river')]);
let observer: ResizeObserver | undefined;
onMounted(() => {
  function measure() {
    if (frame.value && frame.value.clientWidth && frame.value.clientHeight) {
      size.value = { width: frame.value.clientWidth, height: frame.value.clientHeight };
    }
  }
  measure();
  observer = new ResizeObserver(measure);
  observer.observe(frame.value!);
  void document.fonts.ready.then(() => {
    if (frame.value) {
      textMeasure.value = document.createElement('canvas').getContext('2d');
    }
  });
});
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <figure :aria-label="t('landing.days.map')" class="map-sheet">
    <div id="route-map" ref="frame" class="route-map">
      <svg
        :aria-label="[t(day.titleKey), ...names].join(', ')"
        class="route-art"
        role="img"
        :viewBox="`0 0 ${size.width} ${size.height}`"
      >
        <g
          stroke-linecap="round"
          stroke-linejoin="round"
          :transform="`scale(${geometry.scale}) translate(${-geometry.left} ${-geometry.top})`"
        >
          <use :href="atlas + '#tomsk'" />
          <use :href="atlas + '#' + day.district" />
          <path
            :d="geometry.route"
            fill="none"
            stroke="#f9faf1"
            stroke-width="8"
            vector-effect="non-scaling-stroke"
          />
          <path
            :d="geometry.route"
            data-route="active"
            fill="none"
            stroke="#167767"
            stroke-width="4.7"
            vector-effect="non-scaling-stroke"
          />
        </g>
        <g
          fill="#334d40"
          :font-size="fontSize"
          font-weight="570"
          paint-order="stroke fill"
          stroke="#f5f5e9"
          stroke-linejoin="round"
          stroke-width="3"
        >
          <text
            v-for="label in geometry.labels"
            :key="label.text"
            :x="label.x"
            :y="label.y"
          >{{ label.text }}</text>
        </g>
        <g
          v-if="geometry.waterLabel"
          fill="#437779"
          :font-size="waterRows.length > 1 ? 10.5 : 12"
          font-style="italic"
          font-weight="520"
          paint-order="stroke fill"
          stroke="#c0e0dc"
          stroke-width="1.5"
          text-anchor="middle"
        >
          <text
            v-for="(row, index) in waterRows"
            :key="row"
            :x="geometry.waterLabel[0]"
            :y="geometry.waterLabel[1] + 4 + (index - (waterRows.length - 1) / 2) * 11"
          >{{ row }}</text>
        </g>
        <text
          v-if="geometry.showCity"
          fill="#6c796f"
          font-size="11"
          font-weight="600"
          letter-spacing="1"
          text-anchor="middle"
          :x="geometry.city[0]"
          :y="geometry.city[1]"
        >{{ t('landing.days.city') }}</text>
        <g
          v-for="([x, y], index) in geometry.markers"
          :key="index"
          :data-waypoint="index + 1"
          :transform="`translate(${x} ${y})`"
        >
          <circle
            :fill="index === names.length - 1 ? '#ffac4c' : '#146e60'"
            r="10.5"
            stroke="#fffbed"
            stroke-width="2.6"
          />
          <text
            :fill="index === names.length - 1 ? '#133e39' : '#fffef4'"
            font-size="10.8"
            font-weight="720"
            text-anchor="middle"
            y="3.7"
          >{{ index + 1 }}</text>
        </g>
        <g text-anchor="middle" :transform="`translate(${size.width - 27} 15)`">
          <text
            fill="#41534c"
            font-size="10"
            font-weight="650"
            y="8"
          >{{ t('landing.days.north') }}</text>
          <path
            d="M0 12 -5 26 0 23 5 26Z"
            fill="#f7f6e9"
            stroke="#627467"
            stroke-width="1"
          />
          <path d="M0 12 -5 26 0 23Z" fill="#476051" />
        </g>
        <g
          fill="#354d42"
          font-size="10"
          font-weight="600"
          paint-order="stroke fill"
          stroke="#f2f3e7"
          stroke-width="3"
          :transform="`translate(14 ${size.height - 10})`"
        >
          <text y="-6">{{ t('landing.days.metres', { value: geometry.metres }) }}</text>
          <path
            :d="`M0 -3V0H${Math.round(geometry.metres * geometry.scale)}V-3`"
            fill="none"
            stroke="#435747"
            stroke-width="1.5"
          />
        </g>
      </svg>
      <a
        :aria-label="t('landing.days.credit')"
        class="map-credit"
        href="https://www.openstreetmap.org/copyright"
        rel="noopener noreferrer"
        target="_blank"
      >© OpenStreetMap</a>
    </div>
  </figure>
</template>

<style scoped>
.route-map, .route-art { position: absolute; inset: 0; width: 100%; height: 100%; }
.route-art { display: block; background: #e9eddf; }
.map-credit { position: absolute; right: 0; bottom: 0; padding: 1px 6px; color: #4a5b4e; background: #f4f4e9e6; font: 10px/1.4 Inter, Arial, sans-serif; letter-spacing: 0; text-decoration: underline; text-underline-offset: 2px; }
.map-credit:focus-visible { outline: 3px solid #a44c13; outline-offset: -2px; }
</style>
