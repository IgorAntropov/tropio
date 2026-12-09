<script setup lang="ts">
import {
  computed,
  nextTick,
  useTemplateRef,
  watch,
} from 'vue';
import {
  UiButton,
  UiDialog,
  UiScrollArea,
  UiSelect,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import type { EditorPoiReplacementModel } from '../types';
import EditorIssue from './EditorIssue.vue';
import EditorPoiMatch from './EditorPoiMatch.vue';

const props = defineProps<{ model: EditorPoiReplacementModel; onMap?: boolean }>();
const emit = defineEmits<{
  close: [];
  changeTarget: [];
  retry: [];
  selectDay: [id: string];
  showMap: [];
  confirm: [];
}>();
const mapButton = useTemplateRef<InstanceType<typeof UiButton>>('mapButton');
const dayOptions = computed(() => (props.model.days ?? []).map(day => ({
  label: day.label,
  value: day.routeId,
})));
const selectedDay = computed(() => props.model.days?.find(day => day.routeId === props.model.selectedRouteId)
  ?? props.model.days?.[0]);
const restrictedDays = computed(() => props.model.days?.filter(day => day.publicationRestricted).map(day => day.label) ?? []);
const problems = computed(() => props.model.days?.flatMap(day => day.issue ? [{ routeId: day.routeId, text: `${day.label} · ${day.issue}` }] : []) ?? []);
const canShowMap = computed(() => props.model.status === 'ready' && !!props.model.source && !!props.model.target);

watch(() => props.onMap, async (showing, wasShowing) => {
  if (!showing && wasShowing) {
    await nextTick();
    mapButton.value?.$el.focus({ preventScroll: true });
  }
});
</script>

<template>
  <UiDialog
    class="editor-dialog editor-poi-replacement"
    :model-value="!onMap"
    :persistent="model.busy"
    title="Заменить POI в поездке"
    @update:model-value="!$event && !onMap && emit('close')"
  >
    <UiScrollArea aria-label="Изменения в поездке" class="editor-poi-replacement-body" role="region">
      <div class="editor-poi-replacement-content">
        <p v-if="model.status === 'loading'" class="tk-sr-only" role="status">Готовим предпросмотр замены…</p>
        <EditorIssue v-if="model.issue" compact :issue="model.issue" />
        <div class="editor-poi-replacement-places">
          <div v-if="model.source || model.status === 'loading'" class="editor-poi-replacement-place">
            <h3>Исходное место</h3>
            <EditorPoiMatch v-if="model.source" :match="model.source" />
            <UiSkeleton v-else class="editor-poi-replacement-card-skeleton" />
          </div>
          <div v-if="model.target || model.status === 'loading'" class="editor-poi-replacement-place">
            <h3>Выбранное место</h3>
            <EditorPoiMatch v-if="model.target" :match="model.target" />
            <UiSkeleton v-else class="editor-poi-replacement-card-skeleton" />
          </div>
        </div>
        <UiSkeleton v-if="model.status === 'loading'" class="editor-poi-replacement-days-skeleton" />
        <UiButton v-else-if="model.status === 'error'" variant="secondary" @click="emit('retry')">
          Повторить предпросмотр
        </UiButton>
        <template v-else>
          <p v-if="model.replacesMarker" class="editor-support">Метка в слое «В этом путешествии» будет заменена.</p>
          <template v-if="selectedDay">
            <UiSelect
              v-if="dayOptions.length > 1"
              :disabled="model.busy"
              label="Затронутый день"
              :model-value="[selectedDay.routeId]"
              :options="dayOptions"
              @update:model-value="$event[0] && emit('selectDay', $event[0])"
            />
            <h3 v-else>{{ selectedDay.label }}</h3>
            <ul v-if="selectedDay.points.length" class="editor-poi-replacement-points">
              <li v-for="(point, index) in selectedDay.points" :key="point.id">
                {{ point.name || `Остановка ${index + 1}` }}
              </li>
            </ul>
            <p v-if="selectedDay.hasTrackChanges" class="editor-support">Проверь старые и новые линии на карте.</p>
          </template>
          <EditorIssue
            v-for="problem in problems"
            :key="problem.routeId"
            compact
            :issue="problem.text"
          />
          <p v-if="restrictedDays.length" class="editor-support">
            Следующая публикация ограничена. Проверь доступность мест в этих маршрутах — {{ restrictedDays.join(', ') }}.
          </p>
        </template>
      </div>
    </UiScrollArea>
    <div class="editor-poi-replacement-actions">
      <UiButton :disabled="model.busy" variant="ghost" @click="emit('changeTarget')">Другое место</UiButton>
      <UiButton
        ref="mapButton"
        :disabled="model.busy || !canShowMap"
        variant="secondary"
        @click="emit('showMap')"
      >На карте</UiButton>
      <UiButton
        class="editor-poi-replacement-submit"
        :disabled="!model.canConfirm || model.busy || model.status !== 'ready' || Boolean(problems.length)"
        :loading="model.busy"
        variant="primary"
        @click="emit('confirm')"
      >Заменить в поездке</UiButton>
    </div>
  </UiDialog>
</template>

<style scoped>
.editor-poi-replacement {
  block-size: min(40rem, var(--tk-dialog-max-height));
}

.editor-poi-replacement :deep(.tk-dialog-inner) {
  display: grid;
  block-size: 100%;
  grid-template-rows: auto minmax(0, 1fr) auto;
  overflow: hidden;
}

.editor-poi-replacement-body {
  scrollbar-gutter: stable;
}

.editor-poi-replacement-content, .editor-poi-replacement-place {
  display: grid;
  align-content: start;
  gap: var(--tk-space-2);
}

.editor-poi-replacement-content {
  gap: var(--tk-space-3);
  padding-block: var(--tk-space-1);
}

.editor-poi-replacement-places {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--tk-space-2);
}

.editor-poi-replacement-places:empty {
  display: none;
}

.editor-poi-replacement-content h3, .editor-poi-replacement-content p,
.editor-poi-replacement-content ul {
  margin: 0;
  overflow-wrap: anywhere;
}

.editor-poi-replacement-content h3 {
  font-size: var(--tk-text-sm);
}

.editor-poi-replacement-points {
  padding-inline-start: var(--tk-space-5);
}

.editor-poi-replacement-card-skeleton {
  block-size: 5rem;
  border-radius: var(--tk-radius);
}

.editor-poi-replacement-days-skeleton {
  block-size: var(--tk-target);
  border-radius: var(--tk-radius);
}

.editor-poi-replacement-actions {
  display: grid;
  grid-template-columns: minmax(0, 1fr) max-content max-content;
  gap: var(--tk-space-2);
  padding-block-start: var(--tk-space-2);
}

.editor-poi-replacement-submit {
  justify-self: end;
}

@media (max-width: 767px) {
  .editor-poi-replacement {
    block-size: 100dvh;
  }
}

@media (max-width: 479px) {
  .editor-poi-replacement-places {
    grid-template-columns: minmax(0, 1fr);
  }

  .editor-poi-replacement-actions {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .editor-poi-replacement-submit {
    grid-column: 1 / -1;
    justify-self: stretch;
  }
}
</style>
