<script setup lang="ts">
import {
  computed,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue';
import type { Position } from '@fsd/shared/api';
import type { PoiPublication } from '@fsd/shared/api/poi-publications';
import {
  poiReportReasonLabel,
  poiReportTargetLabel,
} from '@fsd/shared/i18n/poi-report-labels';
import {
  imageFileAccept,
  useImageFile,
} from '@fsd/shared/image-file';
import {
  UiButton,
  UiDialog,
  UiPhotoAddButton,
  UiPhotoViewer,
  UiSelect,
  UiSkeleton,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';
import { publicationStatus } from '../model/author-publication';
import type { TripSourceStatus } from '../model/poi-trip-source';
import { useAuthorPoiForm } from '../model/use-author-poi-form';
import AuthorPoiStatistics from './AuthorPoiStatistics.vue';

const props = defineProps<{
  poiId?: string;
  categories: { value: string; label: string }[];
  categoriesPending: boolean;
  categoriesFailed: boolean;
  tripSourceStatus?: TripSourceStatus;
  initialName?: string;
  returnToRoute?: boolean;
  viewerId: string | null;
}>();
const emit = defineEmits<{
  back: [];
  position: [];
  saved: [item: PoiPublication];
  retryCategories: [];
  retrySource: [];
}>();
const position = defineModel<Position>('position');
const {
  id, record, name, categoryId, description, photos, pending, busy, issue, message, conflict, review, input, changed,
  load, save, reviewSubmission, confirmReview, changeState, upload, removePhoto,
} = useAuthorPoiForm(props.poiId, position, item => emit('saved', item));

const { locale, t } = useI18n();
const photoInput = useTemplateRef<HTMLInputElement>('photoInput');
const viewer = useTemplateRef<InstanceType<typeof UiPhotoViewer>>('viewer');
const photoIndex = ref(0);
const { read: readPhoto, loading: photoReading, error: photoError } = useImageFile();
const uploadCandidate = shallowRef<{ file: File; localId: string }>();
const confirmation = shallowRef<{ action: 'withdraw' | 'photo'; mediaId?: string }>();
const nameTouched = ref(false);
const descriptionTouched = ref(false);
const reason = ref('');
const reasonTouched = ref(false);
const photoLimit = 20;

const status = computed(() => record.value && publicationStatus(record.value));
const correctionRequested = computed(() => record.value?.moderation_feedback?.some(item => item.action === 'request_correction'));
const feedbackTitle = {
  request_correction: 'Запрошено исправление',
  hide_photo: 'Фото скрыто',
  withdraw_publication: 'Публикация снята',
} as const;
const feedbackStep = {
  edit_and_submit: 'Исправь указанные сведения и отправь карточку на проверку.',
  review_remaining_photos: 'Проверь оставшиеся фото в карточке.',
  submit_for_review: 'Внеси правки и отправь карточку на проверку.',
} as const;
const feedbackDate = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }));
const locked = computed(() => busy.value || photoReading.value || conflict.value || record.value?.state === 'pending');
const validName = computed(() => !!name.value.trim() && [...name.value.trim()].length <= 120);
const validDescription = computed(() => [...description.value.trim()].length <= 4000);
const category = computed(() => categoryId.value ? [categoryId.value] : []);
const canSave = computed(() => !!input.value && !props.categoriesPending && !props.categoriesFailed
  && (!record.value || changed.value || !record.value.workflow_revision_id));
const canSubmit = computed(() => !!record.value && !!input.value && !props.categoriesPending && !props.categoriesFailed
  && (record.value.state !== 'published' || changed.value));
const requiresReason = computed(() => review.value?.check.items.some(item => item.kind === 'likely'));
const normalizedReason = computed(() => reason.value.trim());
const validReason = computed(() => (!requiresReason.value || !!normalizedReason.value)
  && [...normalizedReason.value].length <= 240);
const modalOpen = computed({
  get: () => !!review.value,
  set: (open) => {
    if (!open) {
      review.value = undefined;
    }
  },
});
const confirmationOpen = computed({
  get: () => !!confirmation.value,
  set: (open) => {
    if (!open) {
      confirmation.value = undefined;
    }
  },
});
const images = computed(() => photos.value.map((photo, index) => ({
  id: photo.media_id,
  src: photo.href,
  alt: `Фото ${index + 1}`,
})));
const publishedOnly = computed(() => (record.value?.public_media_ids ?? []).filter(mediaId =>
  !photos.value.some(photo => photo.media_id === mediaId)));

