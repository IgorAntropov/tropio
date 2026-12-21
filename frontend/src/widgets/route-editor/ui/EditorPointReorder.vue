<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
} from 'vue';
import { hasInvalidText } from '@fsd/shared/ui/form';
import {
  UiButton,
  UiScrollArea,
  UiSelect,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  isReorderTrackTextValid,
  reorderPhotoLimit,
} from '../model/reorder-panel';
import type {
  EditorPointReorderModel,
  ReorderPanelPatch,
} from '../model/reorder-panel';
import type { EditorBuildMode } from '../types';
import EditorIssue from './EditorIssue.vue';
import {
  routableTransportModes,
  transportIcons,
  useEditorCopy,
} from './presentation';

const props = defineProps<{ model: EditorPointReorderModel }>();
const emit = defineEmits<{
  'move': [id: string, index: number];
  'connection': [id: string, patch: ReorderPanelPatch];
  'transfer': [sourceId: string, targetId: string | undefined];
  'retry-media': [];
  'preview': [];
  'save': [];
  'cancel': [];
}>();
const { t } = useEditorCopy();
const list = useTemplateRef<HTMLOListElement>('pointList');
const scrollArea = useTemplateRef<InstanceType<typeof UiScrollArea>>('scrollArea');
const announcement = ref('');
const hintsId = useId();
const touched = ref<Record<string, Partial<Record<'name' | 'description', boolean>>>>({});
const busy = computed(() => props.model.pending || props.model.saving);
const transportOptions = computed(() => routableTransportModes.map(value => ({ value, label: t(value), icon: transportIcons[value] })));
const buildModes: EditorBuildMode[] = ['automatic', 'straight'];
const buildOptions = computed(() => buildModes.map(value => ({ value, label: t(value) })));
const destinations = computed(() => [
  { value: 'original', label: 'Оставить в прежней версии' },
  ...props.model.connections.map(({ id, label }) => ({ value: id, label })),
]);
const sourcesById = computed(() => new Map(props.model.sources.map(source => [source.id, source])));
const detailConnections = computed(() => props.model.connections.map((connection) => {
  const sources = connection.sourceIds.flatMap((id) => {
    const source = sourcesById.value.get(id);
    return source ? [source] : [];
  });
  const firstSource = sources.length === 1 ? sources[0] : undefined;
  return {
    ...connection,
    sources,
    name: connection.name ?? firstSource?.name ?? '',
    description: connection.description ?? firstSource?.description ?? '',
    photos: sources.flatMap(source => source.photos),
    selectedPhotos: new Set(connection.mediaIds),
  };
}));

type PointDrag = {
  pointerId: number;
  handle: HTMLElement;
  pointId: string;
  initialY: number;
  y: number;
  index: number;
  target: number;
  moved: boolean;
};
const drag = shallowRef<PointDrag>();
let scrollFrame = 0;

function beginDrag(event: PointerEvent, pointId: string, index: number) {
  if (busy.value || drag.value || !event.isPrimary || event.button !== 0 || !(event.currentTarget instanceof HTMLElement)) {
    return;
  }
  const handle = event.currentTarget;
  handle.setPointerCapture(event.pointerId);
  drag.value = {
    pointerId: event.pointerId,
    handle,
    pointId,
    initialY: event.clientY,
    y: event.clientY,
    index,
    target: index,
    moved: false,
  };
}

function targetIndex(y: number) {
  const rows = list.value?.children;
  if (!rows?.length) {
    return 0;
  }
  let first = 0;
  let last = rows.length - 1;
  while (first < last) {
    const middle = Math.floor((first + last) / 2);
    const bounds = rows[middle]?.getBoundingClientRect();
    if (!bounds || y <= bounds.bottom) {
      last = middle;
    }
    else {
      first = middle + 1;
    }
  }
  return first;
}

function scrollDrag() {
  scrollFrame = 0;
  const session = drag.value;
  const viewport = scrollArea.value?.viewport;
  if (!session?.moved || !viewport) {
    return;
  }
  const bounds = viewport.getBoundingClientRect();
  const edge = 48;
  const delta = session.y < bounds.top + edge ? -10 : session.y > bounds.bottom - edge ? 10 : 0;
  if (!delta) {
    return;
  }
  const previous = viewport.scrollTop;
  viewport.scrollTop += delta;
  if (viewport.scrollTop !== previous) {
    drag.value = { ...session, target: targetIndex(session.y) };
    scrollFrame = requestAnimationFrame(scrollDrag);
  }
}

