<script setup lang="ts">
import { computed } from 'vue';
import AdminIcon from './AdminIcon.vue';

const props = defineProps<{ report?: boolean; metric?: number }>();
const range = defineModel<number>({ default: 0 });

const metrics = [
  { title: 'Публикации', legend: 'Путешествия опубликованы', series: [[2, 4, 3, 5, 4, 7, 6], [4, 7, 5, 10, 9, 13, 11]] },
  { title: 'Снятия с публикации', legend: 'Путешествия сняты с публикации', series: [[0, 1, 0, 2, 1, 0, 1], [1, 2, 1, 3, 2, 4, 2]] },
  { title: 'Разделения треков', legend: 'Сохранены разделения треков', series: [[1, 3, 6, 4, 6, 8, 7], [4, 7, 11, 9, 13, 18, 16]] },
];
const days = ['17 ноя', '18 ноя', '19 ноя', '20 ноя', '21 ноя', '22 ноя', '23 ноя'];
const month = ['27 окт', '1 ноя', '6 ноя', '11 ноя', '16 ноя', '21 ноя', '23 ноя'];
const longRange = computed(() => props.report && range.value === 1);
const metric = computed(() => metrics[props.metric ?? 0] ?? metrics[0]!);
const values = computed(() => metric.value.series[longRange.value ? 1 : 0] ?? []);
const maximum = computed(() => Math.max(3, Math.ceil(Math.max(...values.value) / 3) * 3));
const ticks = computed(() => longRange.value ? month : days);
const points = computed(() => values.value.map((value, index) => [index * 100, 150 - Math.round(value * 150 / maximum.value)] as const));
const line = computed(() => points.value.map(pair => pair.join(',')).join(' '));
</script>

<template>
  <section class="panel" :class="{ 'large-chart': report }">
    <div class="panel-head">
      <div><h2>{{ metric.title }}</h2><p>Последние {{ longRange ? '30 дней' : '7 дней' }}</p></div>
      <label v-if="report">
        <span class="visually-hidden">Период отчёта</span>
        <select id="report-period" v-model.number="range" class="select">
          <option :value="0">7 дней</option>
          <option :value="1">30 дней</option>
        </select>
      </label>
      <a
        v-else
        class="text-link"
        data-route="analytics"
        href="#analytics"
      >
        Все метрики <AdminIcon name="right" :size="16" />
      </a>
    </div>
    <div class="chart">
      <div class="chart-key"><i />{{ metric.legend }}</div>
      <div class="chart-body">
        <div aria-hidden="true" class="chart-y">
          <span v-for="level in [3, 2, 1, 0]" :key="level">{{ Math.round(maximum * level / 3) }}</span>
        </div>
        <svg
          :aria-label="`${metric.legend} за период, ${values.join(', ')}`"
          preserveAspectRatio="none"
          role="img"
          viewBox="0 0 600 150"
        >
          <polygon fill="#deece2" :points="`0,150 ${line} 600,150`" />
          <polyline
            fill="none"
            :points="line"
            stroke="#0b655f"
            stroke-linejoin="round"
            stroke-width="2"
            vector-effect="non-scaling-stroke"
          />
          <circle
            v-for="([x, y], index) in points"
            :key="x"
            :cx="x"
            :cy="y"
            fill="#f8f8ec"
            r="4"
            stroke="#0b655f"
            stroke-width="1.5"
            vector-effect="non-scaling-stroke"
          ><title>{{ ticks[index] }} · {{ values[index] }}</title></circle>
        </svg>
      </div>
      <div class="chart-x"><span v-for="index in [0, 2, 4, 6]" :key="index">{{ ticks[index] }}</span></div>
    </div>
  </section>
</template>