watch(review, () => {
  reason.value = '';
  reasonTouched.value = false;
});

watch(() => props.initialName, (initialName) => {
  if (initialName !== undefined) {
    name.value = initialName;
  }
}, { immediate: true });

onMounted(() => {
  if (props.poiId) {
    void load();
  }
});

async function selectPhoto(event: Event) {
  const field = event.currentTarget as HTMLInputElement;
  const file = field.files?.[0];
  field.value = '';
  if (!file || locked.value || photos.value.length >= photoLimit) {
    return;
  }
  uploadCandidate.value = undefined;
  const image = await readPhoto(file);
  if (image) {
    const uploadFile = file.type ? file : new File([file], file.name, { type: image.content_type });
    uploadCandidate.value = { file: uploadFile, localId: crypto.randomUUID() };
    await retryPhoto();
  }
}

async function retryPhoto() {
  const candidate = uploadCandidate.value;
  if (!candidate) {
    return;
  }
  await upload(candidate.file, candidate.localId);
  if (!issue.value) {
    uploadCandidate.value = undefined;
  }
}

async function confirmAction() {
  const selected = confirmation.value;
  if (!selected) {
    return;
  }
  if (selected.action === 'photo' && selected.mediaId) {
    await removePhoto(selected.mediaId);
  }
  if (selected.action === 'withdraw') {
    await changeState('withdraw');
  }
  if (!issue.value) {
    confirmation.value = undefined;
  }
}

function askRemovePhoto(mediaId: string) {
  if (!record.value?.public_media_ids?.includes(mediaId)) {
    void removePhoto(mediaId);
    return;
  }
  confirmation.value = { action: 'photo', mediaId };
}

function excludePhoto(mediaId: string) {
  photos.value = photos.value.filter(photo => photo.media_id !== mediaId);
}
</script>