function updateDrag(event: PointerEvent) {
  const session = drag.value;
  if (!session || event.pointerId !== session.pointerId) {
    return;
  }
  const y = event.clientY;
  if (session.moved || Math.abs(y - session.initialY) >= 5) {
    event.preventDefault();
    drag.value = {
      ...session,
      y,
      moved: true,
      target: targetIndex(y),
    };
    if (!scrollFrame) {
      scrollFrame = requestAnimationFrame(scrollDrag);
    }
  }
}

function stopDrag() {
  const session = drag.value;
  drag.value = undefined;
  if (scrollFrame) {
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
  }
  if (session?.handle.hasPointerCapture(session.pointerId)) {
    session.handle.releasePointerCapture(session.pointerId);
  }
}

function finishDrag(event: PointerEvent) {
  const session = drag.value;
  if (!session || event.pointerId !== session.pointerId) {
    return;
  }
  stopDrag();
  if (session.moved && session.index !== session.target) {
    movePoint(session.pointId, session.target);
  }
}

function cancelDrag(event: PointerEvent | KeyboardEvent) {
  if (drag.value && (event instanceof KeyboardEvent || event.pointerId === drag.value.pointerId)) {
    event.stopPropagation();
    stopDrag();
  }
}

function movePoint(id: string, index: number) {
  if (busy.value || index < 0 || index >= props.model.points.length) {
    return;
  }
  const point = props.model.points.find(item => item.id === id);
  if (point) {
    emit('move', id, index);
    announcement.value = `${point.label}. Позиция ${index + 1} из ${props.model.points.length}`;
  }
}

async function moveWithButton(id: string, index: number, direction: 'up' | 'down') {
  movePoint(id, index);
  if ((direction === 'up' && index === 0) || (direction === 'down' && index === props.model.points.length - 1)) {
    await nextTick();
    list.value?.querySelector<HTMLElement>(`[data-point-id="${CSS.escape(id)}"] [data-reorder-handle]`)?.focus();
  }
}

function fieldError(id: string, field: 'name' | 'description', value: string) {
  if (!touched.value[id]?.[field]) {
    return undefined;
  }
  const maxLength = field === 'name' ? 120 : 4000;
  if (!isReorderTrackTextValid(value, maxLength)) {
    return hasInvalidText(value) ? t('invalidText') : t(field === 'name' ? 'nameTooLong' : 'descriptionTooLong');
  }
  return undefined;
}

function touch(id: string, field: 'name' | 'description') {
  touched.value[id] = { ...touched.value[id], [field]: true };
}

function changeTransport(id: string, options: readonly string[]) {
  emit('connection', id, { transportMode: routableTransportModes.find(mode => mode === options[0]) });
}

function changeBuildMode(id: string, options: readonly string[]) {
  emit('connection', id, { buildMode: buildModes.find(mode => mode === options[0]) });
}

function changeDestination(id: string, options: readonly string[]) {
  emit('transfer', id, options[0] === 'original' ? undefined : options[0]);
}

function choosePhoto(connection: (typeof detailConnections.value)[number], id: string) {
  const selected = new Set(connection.selectedPhotos);
  if (selected.has(id)) {
    selected.delete(id);
  }
  else if (selected.size < reorderPhotoLimit) {
    selected.add(id);
  }
  emit('connection', connection.id, { mediaIds: connection.photos.filter(photo => selected.has(photo.id)).map(photo => photo.id) });
}

watch(busy, (locked) => {
  if (locked) {
    stopDrag();
  }
});
watch(() => props.model.failedConnection, (id) => {
  const viewport = scrollArea.value?.viewport;
  if (!id || !viewport?.clientHeight) {
    return;
  }
  const card = viewport.querySelector(`[data-connection-id="${CSS.escape(id)}"]`);
  if (!card) {
    return;
  }
  viewport.scrollTop += card.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
}, { flush: 'post' });
onBeforeUnmount(stopDrag);
</script>

