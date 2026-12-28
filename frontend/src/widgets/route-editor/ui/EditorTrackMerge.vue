<script setup lang="ts">
import {
  computed,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue';
import {
  canRetryRead,
  readFailureStatus,
  routeMediaApi,
} from '@fsd/shared/api';
import type { RouteMediaItem } from '@fsd/shared/api';
import {
  hasInvalidText,
  useFormValidation,
} from '@fsd/shared/ui/form';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiDialog,
  UiScrollArea,
  UiSelect,
  UiSkeleton,
  UiTextField,
} from '@fsd/shared/ui/kit';
import type {
  EditorBuildMode,
  EditorTrackMerge,
  EditorTrackMergeChange,
} from '../types';
import EditorIssue from './EditorIssue.vue';
import {
  routableTransportModes,
  transportIcons,
  useEditorCopy,
} from './presentation';

const props = defineProps<{
  data: EditorTrackMerge;
  busy?: boolean;
  canRetry?: boolean;
  issue?: string | null;
  signInRequired?: boolean;
}>();
const emit = defineEmits<{
  close: [];
  retry: [];
  submit: [change: EditorTrackMergeChange];
}>();
const { t } = useEditorCopy();
const { t: translate } = useI18n();
const { point, pointIndex, previous, next, outerPointsCoincide } = props.data;
const limit = 20;
const hasPointData = Boolean(point.poi_id || point.name?.trim() || point.description?.trim() || point.schedule);
const ready = previous.status === 'ready' && next.status === 'ready';
const knownBlock = hasPointData
  ? 'mergeProtected'
  : outerPointsCoincide
    ? 'mergeMatchingEnds'
    : !ready ? 'mergeUnavailable' : undefined;
const name = ref('');
const description = ref('');
const transportMode = ref<readonly string[]>(previous.transport_mode === next.transport_mode ? [previous.transport_mode] : []);
const buildMode = ref<readonly string[]>(previous.build_mode === next.build_mode ? [previous.build_mode] : []);
const transportChoices = routableTransportModes;
const buildChoices: EditorBuildMode[] = ['automatic', 'straight'];
const transportOptions = computed(() => transportChoices.map(value => ({
  value,
  label: t(value),
  icon: transportIcons[value],
})));
const buildOptions = computed(() => buildChoices.map(value => ({ value, label: t(value) })));
const selectedTransport = computed(() => transportChoices.find(value => value === transportMode.value[0]));
const selectedBuild = computed(() => buildChoices.find(value => value === buildMode.value[0]));
const { valid, errors, touch } = useFormValidation({
  name: () => hasInvalidText(name.value) ? t('invalidText') : [...name.value.trim()].length > 120 ? t('nameTooLong') : undefined,
  description: () => hasInvalidText(description.value)
    ? t('invalidText')
    : [...description.value.trim()].length > 4000 ? t('descriptionTooLong') : undefined,
});
const photos = shallowRef<RouteMediaItem[]>([]);
const selectedPhotos = shallowRef<ReadonlySet<string>>(new Set());
const pointHasPhotos = ref(false);
const loading = ref(false);
const readStatus = ref<number>();
const reload = ref(0);
const mergeBody = useTemplateRef<InstanceType<typeof UiScrollArea>>('mergeBody');
const mergeIssue = useTemplateRef<InstanceType<typeof EditorIssue>>('mergeIssue');
const canChoosePhotos = computed(() => photos.value.length > limit);
const locked = computed(() => props.busy || props.canRetry);
const canSubmit = computed(() => !knownBlock && !pointHasPhotos.value && !locked.value && !loading.value && !readStatus.value
  && valid.value && selectedTransport.value && selectedBuild.value);
const pointLabel = computed(() => point.name || t('point', { number: pointIndex + 1 }));
const sources = computed(() => [previous, next].map((track, index) => ({
  track,
  label: track.name || t('track', { number: pointIndex + index }),
})));
const describedSources = computed(() => sources.value.filter(({ track }) => track.description));

watch(reload, async (_, _old, onCleanup) => {
  if (knownBlock) {
    return;
  }
  const request = new AbortController();
  onCleanup(() => request.abort());
  loading.value = true;
  readStatus.value = undefined;
  try {
    const { items } = await routeMediaApi.list(props.data.routeId, props.data.revisionId, request.signal);
    if (request.signal.aborted) {
      return;
    }
    pointHasPhotos.value = items.some(item => item.source === 'point' && item.object_id === point.point_id);
    const trackPhotos = items.filter(item => item.source === 'track');
    photos.value = [previous, next].flatMap(track => trackPhotos.filter(photo => photo.object_id === track.track_id));
    selectedPhotos.value = photos.value.length > limit ? new Set() : new Set(photos.value.map(photo => photo.id));
  }
  catch (error) {
    if (!request.signal.aborted) {
      readStatus.value = readFailureStatus(error);
    }
  }
  finally {
    if (!request.signal.aborted) {
      loading.value = false;
    }
  }
}, { immediate: true });

