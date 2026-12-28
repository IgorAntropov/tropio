<script setup lang="ts">
import { computed } from 'vue';
import type {
  EditorBuildMode,
  EditorTransportMode,
} from '@fsd/widgets/route-editor';
import {
  UiButton,
  UiDialog,
  UiSelect,
  UiStatus,
} from '@fsd/shared/ui/kit';

export type TrackDeletionDialog = {
  trackLabels: { endpoints: string; name?: string };
  loading: boolean;
  issue?: string;
  impact?: {
    points: readonly string[];
    gap?: string;
    meeting?: { before: string; after: string };
  };
};

const props = defineProps<{
  deletion?: TrackDeletionDialog;
  connection?: { label: string; issue?: string; canRetry?: boolean };
  busy?: boolean;
}>();
const emit = defineEmits<{
  'cancel-deletion': [];
  'confirm-deletion': [];
  'retry-deletion': [];
  'cancel-connection': [];
  'confirm-connection': [];
  'retry-connection': [];
}>();
const buildMode = defineModel<EditorBuildMode>('buildMode', { required: true });
const transportMode = defineModel<EditorTransportMode>('transportMode', { required: true });
const buildOptions = [
  { value: 'automatic', label: 'По дорогам и тропам' },
  { value: 'straight', label: 'Прямой' },
] as const;
const transportOptions = [
  { value: 'car', label: 'Автомобиль', icon: 'car' },
  { value: 'bicycle', label: 'Велосипед', icon: 'bicycle' },
  { value: 'foot', label: 'Пешком', icon: 'walk' },
] as const;
const connectionLocked = computed(() => props.busy || props.connection?.canRetry);

function changeTransport(values: readonly string[]) {
  const selected = transportOptions.find(option => option.value === values[0]);
  if (selected) {
    transportMode.value = selected.value;
  }
}

function changeBuildMode(values: readonly string[]) {
  const selected = buildOptions.find(option => option.value === values[0]);
  if (selected) {
    buildMode.value = selected.value;
  }
}

function submitConnection() {
  if (props.connection?.canRetry) {
    emit('retry-connection');
  }
  else {
    emit('confirm-connection');
  }
}
</script>

<template>
  <UiDialog
    v-if="deletion"
    class="route-deletion-dialog"
    layout="confirmation"
    :model-value="true"
    title="Удалить трек?"
    @update:model-value="!$event && emit('cancel-deletion')"
  >
    <div
      aria-label="Последствия удаления трека"
      class="route-change-details route-deletion-details"
      role="region"
      tabindex="0"
    >
      <p class="route-change-track">{{ deletion.trackLabels.endpoints }}</p>
      <p v-if="deletion.trackLabels.name">{{ deletion.trackLabels.name }}</p>
      <UiStatus v-if="deletion.loading" tone="pending">Проверяем последствия…</UiStatus>
      <p v-else-if="deletion.issue" class="route-change-issue" role="alert">{{ deletion.issue }}</p>
      <template v-else-if="deletion.impact">
        <div v-if="deletion.impact.meeting">
          <b>Изменится место сбора</b>
          <dl class="route-change-meeting">
            <dt>После</dt><dd>{{ deletion.impact.meeting.after }}</dd>
            <dt>До</dt><dd>{{ deletion.impact.meeting.before }}</dd>
          </dl>
        </div>
        <p v-if="deletion.impact.points.length">Будут удалены точки {{ deletion.impact.points.join(', ') }}.</p>
        <p v-else>Маршрутные точки сохранятся.</p>
        <p v-if="deletion.impact.gap">Появится разрыв {{ deletion.impact.gap }}.</p>
      </template>
    </div>
    <div class="route-change-actions">
      <UiButton autofocus @click="emit('cancel-deletion')">Отмена</UiButton>
      <UiButton v-if="deletion.issue" variant="secondary" @click="emit('retry-deletion')">Повторить</UiButton>
      <UiButton
        v-else
        :disabled="!deletion.impact || deletion.loading || busy"
        variant="danger"
        @click="emit('confirm-deletion')"
      >
        Удалить трек
      </UiButton>
    </div>
  </UiDialog>
  <UiDialog
    v-if="connection"
    layout="compact"
    :model-value="true"
    :persistent="busy"
    :subtitle="connection.label"
    title="Соединить точки"
    @update:model-value="!$event && emit('cancel-connection')"
  >
    <form class="route-change-details" @submit.prevent="submitConnection">
      <p v-if="connection.issue" class="route-change-issue" role="alert">{{ connection.issue }}</p>
      <UiSelect
        :disabled="connectionLocked"
        label="Транспорт"
        :model-value="[transportMode]"
        :options="transportOptions"
        @update:model-value="changeTransport"
      />
      <UiSelect
        :disabled="connectionLocked"
        label="Построение"
        :model-value="[buildMode]"
        :options="buildOptions"
        @update:model-value="changeBuildMode"
      />
      <div class="route-change-actions">
        <UiButton :disabled="busy" @click="emit('cancel-connection')">Отмена</UiButton>
        <UiButton :loading="busy" type="submit" variant="primary">{{ connection.canRetry ? 'Повторить' : 'Соединить' }}</UiButton>
      </div>
    </form>
  </UiDialog>
</template>

<style scoped>
.route-change-details {
  display: grid;
  gap: var(--tk-space-3);
}

.route-change-details p {
  margin: 0;
  overflow-wrap: anywhere;
}

.route-deletion-details {
  align-content: start;
  block-size: clamp(110px, calc(100dvh - 250px), 220px);
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

@media (width < 640px) {
  .route-deletion-details {
    block-size: clamp(110px, calc(100dvh - 250px), 144px);
  }
}

.route-change-track {
  font-weight: 600;
}

.route-change-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--tk-space-2);
  margin-block-start: var(--tk-space-4);
}

@media (width < 640px) and (height <= 400px) {
  .route-deletion-dialog :deep(.tk-dialog-inner) {
    box-sizing: border-box;
    grid-template-rows: auto minmax(0, 1fr) auto;
    gap: var(--tk-space-3);
    max-block-size: calc(var(--tk-dialog-max-height) - 2px);
  }

  .route-deletion-dialog .route-deletion-details {
    max-block-size: 100%;
  }

  .route-deletion-dialog .route-change-actions {
    margin-block-start: 0;
  }

  .route-deletion-dialog .route-change-actions > .tk-ui-button {
    inline-size: auto;
    min-inline-size: var(--tk-target);
    white-space: nowrap;
  }
}

@media (width < 400px) and (height <= 400px) {
  .route-deletion-dialog .route-change-actions > .tk-ui-button {
    --tk-control-font: var(--tk-text-sm);
    --tk-control-padding: var(--tk-space-2);
  }

  .route-deletion-dialog .route-change-actions > .tk-ui-button:first-child {
    flex: 1 1 auto;
  }
}

.route-change-meeting {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--tk-space-1) var(--tk-space-3);
  margin: var(--tk-space-1) 0 0;
}

.route-change-meeting dt {
  color: var(--tk-muted);
}

.route-change-meeting dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.route-change-issue {
  color: var(--tk-danger);
}
</style>