<template>
  <div class="reorder-panel" @keydown.esc="cancelDrag">
    <UiScrollArea ref="scrollArea" class="reorder-scroll">
      <div class="reorder-content">
        <p :id="hintsId" class="reorder-support">Перетащи точки за ручки или перемести их стрелками.</p>
        <EditorIssue v-if="model.issue && !model.failedConnection" compact :issue="model.issue" />
        <ol
          ref="pointList"
          aria-label="Новый порядок точек"
          class="reorder-point-list"
          role="list"
        >
          <li
            v-for="(point, index) in model.points"
            :key="point.id"
            class="reorder-point"
            :data-dragged="drag?.moved && drag.index === index || undefined"
            :data-drop="drag?.moved && drag.target === index && drag.index !== index ? (drag.index < index ? 'below' : 'above') : undefined"
            :data-point-id="point.id"
          >
            <UiButton
              :aria-describedby="hintsId"
              aria-keyshortcuts="ArrowUp ArrowDown"
              :aria-label="`Переместить ${point.label}`"
              class="reorder-handle"
              data-reorder-handle
              :disabled="busy"
              :expand-hit-area="false"
              icon-only
              size="sm"
              variant="ghost"
              @keydown.down.prevent="movePoint(point.id, index + 1)"
              @keydown.up.prevent="movePoint(point.id, index - 1)"
              @lostpointercapture="cancelDrag"
              @pointercancel="cancelDrag"
              @pointerdown="beginDrag($event, point.id, index)"
              @pointermove="updateDrag"
              @pointerup="finishDrag"
            >
              <span aria-hidden="true" class="reorder-grip"><UiIcon name="tools" /><UiIcon name="tools" /></span>
            </UiButton>
            <span aria-hidden="true" class="reorder-number">{{ index + 1 }}</span>
            <span class="reorder-point-label">
              <strong :title="point.label">{{ point.label }}</strong>
              <span v-if="index === 0">Старт</span>
              <span v-else-if="index === model.points.length - 1">Финиш</span>
            </span>
            <div class="reorder-moves">
              <UiButton
                :aria-label="`Выше · ${point.label}`"
                :disabled="busy || index === 0"
                :expand-hit-area="false"
                icon-only
                size="sm"
                variant="ghost"
                @click="moveWithButton(point.id, index - 1, 'up')"
              >
                <UiIcon class="reorder-up" name="arrowLeft" />
              </UiButton>
              <UiButton
                :aria-label="`Ниже · ${point.label}`"
                :disabled="busy || index === model.points.length - 1"
                :expand-hit-area="false"
                icon-only
                size="sm"
                variant="ghost"
                @click="moveWithButton(point.id, index + 1, 'down')"
              >
                <UiIcon class="reorder-down" name="arrowLeft" />
              </UiButton>
            </div>
          </li>
        </ol>
        <span class="tk-sr-only" role="status">{{ announcement }}</span>

        <section v-if="model.gathering" class="reorder-section">
          <h3>{{ t('meetingSchedule') }}</h3>
          <dl class="reorder-gathering">
            <dt>До</dt>
            <dd>{{ model.gathering.before }}</dd>
            <dt>После</dt>
            <dd>{{ model.gathering.after }}</dd>
          </dl>
        </section>

        <section v-if="detailConnections.length" class="reorder-section">
          <h3>Новые соединения</h3>
          <div
            v-for="connection in detailConnections"
            :key="connection.id"
            class="reorder-card"
            :data-connection-id="connection.id"
            :data-failed="model.failedConnection === connection.id || undefined"
          >
            <h4>{{ connection.label }}</h4>
            <EditorIssue v-if="model.issue && model.failedConnection === connection.id" compact :issue="model.issue" />
            <div class="reorder-connection-fields">
              <UiSelect
                :disabled="busy"
                :label="t('transport')"
                :model-value="connection.transportMode ? [connection.transportMode] : []"
                :options="transportOptions"
                :placeholder="t('mergeSelectTransport')"
                @update:model-value="changeTransport(connection.id, $event)"
              />
              <UiSelect
                :disabled="busy"
                :label="t('segmentMode')"
                :model-value="connection.buildMode ? [connection.buildMode] : []"
                :options="buildOptions"
                :placeholder="t('mergeSelectBuild')"
                @update:model-value="changeBuildMode(connection.id, $event)"
              />
            </div>
            <template v-if="connection.sources.length">
              <UiTextField
                :disabled="busy"
                :error="fieldError(connection.id, 'name', connection.name)"
                label="Название нового трека"
                :maxlength="240"
                :model-value="connection.name"
                @blur="touch(connection.id, 'name')"
                @update:model-value="emit('connection', connection.id, { name: $event })"
              />
              <UiTextField
                :disabled="busy"
                :error="fieldError(connection.id, 'description', connection.description)"
                label="Описание нового трека"
                :maxlength="8000"
                :model-value="connection.description"
                :rows="2"
                @blur="touch(connection.id, 'description')"
                @update:model-value="emit('connection', connection.id, { description: $event })"
              />
              <template v-if="connection.photos.length > reorderPhotoLimit">
                <p class="reorder-support">Выбери до {{ reorderPhotoLimit }} фото для нового трека.</p>
                <p class="reorder-support" role="status">{{ t('mergePhotosSelected', { count: connection.selectedPhotos.size }) }}</p>
                <div class="reorder-photos">
                  <UiButton
                    v-for="(photo, index) in connection.photos"
                    :key="photo.id"
                    :aria-label="t('photo', { number: index + 1 })"
                    :aria-pressed="connection.selectedPhotos.has(photo.id)"
                    class="reorder-photo"
                    :disabled="busy || (connection.selectedPhotos.size >= reorderPhotoLimit && !connection.selectedPhotos.has(photo.id))"
                    variant="ghost"
                    @click="choosePhoto(connection, photo.id)"
                  >
                    <img
                      alt=""
                      decoding="async"
                      loading="lazy"
                      :src="photo.href"
                    >
                    <span v-if="connection.selectedPhotos.has(photo.id)" class="reorder-photo-mark"><UiIcon name="check" /></span>
                  </UiButton>
                </div>
              </template>
            </template>
          </div>
        </section>

        <section v-if="model.connections.length && (model.mediaPending || model.mediaIssue || model.sources.length)" class="reorder-section">
          <h3>Данные прежних треков</h3>
          <UiStatus v-if="model.mediaPending" tone="pending">{{ t('mergePhotoLoad') }}</UiStatus>
          <template v-else-if="model.mediaIssue">
            <EditorIssue compact :issue="model.mediaIssue" />
            <UiButton :disabled="busy" @click="emit('retry-media')">{{ t('retry') }}</UiButton>
          </template>
          <template v-else>
            <div v-for="source in model.sources" :key="source.id" class="reorder-card">
              <h4>{{ source.label }}</h4>
              <strong v-if="source.name && source.name !== source.label">{{ source.name }}</strong>
              <p v-if="source.description" class="reorder-source-description">{{ source.description }}</p>
              <div v-if="source.photos.length" class="reorder-photos">
                <img
                  v-for="(photo, index) in source.photos"
                  :key="photo.id"
                  :alt="t('photo', { number: index + 1 })"
                  class="reorder-photo"
                  decoding="async"
                  loading="lazy"
                  :src="photo.href"
                >
              </div>
              <UiSelect
                :disabled="busy"
                label="Перенести данные"
                :model-value="[source.targetId ?? 'original']"
                :options="destinations"
                @update:model-value="changeDestination(source.id, $event)"
              />
            </div>
          </template>
        </section>
      </div>
    </UiScrollArea>
    <div class="reorder-actions">
      <UiButton :disabled="model.saving" variant="ghost" @click="emit('cancel')">{{ t('cancel') }}</UiButton>
      <UiButton :disabled="!model.canPreview || model.saving" :loading="model.pending" @click="emit('preview')">Предпросмотр</UiButton>
      <UiButton
        :disabled="!model.canSave || model.pending"
        :loading="model.saving"
        variant="primary"
        @click="emit('save')"
      >{{ t('save') }}</UiButton>
    </div>
  </div>
