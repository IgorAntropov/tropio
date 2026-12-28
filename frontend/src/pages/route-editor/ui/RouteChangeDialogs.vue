<script setup lang="ts">
import {
  computed,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue';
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
const connectionFields = useTemplateRef<HTMLElement>('connectionFields');
const connectionIssue = useTemplateRef<HTMLElement>('connectionIssue');
const deletionDetails = useTemplateRef<HTMLElement>('deletionDetails');
const deletionScrollThumb = shallowRef<{ size: number; offset: number }>();

function updateDeletionScrollThumb() {
  const details = deletionDetails.value;
  if (!details || details.offsetWidth > details.clientWidth) {
    deletionScrollThumb.value = undefined;
    return;
  }
  const { clientHeight, scrollHeight, scrollTop } = details;
  const overflow = scrollHeight - clientHeight;
  if (!clientHeight || overflow <= 1) {
    deletionScrollThumb.value = undefined;
    return;
  }
  const size = Math.min(clientHeight, Math.max(12, Math.round(clientHeight ** 2 / scrollHeight)));
  const position = Math.min(1, Math.max(0, scrollTop / overflow));
  deletionScrollThumb.value = { size, offset: Math.round((clientHeight - size) * position) };
}

watch([deletionDetails, () => props.deletion], ([details], _, cleanup) => {
  updateDeletionScrollThumb();
  if (!details) {
    return;
  }
  const observer = new ResizeObserver(updateDeletionScrollThumb);
  observer.observe(details);
  for (const child of details.children) {
    observer.observe(child);
  }
  cleanup(() => observer.disconnect());
}, { flush: 'post' });

watch([() => props.connection?.issue, () => props.busy], ([issue, busy]) => {
  const fields = connectionFields.value;
  const message = connectionIssue.value;
  if (!issue || busy || !fields || !message) {
    return;
  }
  const styles = getComputedStyle(fields);
  if (styles.overflowY !== 'auto') {
    return;
  }

  const { clientHeight } = fields;
  const top = fields.getBoundingClientRect().top + fields.clientTop;
  const rect = message.getBoundingClientRect();
  const bottom = top + clientHeight;
  if (rect.height > clientHeight || rect.top < top) {
    fields.scrollTop += rect.top - top;
  }
  else if (rect.bottom > bottom) {
    const gap = Math.min(parseFloat(styles.getPropertyValue('--tk-space-1')), clientHeight - rect.height);
    fields.scrollTop += rect.bottom - bottom + gap;
  }
}, { flush: 'post' });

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

function makeRoomForConnectionOptions(event: MouseEvent) {
  const fields = event.currentTarget;
  const button = event.target instanceof Element
    ? event.target.closest<HTMLButtonElement>('.tk-select-trigger[aria-expanded="false"]')
    : null;
  if (!(fields instanceof HTMLElement) || !button || button.disabled || getComputedStyle(fields).overflowY !== 'auto') {
    return;
  }
  const panel = document.getElementById(button.getAttribute('aria-controls') ?? '');
  const option = panel?.querySelector('.tk-select-option');
  if (!panel || !option) {
    return;
  }

  const styles = getComputedStyle(panel);
  const paddingStart = parseFloat(styles.paddingBlockStart);
  const menuClearance = 2 * paddingStart;
  const optionHeight = parseFloat(getComputedStyle(option).minHeight);
  const minimumSpace = optionHeight + menuClearance
    + paddingStart + parseFloat(styles.paddingBlockEnd)
    + parseFloat(styles.borderBlockStartWidth) + parseFloat(styles.borderBlockEndWidth) + 1;
  const top = fields.getBoundingClientRect().top + fields.clientTop;
  const bottom = top + fields.clientHeight;
  const trigger = button.getBoundingClientRect();
  const above = trigger.top - top;
  const below = bottom - trigger.bottom;
  if (Math.max(above, below) >= minimumSpace) {
    return;
  }

  const scrollUp = Math.max(0, fields.scrollTop);
  const scrollDown = Math.max(0, fields.scrollHeight - fields.clientHeight - fields.scrollTop);
  const upward = Math.min(scrollUp, Math.max(0, below), minimumSpace - above);
  const downward = Math.min(scrollDown, Math.max(0, above), minimumSpace - below);
  const move = above + upward > below + downward ? -upward : downward;
  fields.scrollTop += move;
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
    <div class="route-deletion-scroll" :data-scroll-thumb-visible="deletionScrollThumb ? 'true' : undefined">
      <div
        ref="deletionDetails"
        aria-label="Последствия удаления трека"
        class="route-change-details route-deletion-details"
        role="region"
        tabindex="0"
        @scroll.passive="updateDeletionScrollThumb"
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
      <span
        v-if="deletionScrollThumb"
        aria-hidden="true"
        class="route-deletion-scroll-thumb"
        :style="{ blockSize: `${deletionScrollThumb.size}px`, transform: `translateY(${deletionScrollThumb.offset}px)` }"
      />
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
    class="route-gap-connection-dialog"
    layout="compact"
    :model-value="true"
    :persistent="busy"
    :subtitle="connection.label"
    title="Соединить точки"
    @update:model-value="!$event && emit('cancel-connection')"
  >
    <form class="route-change-details" @submit.prevent="submitConnection">
      <div
        ref="connectionFields"
        aria-label="Параметры соединения"
        class="route-gap-connection-fields"
        role="region"
        :tabindex="connectionLocked ? 0 : undefined"
        @click.capture="makeRoomForConnectionOptions"
      >
        <p class="tk-muted route-gap-connection-context">{{ connection.label }}</p>
        <p
          v-if="connection.issue"
          ref="connectionIssue"
          class="route-change-issue"
          role="alert"
        >{{ connection.issue }}</p>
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
      </div>
      <div class="route-change-actions">
        <UiButton :disabled="busy" @click="emit('cancel-connection')">Отмена</UiButton>
        <UiButton :loading="busy" type="submit" variant="primary">{{ connection.canRetry ? 'Повторить' : 'Соединить' }}</UiButton>
      </div>
    </form>
  </UiDialog>
</template>

<style scoped>
.route-gap-connection-dialog :deep(.tk-dialog-header > div) {
  min-inline-size: 0;
}

.route-gap-connection-dialog :deep(.tk-dialog-header p) {
  overflow-wrap: anywhere;
}

.route-gap-connection-dialog :deep(.tk-dialog-header > .tk-icon-button) {
  align-self: flex-start;
  block-size: var(--tk-target);
}

.route-change-details, .route-gap-connection-fields {
  display: grid;
  gap: var(--tk-space-3);
}

.route-gap-connection-context {
  display: none;
}

.route-change-details p {
  margin: 0;
  overflow-wrap: anywhere;
}

.route-deletion-scroll {
  position: relative;
  display: grid;
  grid-template-rows: minmax(0, 1fr);
  block-size: clamp(110px, calc(100dvh - 250px), 220px);
  min-block-size: 0;
  min-inline-size: 0;
}

.route-deletion-details {
  align-content: start;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

.route-deletion-scroll[data-scroll-thumb-visible] .route-deletion-details {
  scrollbar-color: transparent transparent;
}

.route-deletion-scroll[data-scroll-thumb-visible] .route-deletion-details::-webkit-scrollbar-thumb {
  background: transparent;
}

.route-deletion-scroll-thumb {
  position: absolute;
  inset-block-start: 0;
  inset-inline-start: calc(100% + var(--tk-space-1));
  inline-size: var(--tk-space-1);
  border-radius: var(--tk-radius);
  background: var(--tk-field-line);
  pointer-events: none;
}

@media (width < 640px) {
  .route-deletion-scroll {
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

  .route-deletion-dialog .route-deletion-scroll {
    max-block-size: 100%;
  }

  .route-gap-connection-dialog :deep(.tk-dialog-inner) {
    block-size: calc(var(--tk-dialog-max-height) - 2px);
    box-sizing: border-box;
    grid-template-rows: auto minmax(0, 1fr);
    gap: var(--tk-space-2);
  }

  .route-gap-connection-dialog :deep(.tk-dialog-header p) {
    display: none;
  }

  .route-gap-connection-dialog .route-change-details {
    grid-template-rows: minmax(0, 1fr) auto;
    gap: var(--tk-space-2);
    min-block-size: 0;
  }

  .route-gap-connection-fields {
    align-content: start;
    min-block-size: 0;
    overflow: auto;
    overscroll-behavior: contain none;
    scrollbar-gutter: stable;
  }

  .route-gap-connection-context {
    display: block;
  }

  :is(.route-deletion-dialog, .route-gap-connection-dialog) .route-change-actions {
    margin-block-start: 0;
  }

  :is(.route-deletion-dialog, .route-gap-connection-dialog) .route-change-actions > .tk-ui-button {
    inline-size: auto;
    min-inline-size: var(--tk-target);
    white-space: nowrap;
  }
}

@media (width < 400px) and (height <= 400px) {
  :is(.route-deletion-dialog, .route-gap-connection-dialog) .route-change-actions > .tk-ui-button {
    --tk-control-font: var(--tk-text-sm);
    --tk-control-padding: var(--tk-space-2);
  }

  :is(.route-deletion-dialog, .route-gap-connection-dialog) .route-change-actions > .tk-ui-button:first-child {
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