watch([() => props.issue, () => props.busy], ([issue, busy]) => {
  const viewport = mergeBody.value?.viewport;
  const message = mergeIssue.value?.$el;
  if (!issue || busy || !viewport || !(message instanceof HTMLElement)) {
    return;
  }

  const { clientHeight } = viewport;
  const top = viewport.getBoundingClientRect().top + viewport.clientTop;
  const bottom = top + clientHeight;
  const rect = message.getBoundingClientRect();
  if (rect.height > clientHeight || rect.top < top) {
    viewport.scrollTop += rect.top - top;
  }
  else if (rect.bottom > bottom) {
    viewport.scrollTop += Math.ceil(rect.bottom - bottom);
  }
}, { flush: 'post' });

function choosePhoto(id: string) {
  if (locked.value) {
    return;
  }
  const selected = new Set(selectedPhotos.value);
  if (selected.has(id)) {
    selected.delete(id);
  }
  else if (selected.size < limit) {
    selected.add(id);
  }
  selectedPhotos.value = selected;
}

function submit() {
  if (!canSubmit.value || !selectedTransport.value || !selectedBuild.value) {
    return;
  }
  emit('submit', {
    build_mode: selectedBuild.value,
    transport_mode: selectedTransport.value,
    name: name.value.trim(),
    description: description.value.trim(),
    media_ids: photos.value.filter(photo => selectedPhotos.value.has(photo.id)).map(photo => photo.id),
  });
}
</script>

<template>
  <UiDialog
    class="editor-dialog"
    :class="{ 'merge-dialog-fixed': !knownBlock }"
    :model-value="true"
    :persistent="busy"
    :subtitle="pointLabel"
    :title="t('mergeTracks')"
    @update:model-value="!$event && emit('close')"
  >
    <div v-if="knownBlock" class="editor-form">
      <EditorIssue compact :issue="t(knownBlock)" />
      <div class="merge-actions">
        <UiButton @click="emit('close')">{{ t('close') }}</UiButton>
      </div>
    </div>
    <form
      v-else
      class="editor-form merge-form"
      novalidate
      @submit.prevent="submit"
    >
      <UiScrollArea ref="mergeBody" class="merge-body">
        <div v-if="pointHasPhotos" class="merge-fields">
          <EditorIssue compact :issue="t('mergeProtected')" />
        </div>
        <div v-else class="merge-fields">
          <EditorIssue
            v-if="issue"
            ref="mergeIssue"
            compact
            :issue="issue"
            :sign-in-required="signInRequired"
          />
          <div class="editor-coordinate-fields merge-sources">
            <div v-for="{ track, label } in sources" :key="track.track_id" class="merge-source">
              <strong>{{ label }}</strong>
              <p>
                {{ t(track.transport_mode) }} ·
                {{ track.geometry_preserved ? t('mergeOriginalSavedGeometry', { mode: t(track.build_mode) }) : t(track.build_mode) }}
              </p>
            </div>
          </div>
          <section class="merge-settings">
            <h3>{{ t('mergeSettings') }}</h3>
            <p class="editor-support">{{ t('mergeGeometryHelp') }}</p>
            <div class="editor-coordinate-fields">
              <UiSelect
                v-model="transportMode"
                :disabled="locked"
                :label="t('transport')"
                :options="transportOptions"
                :placeholder="t('mergeSelectTransport')"
              />
              <UiSelect
                v-model="buildMode"
                :disabled="locked"
                :label="t('segmentMode')"
                :options="buildOptions"
                :placeholder="t('mergeSelectBuild')"
              />
            </div>
          </section>
          <UiTextField
            v-model="name"
            :disabled="locked"
            :error="errors.name"
            :label="t('rename')"
            :maxlength="240"
            @blur="touch('name')"
          />
          <UiTextField
            v-model="description"
            :disabled="locked"
            :error="errors.description"
            :label="t('description')"
            :maxlength="8000"
            :rows="2"
            @blur="touch('description')"
          />
          <section
            v-if="loading || readStatus || photos.length"
            :aria-busy="loading"
            :aria-label="t('media')"
            class="merge-settings"
          >
            <h3>{{ t('media') }}</h3>
            <div v-if="loading" :aria-label="t('mergePhotoLoad')" role="status">
              <UiSkeleton class="merge-photo" />
            </div>
            <template v-else-if="readStatus">
              <EditorIssue compact :issue="translate(readStatus === 409 ? 'routeMedia.changed' : 'routeMedia.failed')" />
              <UiButton v-if="canRetryRead(readStatus)" @click="reload++">{{ translate('routeMedia.retry') }}</UiButton>
            </template>
            <template v-else>
              <div v-if="canChoosePhotos" class="merge-photo-info">
                <p class="editor-support">{{ t('mergePhotoChoice') }}</p>
                <p class="editor-support" role="status">{{ t('mergePhotosSelected', { count: selectedPhotos.size }) }}</p>
              </div>
              <div class="merge-photos">
                <template v-for="(photo, index) in photos" :key="photo.id">
                  <UiButton
                    v-if="canChoosePhotos"
                    :aria-label="t('photo', { number: index + 1 })"
                    :aria-pressed="selectedPhotos.has(photo.id)"
                    class="merge-photo"
                    :disabled="locked || (selectedPhotos.size === limit && !selectedPhotos.has(photo.id))"
                    variant="ghost"
                    @click="choosePhoto(photo.id)"
                  >
                    <img alt="" loading="lazy" :src="photo.href">
                    <span v-if="selectedPhotos.has(photo.id)" class="merge-photo-mark"><UiIcon name="check" /></span>
                  </UiButton>
                  <img
                    v-else
                    :alt="t('photo', { number: index + 1 })"
                    class="merge-photo"
                    loading="lazy"
                    :src="photo.href"
                  >
                </template>
              </div>
            </template>
          </section>
          <section v-if="describedSources.length" :aria-label="t('mergeSourceDescriptions')" class="merge-settings">
            <h3>{{ t('mergeSourceDescriptions') }}</h3>
            <div class="editor-coordinate-fields">
              <div v-for="{ track, label } in describedSources" :key="track.track_id" class="merge-source">
                <strong>{{ label }}</strong>
                <p>{{ track.description }}</p>
              </div>
            </div>
          </section>
        </div>
      </UiScrollArea>
      <div class="merge-actions merge-footer">
        <UiButton v-if="pointHasPhotos" @click="emit('close')">{{ t('close') }}</UiButton>
        <template v-else>
          <UiButton :disabled="busy" @click="emit('close')">{{ t('cancel') }}</UiButton>
          <UiButton v-if="canRetry" variant="primary" @click="emit('retry')">{{ t('retry') }}</UiButton>
          <UiButton
            v-else
            :disabled="!canSubmit"
            :loading="busy"
            type="submit"
            variant="primary"
          >
            {{ t('mergeConfirm') }}
          </UiButton>
        </template>
      </div>
    </form>
  </UiDialog>