</template>

<style scoped>
.reorder-panel {
  display: grid;
  flex: 1 1 auto;
  min-block-size: 0;
  min-inline-size: 0;
  grid-template-rows: minmax(0, 1fr) auto;
}

.reorder-content {
  display: grid;
  align-content: start;
  gap: var(--tk-space-4);
  padding: var(--tk-space-3);
}

.reorder-scroll {
  scrollbar-gutter: stable;
}

.reorder-support {
  margin: 0;
  color: var(--tk-muted);
  font-size: var(--tk-text-sm);
}

.reorder-point-list {
  display: grid;
  gap: var(--tk-space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.reorder-point {
  position: relative;
  display: grid;
  min-inline-size: 0;
  grid-template-columns: auto auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--tk-space-1);
  padding: 2px var(--tk-space-1) 2px 2px;
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-raised);
}

.reorder-point[data-dragged] {
  opacity: 0.6;
}

.reorder-point[data-drop]::after {
  position: absolute;
  inset-inline: 0;
  block-size: 2px;
  border-radius: 2px;
  background: var(--tk-accent);
  content: '';
}

.reorder-point[data-drop="above"]::after {
  inset-block-start: -4px;
}

.reorder-point[data-drop="below"]::after {
  inset-block-end: -4px;
}

.reorder-handle {
  touch-action: none;
}

