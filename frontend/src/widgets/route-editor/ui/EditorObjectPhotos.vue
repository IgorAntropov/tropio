<script setup lang="ts">
import {
  computed,
  nextTick,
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
  imageFileAccept,
  useImageFile,
} from '@fsd/shared/image-file';
import type { ImageUpload } from '@fsd/shared/image-file';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiDialog,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import type { EditorSelection } from '../types';
import { useEditorCopy } from './presentation';

const props = defineProps<{
  routeId?: string;
  revisionId?: string;
  target: EditorSelection;
  disabled?: boolean;
  canUpload?: boolean;
  canRetryUpload?: boolean;
  canEdit?: boolean;
}>();
const emit = defineEmits<{
  retryUpload: [];
  upload: [ImageUpload];
}>();
const { t } = useI18n();
const { t: editor } = useEditorCopy();
const input = useTemplateRef<HTMLInputElement>('fileInput');
const photos = shallowRef<RouteMediaItem[]>([]);
const selected = ref<number | null>(null);
const pending = ref(false);
const readStatus = ref<number>();
const reload = ref(0);
const file = useImageFile();
const reading = file.loading;
const fileError = file.error;
const photo = computed(() => selected.value === null ? undefined : photos.value[selected.value]);
let touchStart: { x: number; y: number } | undefined;
let invoker: HTMLElement | undefined;

watch([() => props.routeId, () => props.revisionId, () => props.target, reload], async ([route, revision, target], _old, onCleanup) => {
  selected.value = null;
  photos.value = [];
  readStatus.value = undefined;
  pending.value = Boolean(route && revision);
  if (!route || !revision) {
    return;
  }
  const request = new AbortController();
  onCleanup(() => request.abort());
  try {
    const { items } = await routeMediaApi.list(route, revision, request.signal);
    if (!request.signal.aborted) {
      photos.value = items.filter(item => item.source === target.type && item.object_id === target.id);
    }
  }
  catch (error) {
    if (!request.signal.aborted) {
      readStatus.value = readFailureStatus(error);
    }
  }
  finally {
    if (!request.signal.aborted) {
      pending.value = false;
    }
  }
}, { immediate: true });

async function choose(event: Event) {
  const field = event.target as HTMLInputElement;
  const chosen = field.files?.[0];
  field.value = '';
  if (chosen && props.canUpload && !props.disabled) {
    const upload = await file.read(chosen);
    if (upload && props.canUpload && !props.disabled) {
      emit('upload', upload);
    }
  }
}

function step(offset: number) {
  if (selected.value !== null && photos.value.length > 1) {
    selected.value = (selected.value + offset + photos.value.length) % photos.value.length;
  }
}

function openPhoto(index: number, event: MouseEvent) {
  invoker = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
  selected.value = index;
}

async function closePhoto() {
  const trigger = invoker;
  invoker = undefined;
  selected.value = null;
  await nextTick();
  trigger?.focus({ preventScroll: true });
}

function swipeStart(event: TouchEvent) {
  const point = event.touches[0];
  touchStart = point ? { x: point.clientX, y: point.clientY } : undefined;
}

function swipeEnd(event: TouchEvent) {
  const point = event.changedTouches[0];
  if (point && touchStart) {
    const dx = point.clientX - touchStart.x;
    if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(point.clientY - touchStart.y)) {
      step(dx < 0 ? 1 : -1);
    }
  }
  touchStart = undefined;
}
</script>