<template>
  <div class="poi-author-editor">
    <div class="poi-author-editor__heading">
      <UiButton
        v-if="!returnToRoute"
        :disabled="busy"
        variant="ghost"
        @click="emit('back')"
      >К моим местам</UiButton>
      <h2 class="tk-section-title">{{ props.poiId ? 'Карточка места' : id ? 'Карточка места' : 'Новое место' }}</h2>
      <div v-if="record && status" class="poi-author-editor__status">
        <UiStatus :tone="status.tone">{{ status.text }}</UiStatus>
        <AuthorPoiStatistics
          v-if="viewerId"
          :place-name="record.draft.name"
          :poi-id="record.poi_id"
          :publication-revision="record.workflow_revision_id"
          :viewer-id="viewerId"
        />
      </div>
    </div>

    <div v-if="pending || tripSourceStatus === 'loading'" aria-busy="true" class="poi-author-editor__loading">
      <span class="tk-sr-only" role="status">{{ pending ? 'Загружаем карточку' : 'Загружаем остановку' }}</span>
      <UiSkeleton v-for="line in 4" :key="line" />
    </div>

    <template v-else-if="tripSourceStatus === 'unavailable' || tripSourceStatus === 'failed'">
      <p class="tk-field-error" role="alert">
        {{ tripSourceStatus === 'unavailable' ? 'Остановка недоступна.' : 'Не удалось загрузить остановку.' }}
      </p>
      <UiButton v-if="tripSourceStatus === 'failed'" @click="emit('retrySource')">Повторить</UiButton>
    </template>

    <template v-else-if="props.poiId && !record">
      <p class="tk-field-error" role="alert">{{ issue || 'Не удалось открыть карточку.' }}</p>
      <UiButton :loading="busy" @click="load">Повторить</UiButton>
    </template>

    <form
      v-else
      class="poi-author-editor__form"
      novalidate
      @submit.prevent="save"
    >
      <p v-if="record?.reason" class="poi-author-editor__reason"><strong>Причина отказа</strong>{{ record.reason }}</p>
      <section v-if="record?.moderation_feedback?.length" aria-labelledby="poi-author-feedback-title" class="poi-author-feedback">
        <h3 id="poi-author-feedback-title" class="tk-section-title">Решения по жалобам</h3>
        <ul class="poi-author-feedback-list">
          <li v-for="feedback in record.moderation_feedback" :key="feedback.decision_id">
            <UiStatus tone="warning">{{ feedbackTitle[feedback.action] }}</UiStatus>
            <p>
              {{ feedback.photo_number ? `Фото № ${feedback.photo_number} в прежней галерее` : poiReportTargetLabel[feedback.target.kind] }}
              · {{ poiReportReasonLabel[feedback.reason] }}
            </p>
            <time class="tk-muted" :datetime="feedback.decided_at">{{ feedbackDate.format(new Date(feedback.decided_at)) }}</time>
            <p class="tk-muted">
              {{ record.state === 'pending' && feedback.next_step !== 'review_remaining_photos'
                ? 'Правка уже на проверке.'
                : feedbackStep[feedback.next_step] }}
            </p>
          </li>
        </ul>
      </section>

      <UiTextField
        v-model="name"
        :disabled="locked"
        :error="nameTouched && !validName ? 'Введи название до 120 символов.' : undefined"
        label="Название"
        :maxlength="240"
        required
        @blur="nameTouched = true"
      />
      <div v-if="categoriesFailed" class="poi-author-editor__feedback">
        <p class="tk-field-error" role="alert">Не удалось загрузить типы мест.</p>
        <UiButton :disabled="locked" @click="emit('retryCategories')">Повторить</UiButton>
      </div>
      <UiSelect
        v-else
        class="poi-author-editor__category"
        :disabled="locked"
        label="Тип места"
        :model-value="category"
        :options="categories"
        :pending="categoriesPending"
        placeholder="Выбери тип"
        @update:model-value="categoryId = $event[0] ?? ''"
      >
        <template #label>Тип места <span aria-hidden="true" class="tk-required">*</span></template>
      </UiSelect>

      <section aria-label="Положение места" class="poi-author-editor__position">
        <div>
          <strong>Точка на карте <span aria-hidden="true" class="tk-required">*</span></strong>
          <p v-if="position">{{ position.lat.toFixed(5) }}°, {{ position.lon.toFixed(5) }}°</p>
        </div>
        <UiButton
          :disabled="locked"
          variant="secondary"
          @click="emit('position')"
        >{{ position ? 'Изменить точку' : 'Указать на карте' }}</UiButton>
      </section>

      <UiTextField
        v-model="description"
        :disabled="locked"
        :error="descriptionTouched && !validDescription ? 'Умести описание в 4000 символов.' : undefined"
        label="Описание и рекомендации"
        :max-rows="8"
        :maxlength="8000"
        :rows="4"
        @blur="descriptionTouched = true"
      />

      <section v-if="record" aria-label="Фотографии места" class="poi-author-editor__photos">
        <h3 class="tk-section-title">Фотографии</h3>
        <ul v-if="images.length" class="poi-author-editor__photo-list">
          <li v-for="(photo, index) in images" :key="photo.id">
            <UiButton
              :aria-label="`Открыть фото ${index + 1}`"
              class="poi-author-editor__thumbnail"
              variant="ghost"
              @click="viewer?.open($event.currentTarget as HTMLElement, index)"
            ><img :alt="photo.alt" loading="lazy" :src="photo.src"></UiButton>
            <UiButton
              v-if="record.state !== 'pending' && record.public_media_ids?.includes(photo.id)"
              :aria-label="`Убрать фото ${index + 1} из черновика`"
              :disabled="busy || conflict"
              size="sm"
              variant="ghost"
              @click="excludePhoto(photo.id)"
            >Убрать из черновика</UiButton>
            <UiButton
              :aria-label="record.public_media_ids?.includes(photo.id) ? `Снять фото ${index + 1} с публикации сейчас` : `Удалить фото ${index + 1}`"
              :disabled="busy || conflict"
              size="sm"
              variant="ghost"
              @click="askRemovePhoto(photo.id)"
            >{{ record.public_media_ids?.includes(photo.id) ? 'Снять сразу' : 'Удалить' }}</UiButton>
          </li>
        </ul>
        <template v-if="publishedOnly.length">
          <h4 class="tk-section-title">Фото в опубликованной карточке</h4>
          <ul class="poi-author-editor__photo-list">
            <li v-for="(mediaId, index) in publishedOnly" :key="mediaId">
              <img
                :alt="`Опубликованное фото ${index + 1}`"
                class="poi-author-editor__published-photo"
                loading="lazy"
                :src="`/api/v1/pois/${record.poi_id}/media/${mediaId}`"
              >
              <UiButton
                :aria-label="`Снять опубликованное фото ${index + 1} сейчас`"
                :disabled="busy || conflict"
                size="sm"
                variant="ghost"
                @click="askRemovePhoto(mediaId)"
              >Снять сразу</UiButton>
            </li>
          </ul>
        </template>
        <UiPhotoViewer
          v-if="images.length"
          ref="viewer"
          v-model:index="photoIndex"
          :images="images"
          label="Фотографии места"
        />
        <template v-if="record.state !== 'pending' && photos.length < photoLimit">
          <input
            ref="photoInput"
            :accept="imageFileAccept"
            hidden
            type="file"
            @change="selectPhoto"
          >
          <UiPhotoAddButton :disabled="locked" label="Добавить фото" @click="photoInput?.click()" />
        </template>
        <p v-else-if="photos.length >= photoLimit" class="tk-muted">В карточке может быть до 20 фото.</p>
        <p v-if="photoError" class="tk-field-error" role="alert">{{ t(photoError) }}</p>
        <UiButton v-if="uploadCandidate && issue" :disabled="locked" @click="retryPhoto">Повторить загрузку фото</UiButton>
      </section>

      <div class="poi-author-editor__feedback">
        <p v-if="issue && !confirmation && !review" class="tk-field-error" role="alert">{{ issue }}</p>
        <UiButton v-if="conflict" :loading="busy" @click="load">Открыть актуальные данные</UiButton>
        <UiStatus v-if="message" role="status" tone="success">{{ message }}</UiStatus>
      </div>

      <div class="poi-author-editor__actions">
        <NuxtLink
          v-if="record?.has_publication"
          class="tk-text-link"
          :to="`/pois/${record.poi_id}`"
        >Открыть опубликованную карточку</NuxtLink>
        <UiButton
          v-if="record?.state === 'pending'"
          :disabled="conflict"
          :loading="busy"
          @click="changeState('cancel')"
        >
          Отозвать заявку
        </UiButton>
        <template v-else>
          <UiButton :disabled="locked || !canSave" type="submit" variant="secondary">Сохранить черновик</UiButton>
          <UiButton
            v-if="record && (record.state !== 'published' || changed)"
            :disabled="locked || !canSubmit"
            variant="primary"
            @click="reviewSubmission"
          >{{ correctionRequested ? 'Отправить исправление' : 'Проверить и отправить' }}</UiButton>
        </template>
        <UiButton
          v-if="record?.has_publication"
          :disabled="busy || conflict"
          variant="ghost"
          @click="confirmation = { action: 'withdraw' }"
        >Снять с публикации</UiButton>
      </div>
    </form>

    <UiDialog
      v-model="modalOpen"
      :persistent="busy"
      :title="review?.command === 'create' ? 'Похожие места' : 'Отправить место на проверку'"
    >
      <div v-if="review" class="poi-author-editor__dialog">
        <p v-if="review.moved" class="poi-author-editor__warning">
          Прежняя точка сразу исчезнет с общей карты. Поездки, чья геометрия зависит от неё, могут исчезнуть из публичной выдачи.
          Новая точка появится после одобрения. Зависимым маршрутам может понадобиться пересборка.
        </p>
        <p v-if="!review.check.items.length">Модератор проверит сохранённую версию карточки.</p>
        <template v-else>
          <p>Проверь, есть ли среди совпадений это место.</p>
          <ul class="poi-author-editor__matches">
            <li v-for="candidate in review.check.items" :key="candidate.poi.poi_id">
              <NuxtLink
                v-if="!candidate.poi.visibility || (candidate.poi.visibility === 'global' && candidate.poi.moderation_status === 'approved')"
                class="tk-text-link"
                rel="noopener noreferrer"
                target="_blank"
                :to="`/pois/${candidate.poi.poi_id}`"
              >{{ candidate.poi.name }}</NuxtLink>
              <NuxtLink
                v-else-if="candidate.poi.visibility === 'private'"
                class="tk-text-link"
                rel="noopener noreferrer"
                target="_blank"
                :to="{ path: '/pois/manage', query: { edit: candidate.poi.poi_id } }"
              >{{ candidate.poi.name }}</NuxtLink>
              <span v-else>{{ candidate.poi.name }}</span>
              <small>{{ candidate.category_label }} · {{ Math.round(candidate.distance_m) }} м</small>
            </li>
          </ul>
        </template>
        <UiTextField
          v-if="requiresReason"
          v-model="reason"
          :disabled="busy"
          :error="reasonTouched && !validReason ? 'Объясни отличие в пределах 240 символов.' : undefined"
          label="Чем места различаются?"
          :maxlength="480"
          required
          :rows="2"
          @blur="reasonTouched = true"
        />
        <p v-if="issue" class="tk-field-error" role="alert">{{ issue }}</p>
        <div class="poi-author-editor__dialog-actions">
          <UiButton :disabled="busy" variant="secondary" @click="modalOpen = false">Отмена</UiButton>
          <UiButton
            :disabled="!validReason"
            :loading="busy"
            variant="primary"
            @click="confirmReview(normalizedReason || undefined)"
          >
            {{ review.command === 'create' ? 'Создать отдельный черновик' : 'Отправить на проверку' }}
          </UiButton>
        </div>
      </div>
    </UiDialog>

    <UiDialog
      v-model="confirmationOpen"
      layout="confirmation"
      :persistent="busy"
      :title="confirmation?.action === 'photo' ? 'Снять фотографию?' : 'Снять место с публикации?'"
    >
      <div v-if="confirmation" class="poi-author-editor__dialog">
        <p v-if="confirmation.action === 'photo'">
          Фотография сразу исчезнет из доступных карточек места.
          <template v-if="record?.state === 'pending'">Заявка вернётся в черновик, её можно будет отправить заново.</template>
        </p>
        <p v-else>Место сразу исчезнет с общей карты. Поездки, чья геометрия зависит от точки, могут исчезнуть из публичной выдачи.</p>
        <p v-if="issue" class="tk-field-error" role="alert">{{ issue }}</p>
        <div class="poi-author-editor__dialog-actions">
          <UiButton :disabled="busy" @click="confirmationOpen = false">Отмена</UiButton>
          <UiButton :loading="busy" variant="danger" @click="confirmAction">Снять</UiButton>
        </div>
      </div>
    </UiDialog>
  </div>
