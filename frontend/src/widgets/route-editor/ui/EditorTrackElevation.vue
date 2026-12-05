<script setup lang="ts">
import {
  computed,
  ref,
  watch,
} from 'vue';
import { UiSkeleton } from '@fsd/shared/ui/kit';
import type { EditorTrack } from '../types';
import type { drawElevationChart } from './elevation-chart';
import {
  distanceLabel,
  useEditorCopy,
} from './presentation';

const props = defineProps<{ track: EditorTrack }>();
const { t } = useEditorCopy();
const plot = ref<HTMLDivElement>();
const status = ref<'loading' | 'ready' | 'error'>('loading');
const profile = computed(() => props.track.status === 'ready' ? props.track.elevation_profile : undefined);
const hasElevation = computed(() => Boolean(profile.value?.profile.some(sample => sample.elevation_m !== null)));
const formatElevation = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const range = computed(() => {
  const low = profile.value?.min_elevation_m;
  const high = profile.value?.max_elevation_m;
  if (low == null || high == null) {
    return '';
  }
  const start = formatElevation.format(low);
  const end = formatElevation.format(high);
  return start === end ? `${start} м` : `${start}–${end} м`;
});
const summary = computed(() => {
  const up = profile.value?.ascent_m;
  const down = profile.value?.descent_m;
  return up == null || down == null || profile.value?.profile.some(sample => sample.elevation_m === null)
    ? t('elevationIncomplete')
    : t('elevation', { up: distanceLabel(up), down: distanceLabel(down) });
});

watch([plot, profile], async ([element, elevation], _old, onCleanup) => {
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
          :aria-label="t('elevationChartLabel')"
          class="editor-elevation-canvas"
          role="img"
        />
        <UiSkeleton v-if="status === 'loading'" class="editor-elevation-loading" />
        <p v-else-if="status === 'error'" class="editor-elevation-error editor-support" role="status">{{ t('elevationChartError') }}</p>
      </div>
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