<template>
  <section v-if="canEdit || revisionId" :aria-label="editor('media')" class="editor-route-photos">
    <span class="editor-route-photo-heading">{{ editor('media') }}</span>
    <input
      ref="fileInput"
      :accept="imageFileAccept"
      :aria-label="t('routeMedia.add')"
      hidden
      type="file"
      @change="choose"
    >
    <p v-if="!revisionId && canEdit" class="editor-support">{{ t('routeMedia.saveFirst') }}</p>
    <p v-if="fileError" class="tk-field-error" role="alert">{{ t(fileError) }}</p>
    <p v-if="readStatus" class="tk-field-error" role="alert">
      {{ t(readStatus === 409 ? 'routeMedia.changed' : 'routeMedia.failed') }}
    </p>
    <button
      v-if="readStatus && canRetryRead(readStatus)"
      class="tk-button"
      type="button"
      @click="reload++"
    >
      {{ t('routeMedia.retry') }}
    </button>
    <button
      v-if="canRetryUpload"
      class="tk-button"
      :disabled="disabled"
      type="button"
      @click="emit('retryUpload')"
    >
      {{ t('routeMedia.retryUpload') }}
    </button>
    <div v-if="revisionId" :aria-busy="pending" class="editor-route-photo-strip">
      <button
        v-if="canEdit"
        class="tk-button editor-route-photo-thumb editor-route-photo-add"
        :disabled="disabled || !canUpload || reading"
        type="button"
        @click="input?.click()"
      >
        <UiIcon aria-hidden="true" name="plus" />
        <span>{{ t(reading ? 'routeMedia.reading' : disabled ? 'routeMedia.saving' : 'routeMedia.add') }}</span>
      </button>
      <UiSkeleton v-if="pending" class="editor-route-photo-thumb" />
      <button
        v-for="(item, index) in photos"
        :key="item.id"
        :aria-label="editor('photo', { number: index + 1 })"
        class="editor-route-photo-thumb"
        type="button"
        @click="openPhoto(index, $event)"
      >
        <img alt="" loading="lazy" :src="item.href">
      </button>
    </div>
  </section>
  <Teleport to="body">
    <UiDialog
      v-if="photo"
      class="editor-dialog"
      :model-value="true"
      size="large"
      :title="editor('photoCount', { current: (selected ?? 0) + 1, total: photos.length })"
      @keydown.left.prevent="step(-1)"
      @keydown.right.prevent="step(1)"
      @update:model-value="!$event && closePhoto()"
    >
      <img
        :alt="editor('photo', { number: (selected ?? 0) + 1 })"
        class="editor-poi-photo"
        :src="photo.href"
        @touchend.passive="swipeEnd"
        @touchstart.passive="swipeStart"
      >
      <div v-if="photos.length > 1" class="editor-photo-controls">
        <button
          :aria-label="editor('previousPhoto')"
          class="tk-button tk-icon-button"
          type="button"
          @click="step(-1)"
        >‹</button>
        <button
          :aria-label="editor('nextPhoto')"
          class="tk-button tk-icon-button"
          type="button"
          @click="step(1)"
        >›</button>
      </div>
    </UiDialog>
  </Teleport>
</template>

<style scoped>
.editor-route-photos {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-items: start;
  gap: var(--tk-space-2);
}

.editor-route-photo-heading {
  font-size: var(--tk-text-sm);
  font-weight: 600;
}

.editor-route-photo-strip {
  display: flex;
  gap: var(--tk-space-2);
  max-inline-size: 100%;
  min-inline-size: 0;
  padding: 2px;
  overflow-x: auto;
}

.editor-route-photo-thumb {
  box-sizing: border-box;
  flex: none;
  inline-size: 88px;
  block-size: 66px;
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background-color: var(--tk-raised);
}

button.editor-route-photo-thumb:not(:disabled) {
  cursor: pointer;
}

.editor-route-photo-thumb:focus-visible {
  outline: 2px solid var(--tk-focus);
  outline-offset: -2px;
}

.editor-route-photo-add {
  display: grid;
  justify-items: center;
  align-content: center;
  gap: var(--tk-space-1);
  padding-inline: var(--tk-space-1);
  border-style: dashed;
  font-size: var(--tk-text-sm);
  font-weight: 500;
  white-space: normal;
}

.editor-route-photo-thumb img {
  display: block;
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}

.editor-poi-photo {
  touch-action: pan-y;
}
</style>
