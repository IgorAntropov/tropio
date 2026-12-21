<script setup lang="ts">
import {
  computed,
  ref,
  watch,
} from 'vue';
import { UiSkeleton } from '@fsd/shared/ui/kit';
import type { EditorElevationProfile } from '../types';
import type { drawElevationChart } from './elevation-chart';
import {
  distanceLabel,
  useEditorCopy,
} from './presentation';

const props = defineProps<{
  profile?: EditorElevationProfile;
  chartLabel?: string;
  distanceAxisLabel?: string;
  incompleteSummary?: string;
}>();
const { t } = useEditorCopy();
const plot = ref<HTMLDivElement>();
const status = ref<'loading' | 'ready' | 'error'>('loading');
const hasElevation = computed(() => Boolean(props.profile?.profile.some(sample => sample.elevation_m !== null)));
const formatElevation = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const range = computed(() => {
  const low = props.profile?.min_elevation_m;
  const high = props.profile?.max_elevation_m;
  if (low == null || high == null) {
    return '';
  }
  const start = formatElevation.format(low);
  const end = formatElevation.format(high);
  return start === end ? `${start} м` : `${start}–${end} м`;
});
const summary = computed(() => {
  const up = props.profile?.ascent_m;
  const down = props.profile?.descent_m;
  return up == null || down == null || props.profile?.profile.some(sample => sample.elevation_m === null)
    ? props.incompleteSummary ?? t('elevationIncomplete')
    : t('elevation', { up: distanceLabel(up), down: distanceLabel(down) });
});

watch([plot, () => props.profile], async ([element, elevation], _old, onCleanup) => {
  if (!element || !elevation) {
    return;
  }
  let chart: ReturnType<typeof drawElevationChart> | undefined;
  let observer: ResizeObserver | undefined;
  let cancelled = false;
  onCleanup(() => {
    cancelled = true;
    observer?.disconnect();
    chart?.dispose();
  });
  status.value = 'loading';

  function showError() {
    observer?.disconnect();
    chart?.dispose();
    chart = undefined;
    status.value = 'error';
  }

  try {
    const { drawElevationChart: draw } = await import('./elevation-chart');
    if (cancelled) {
      return;
    }
    observer = new ResizeObserver(() => {
      try {
        if (chart) {
          chart.resize();
        }
        else if (element.clientWidth > 0) {
          chart = draw(element, elevation.profile);
          status.value = 'ready';
        }
      }
      catch {
        showError();
      }
    });
    observer.observe(element);
  }
  catch {
    if (!cancelled) {
      showError();
    }
  }
}, { flush: 'post' });
</script>

<template>
  <section class="editor-elevation">
    <div class="editor-elevation-header">
      <h3>{{ t('elevationProfile') }}</h3>
      <span v-if="hasElevation && range">{{ range }}</span>
    </div>
    <template v-if="hasElevation">
      <div :aria-busy="status === 'loading' || undefined" class="editor-elevation-plot">
        <div
          ref="plot"
          :aria-hidden="status !== 'ready' || undefined"
          :aria-label="chartLabel ?? t('elevationChartLabel')"
          class="editor-elevation-canvas"
          role="img"
        />
        <UiSkeleton v-if="status === 'loading'" class="editor-elevation-loading" />
        <p v-else-if="status === 'error'" class="editor-elevation-error editor-support" role="status">{{ t('elevationChartError') }}</p>
      </div>
      <p v-if="status === 'ready' && distanceAxisLabel" class="editor-elevation-axis-label editor-support">{{ distanceAxisLabel }}</p>
      <p class="editor-support">{{ summary }}</p>
    </template>
    <p v-else class="editor-support">{{ t('elevationMissing') }}</p>
  </section>
</template>

<style scoped>
.editor-elevation {
  display: grid;
  gap: var(--tk-space-2);
  min-inline-size: 0;
}

.editor-elevation-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  column-gap: var(--tk-space-3);
}

.editor-elevation-header h3 {
  margin: 0;
  color: var(--tk-ink);
  font-size: var(--tk-text-base);
  font-weight: 650;
}

.editor-elevation-header span {
  color: var(--tk-muted);
  font-size: var(--tk-text-sm);
  font-variant-numeric: tabular-nums;
}

.editor-elevation-plot {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: color-mix(in srgb, var(--tk-surface) 82%, var(--tk-raised));
}

.editor-elevation-canvas {
  block-size: 152px;
  inline-size: 100%;
}

.editor-elevation-axis-label {
  font-size: var(--tk-text-sm);
  text-align: center;
}

.editor-elevation-loading, .editor-elevation-error {
  position: absolute;
  inset: var(--tk-space-3);
}

.editor-elevation-plot > .editor-elevation-loading {
  block-size: auto;
}

.editor-elevation-error {
  display: grid;
  place-content: center;
  text-align: center;
}
</style>
