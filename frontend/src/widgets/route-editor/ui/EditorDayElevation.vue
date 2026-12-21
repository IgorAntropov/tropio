<script setup lang="ts">
import {
  computed,
  useTemplateRef,
  watch,
} from 'vue';
import {
  UiButton,
  UiDialog,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { dayElevationProfile } from '../model/day-elevation';
import type {
  EditorDayElevation,
  EditorDayElevationCalculation,
} from '../types';
import EditorElevation from './EditorElevation.vue';
import {
  distanceLabel,
  useEditorCopy,
} from './presentation';

const props = defineProps<{ state: EditorDayElevation; dayLabel: string; calculation?: EditorDayElevationCalculation }>();
const emit = defineEmits<{ close: []; retry: []; calculate: []; retryCalculation: []; reloadRoute: [] }>();
const { t } = useEditorCopy();
const tracks = computed(() => props.state.status === 'ready' ? props.state.tracks : []);
const distance = computed(() => tracks.value.reduce((sum, track) => sum + track.distance_m, 0));
const elevation = computed(() => dayElevationProfile(tracks.value));
const hasMissingHeights = computed(() => elevation.value?.profile.some((sample, index, profile) => {
  const before = profile[index - 1]?.distance_m ?? sample.distance_m;
  const after = profile[index + 1]?.distance_m ?? sample.distance_m;
  return sample.elevation_m === null && before !== after;
}));
const calculationLabel = computed(() => elevation.value ? 'dayElevationFillMissing' : 'dayElevationCalculate');
const calculationStatus = useTemplateRef<HTMLParagraphElement>('calculation-status');
watch(() => props.calculation?.result, (result) => {
  if (result === 'updated' && !props.calculation?.hasCandidates) {
    calculationStatus.value?.focus({ preventScroll: true });
  }
}, { flush: 'post' });
</script>

<template>
  <UiDialog
    class="editor-dialog"
    :model-value="true"
    :subtitle="dayLabel"
    :title="t('dayElevationTitle')"
    @update:model-value="!$event && emit('close')"
  >
    <div class="editor-day-elevation">
      <div v-if="state.status === 'loading'" aria-busy="true" class="editor-day-elevation-loading">
        <span class="tk-sr-only" role="status">{{ t('dayElevationLoading') }}</span>
        <UiSkeleton class="editor-day-elevation-caption" />
        <UiSkeleton class="editor-day-elevation-plot" />
        <UiSkeleton class="editor-day-elevation-caption" />
      </div>
      <div v-else-if="state.status === 'error'" class="editor-day-elevation-error">
        <p class="editor-support" role="alert">{{ state.issue }}</p>
        <UiButton @click="emit('retry')">{{ t('retry') }}</UiButton>
      </div>
      <template v-else>
        <div class="editor-day-elevation-preview">
          <p class="editor-day-elevation-distance">{{ t('dayElevationDistance', { distance: distanceLabel(distance) }) }}</p>
          <EditorElevation
            :chart-label="t('dayElevationChartLabel')"
            :incomplete-summary="hasMissingHeights ? t('dayElevationPartial') : undefined"
            :profile="elevation"
          />
        </div>
        <div v-if="calculation?.hasCandidates || calculation?.result" class="editor-day-elevation-actions">
          <div v-if="calculation?.hasCandidates" class="editor-day-elevation-buttons">
            <UiButton
              :disabled="!calculation.enabled && !calculation.canRetry"
              :loading="calculation.busy"
              @click="calculation.canRetry ? emit('retryCalculation') : emit('calculate')"
            >{{ t(calculation.canRetry ? 'retry' : calculationLabel) }}</UiButton>
            <UiButton
              v-if="calculation.canRetry"
              variant="ghost"
              @click="emit('reloadRoute')"
            >{{ t('dayElevationReloadRoute') }}</UiButton>
          </div>
          <p v-if="calculation?.issue" class="editor-support" role="alert">{{ calculation.issue }}</p>
          <p
            v-else
            ref="calculation-status"
            class="editor-support"
            role="status"
            :tabindex="calculation?.result === 'updated' && !calculation.hasCandidates ? -1 : undefined"
          >
            <template v-if="calculation?.busy">{{ t('dayElevationCalculating') }}</template>
            <template v-else-if="calculation?.result === 'no-data'">{{ t('dayElevationNoData') }}</template>
            <template v-else-if="calculation?.result === 'updated'">{{ t('dayElevationUpdated') }}</template>
          </p>
        </div>
      </template>
    </div>
  </UiDialog>
</template>

<style scoped>
.editor-day-elevation, .editor-day-elevation-loading, .editor-day-elevation-error, .editor-day-elevation-preview {
  display: grid;
  align-content: start;
  gap: var(--tk-space-3);
}

.editor-day-elevation {
  min-block-size: 21.5rem;
}

.editor-day-elevation-preview {
  min-block-size: 16rem;
}

.editor-day-elevation-error {
  justify-items: start;
}

.editor-day-elevation-actions {
  display: grid;
  justify-items: start;
  gap: var(--tk-space-2);
}

.editor-day-elevation-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--tk-space-2);
}

.editor-day-elevation-actions > p {
  min-block-size: 1.5rem;
  margin: 0;
}

.editor-day-elevation-distance {
  margin: 0;
  color: var(--tk-muted);
  font-size: var(--tk-text-base);
}

.editor-day-elevation-caption {
  inline-size: 8rem;
}

.editor-day-elevation-loading > .editor-day-elevation-plot {
  block-size: 152px;
}
</style>
