<script setup lang="ts">
import {
  computed,
  ref,
} from 'vue';
import { PoiRating } from '@fsd/features/rate-poi';
import {
  PoiDuplicateReportAction,
  usePrimaryPoi,
} from '@fsd/features/report-poi-duplicate';
import { editorApi } from '@fsd/shared/api/editor';
import {
  UiButton,
  UiDialog,
} from '@fsd/shared/ui/kit';
import type { EditorPoi } from '../types';
import { useEditorCopy } from './presentation';

const props = defineProps<{
  poi: EditorPoi;
  canReplace?: boolean;
  ratingTripId?: string;
  refreshRatingContext?: (id: string, signal: AbortSignal) => Promise<boolean>;
}>();
const emit = defineEmits<{ close: []; replace: [id: string]; ratingUnavailable: [id: string] }>();
const { t } = useEditorCopy();
const { displayed, showingPrimary, loading, issue, openPrimary, returnToOriginal } = usePrimaryPoi(() => props.poi, editorApi.getPoi);
const selected = ref<number | null>(null);
const media = computed(() => displayed.value?.media ?? []);
const photo = computed(() => selected.value === null ? null : media.value[selected.value]);
let touchX = 0;

function refreshRating(signal: AbortSignal) {
  return props.refreshRatingContext?.(props.poi.poi_id, signal) ?? Promise.resolve(false);
}

function step(offset: number) {
  if (selected.value === null || !media.value.length) {
    return;
  }
  selected.value = (selected.value + offset + media.value.length) % media.value.length;
}

function hidePhoto() {
  if (photo.value) {
    selected.value = null;
  }
  else {
    emit('close');
  }
}

function onTouchStart(event: TouchEvent) {
  touchX = event.touches[0]?.clientX ?? 0;
}
function onTouchEnd(event: TouchEvent) {
  const diff = (event.changedTouches[0]?.clientX ?? touchX) - touchX;
  if (Math.abs(diff) >= 40) {
    step(diff < 0 ? 1 : -1);
  }
}
</script>

<template>
  <UiDialog
    v-if="displayed"
    :key="photo ? 'photo' : 'poi'"
    class="editor-dialog"
    :model-value="true"
    :title="photo ? t('photoCount', { current: (selected ?? 0) + 1, total: media.length }) : displayed.name"
    @keydown.left="step(-1)"
    @keydown.right="step(1)"
    @update:model-value="!$event && hidePhoto()"
  >
    <template v-if="photo">
      <img
        :alt="t('photo', { number: (selected ?? 0) + 1 })"
        class="editor-poi-photo"
        :src="photo.href"
        @touchend.passive="onTouchEnd"
        @touchstart.passive="onTouchStart"
      >
      <div v-if="media.length > 1" class="editor-photo-controls">
        <button
          :aria-label="t('previousPhoto')"
          class="tk-button tk-icon-button"
          type="button"
          @click="step(-1)"
        >‹</button>
        <button
          :aria-label="t('nextPhoto')"
          class="tk-button tk-icon-button"
          type="button"
          @click="step(1)"
        >›</button>
      </div>
    </template>
    <template v-else>
      <div v-if="showingPrimary || displayed.primary_poi_id" class="editor-poi-primary">
        <UiButton v-if="showingPrimary" variant="ghost" @click="returnToOriginal">К исходному месту</UiButton>
        <UiButton
          v-else
          :loading="loading"
          variant="ghost"
          @click="openPrimary"
        >Открыть основное место</UiButton>
        <p v-if="issue" class="tk-field-error" role="alert">
          {{ issue === 'unavailable' ? 'Основное место сейчас недоступно.' : 'Не удалось открыть основное место. Повтори попытку.' }}
        </p>
      </div>
      <p v-if="displayed.description" class="editor-poi-description">{{ displayed.description }}</p>
      <PoiRating
        v-if="ratingTripId && refreshRatingContext && !showingPrimary"
        :key="ratingTripId + '/' + poi.poi_id"
        :place-name="poi.name"
        :poi-id="poi.poi_id"
        :refresh-context="refreshRating"
        :trip-id="ratingTripId"
        @unavailable="emit('ratingUnavailable', poi.poi_id)"
      />
      <div v-if="media.length" :aria-label="t('media')" class="editor-poi-media">
        <button
          v-for="(item, index) in media"
          :key="item.media_id"
          :aria-label="t('photo', { number: index + 1 })"
          type="button"
          @click="selected = index"
        >
          <img alt="" loading="lazy" :src="item.href">
        </button>
      </div>
      <div class="editor-poi-details-actions">
        <UiButton v-if="canReplace && !showingPrimary" variant="secondary" @click="emit('replace', poi.poi_id)">Заменить в этой поездке</UiButton>
        <PoiDuplicateReportAction :key="displayed.poi_id" :poi="displayed" :public-card="showingPrimary" />
      </div>
    </template>
  </UiDialog>
</template>

<style scoped>
.editor-poi-details-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--tk-space-2);
}
.editor-poi-details-actions:empty { display: none; }
.editor-poi-primary {
  display: grid;
  justify-items: start;
  gap: var(--tk-space-1);
}
.editor-poi-primary p { margin: 0; }
</style>