.reorder-handle:not(:disabled) {
  cursor: grab;
}

.reorder-handle:active:not(:disabled) {
  cursor: grabbing;
}

.reorder-grip {
  display: flex;
  align-items: center;
  justify-content: center;
}

.reorder-grip :deep(svg) {
  inline-size: 10px;
  block-size: 20px;
  margin-inline: -2px;
}

.reorder-number {
  display: grid;
  min-inline-size: 24px;
  min-block-size: 24px;
  place-items: center;
  padding-inline: var(--tk-space-1);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
  color: var(--tk-muted);
  font-size: var(--tk-text-sm);
  font-variant-numeric: tabular-nums;
}

.reorder-point-label {
  display: grid;
  min-inline-size: 0;
  gap: 1px;
  font-size: var(--tk-text-sm);
}

.reorder-point-label strong {
  display: -webkit-box;
  overflow: hidden;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.reorder-point-label span {
  color: var(--tk-muted);
}

.reorder-moves {
  display: flex;
  gap: 1px;
}

.reorder-handle, .reorder-moves .tk-button {
  box-sizing: border-box;
  inline-size: var(--tk-target);
  min-inline-size: var(--tk-target);
  block-size: var(--tk-target);
  min-block-size: var(--tk-target);
  padding-inline: 0;
}

.reorder-up {
  rotate: 90deg;
}

.reorder-down {
  rotate: -90deg;
}

.reorder-section, .reorder-card {
  display: grid;
  min-inline-size: 0;
  gap: var(--tk-space-2);
}

.reorder-section h3, .reorder-card h4 {
  margin: 0;
  font-size: var(--tk-text-sm);
  overflow-wrap: anywhere;
}

.reorder-card {
  padding: var(--tk-space-3);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-raised);
}

.reorder-card[data-failed] {
  border-color: var(--tk-danger);
}

.reorder-card strong, .reorder-source-description {
  margin: 0;
  font-size: var(--tk-text-sm);
  overflow-wrap: anywhere;
}

.reorder-source-description {
  color: var(--tk-muted);
  white-space: pre-line;
}

.reorder-connection-fields {
  display: grid;
  gap: var(--tk-space-2);
}

.reorder-gathering {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--tk-space-1) var(--tk-space-3);
  margin: 0;
  font-size: var(--tk-text-sm);
}

.reorder-gathering dt {
  color: var(--tk-muted);
}

.reorder-gathering dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.reorder-photos {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
  gap: var(--tk-space-2);
}

.reorder-photo {
  position: relative;
  display: block;
  inline-size: 100%;
  max-inline-size: 104px;
  min-inline-size: 0;
  block-size: auto;
  padding: 0;
  overflow: hidden;
  aspect-ratio: 4 / 3;
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  object-fit: cover;
}

.reorder-photo :deep(.tk-ui-button-content), .reorder-photo img {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

.reorder-photo[aria-pressed="true"] {
  border-color: var(--tk-accent);
  outline: 1px solid var(--tk-accent);
}

.reorder-photo-mark {
  position: absolute;
  inset: auto var(--tk-space-1) var(--tk-space-1) auto;
  display: grid;
  inline-size: 24px;
  block-size: 24px;
  place-items: center;
  border-radius: 50%;
  background: var(--tk-surface);
  color: var(--tk-accent);
}

.reorder-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--tk-space-2);
  padding: var(--tk-space-3);
  border-block-start: 1px solid var(--tk-line);
}

.reorder-actions .tk-button {
  min-block-size: var(--tk-target);
}

@media (max-width: 767px) {
  .reorder-actions {
    display: grid;
    grid-template-columns: minmax(var(--tk-target), 1fr) max-content minmax(var(--tk-target), 1fr);
  }

  .reorder-actions .tk-button {
    --tk-control-font: var(--tk-text-sm);
    --tk-control-padding: var(--tk-space-1);
    min-inline-size: var(--tk-target);
  }
}
</style>