</template>

<style scoped>
.editor-dialog :deep(.tk-dialog-header > div) {
  min-inline-size: 0;
}

.editor-dialog :deep(.tk-dialog-header p) {
  overflow-wrap: anywhere;
}

.editor-dialog :deep(.tk-dialog-header > .tk-icon-button) {
  align-self: flex-start;
  block-size: var(--tk-target);
}

.merge-dialog-fixed {
  overflow: hidden;
}

.merge-dialog-fixed :deep(.tk-dialog-inner) {
  box-sizing: border-box;
  block-size: 100%;
  min-block-size: 0;
  grid-template-rows: auto minmax(0, 1fr);
}

.merge-dialog-fixed .merge-form {
  min-block-size: 0;
  grid-template-rows: minmax(0, 1fr) auto;
  gap: var(--tk-space-3);
}

.merge-body {
  margin-inline-end: calc(-1 * var(--tk-space-2));
  padding: 2px var(--tk-space-2) 2px 2px;
  margin-inline-start: -2px;
}

.merge-fields {
  display: grid;
  gap: var(--tk-space-4);
}

.merge-footer {
  padding-block-start: var(--tk-space-3);
  border-block-start: 1px solid var(--tk-line);
}

@media (min-width: 768px) {
  .merge-dialog-fixed {
    block-size: min(48rem, var(--tk-dialog-max-height));
  }
}

.merge-source {
  min-inline-size: 0;
  padding: var(--tk-space-3);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-raised);
  overflow-wrap: anywhere;
}

.merge-source p {
  margin: var(--tk-space-1) 0 0;
  color: var(--tk-muted);
  font-size: var(--tk-text-sm);
  white-space: pre-line;
}

.merge-settings {
  display: grid;
  gap: var(--tk-space-2);
}

.merge-settings h3 {
  margin: 0;
  font-size: var(--tk-text-sm);
}

.merge-settings :deep(.tk-select-anchor) {
  min-inline-size: 0;
}

.merge-photo-info {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--tk-space-2);
}

.merge-photos {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
  gap: var(--tk-space-2);
}

.merge-photo {
  position: relative;
  display: block;
  min-width: 0;
  width: 100%;
  max-width: 104px;
  padding: 0;
  overflow: hidden;
  aspect-ratio: 4 / 3;
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  object-fit: cover;
}

.merge-photo :deep(.tk-ui-button-content), .merge-photo img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.merge-photo[aria-pressed="true"] {
  border-color: var(--tk-accent);
  outline: 1px solid var(--tk-accent);
}

.merge-photo-mark {
  position: absolute;
  inset: auto var(--tk-space-1) var(--tk-space-1) auto;
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 50%;
  background: var(--tk-surface);
  color: var(--tk-accent);
}

.merge-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--tk-space-2);
}

@media (width < 640px) {
  .merge-footer {
    display: grid;
    grid-auto-columns: minmax(0, 1fr);
    grid-auto-flow: column;
  }
}

@media (max-width: 440px) {
  .merge-settings .editor-coordinate-fields {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