</template>

<style scoped>
.poi-author-editor,
.poi-author-editor__form,
.poi-author-editor__heading,
.poi-author-editor__photos,
.poi-author-editor__dialog,
.poi-author-editor__feedback,
.poi-author-editor__loading,
.poi-author-editor__actions {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: var(--tk-space-3);
}

.poi-author-editor__feedback:empty { display: none; }
.poi-author-editor__heading .tk-ui-button,
.poi-author-editor__heading .tk-status,
.poi-author-editor__photos > .tk-ui-button { justify-self: start; }
.poi-author-editor__status { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-3); }

.poi-author-editor__form { gap: var(--tk-space-4); }
.poi-author-editor__position { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--tk-space-2); }
.poi-author-editor__position p, .poi-author-editor__dialog p, .poi-author-editor__feedback p { margin: 0; }
.poi-author-editor__position p, .poi-author-editor__matches small { color: var(--tk-muted); }

.poi-author-editor__reason,
.poi-author-editor__warning {
  padding: var(--tk-space-3);
  border-radius: var(--tk-radius);
  background: color-mix(in srgb, var(--tk-warning) 10%, var(--tk-surface));
  color: var(--tk-ink);
  overflow-wrap: anywhere;
}

.poi-author-editor__reason { display: grid; gap: var(--tk-space-1); margin: 0; }
.poi-author-feedback, .poi-author-feedback-list, .poi-author-feedback-list li { display: grid; gap: var(--tk-space-2); }
.poi-author-feedback-list { padding: 0; margin: 0; list-style: none; }
.poi-author-feedback-list li { justify-items: start; padding: var(--tk-space-3); border: 1px solid var(--tk-line); border-radius: var(--tk-radius); }
.poi-author-feedback-list p { margin: 0; overflow-wrap: anywhere; }
.poi-author-editor__loading .tk-skeleton { block-size: 2.75rem; }
.poi-author-editor__category { grid-template-columns: minmax(0, 1fr); }
.poi-author-editor a { color: var(--tk-accent); }
.poi-author-editor__dialog-actions { display: flex; flex-wrap: wrap; justify-content: end; gap: var(--tk-space-2); }

.poi-author-editor__matches {
  display: grid;
  gap: var(--tk-space-2);
  margin: 0;
  padding-inline-start: var(--tk-space-4);
  overflow-wrap: anywhere;
}
.poi-author-editor__matches small { display: block; }

.poi-author-editor__photo-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 8.5rem), 1fr));
  gap: var(--tk-space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.poi-author-editor__photo-list li { display: grid; min-inline-size: 0; gap: var(--tk-space-1); }
.poi-author-editor__published-photo { inline-size: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: var(--tk-radius); }
.poi-author-editor__thumbnail { padding: 0; overflow: hidden; aspect-ratio: 1; background: var(--tk-raised); }
.poi-author-editor__thumbnail :deep(.tk-ui-button-content) { display: block; inline-size: 100%; block-size: 100%; }
.poi-author-editor__thumbnail img { display: block; inline-size: 100%; block-size: 100%; object-fit: cover; }
</style>
