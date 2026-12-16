<script setup lang="ts">
import type { PoiPublication } from '@fsd/shared/api/poi-publications';
import {
  poiReportReasonLabel,
  poiReportTargetLabel,
} from '@fsd/shared/i18n/poi-report-labels';
import {
  UiButton,
  UiPhotoViewer,
  UiSelect,
  UiTextField,
} from '@fsd/shared/ui/kit';

const props = defineProps<{ item: PoiPublication; category?: string; disabled: boolean; linkedCase?: string }>();
const emit = defineEmits<{ decide: [decision: 'approved' | 'rejected', reason?: string, corrected?: readonly string[]] }>();
const { locale } = useI18n();
const coordinates = computed(() => {
  const format = new Intl.NumberFormat(locale.value, { maximumFractionDigits: 6, useGrouping: false });
  return `${format.format(props.item.draft.position.lat)}°, ${format.format(props.item.draft.position.lon)}°`;
});
const photos = computed(() => props.item.draft.media.map((photo, index) => ({
  id: photo.media_id,
  src: photo.href,
  alt: `Фото места ${index + 1}`,
})));
const photoViewer = useTemplateRef<InstanceType<typeof UiPhotoViewer>>('photoViewer');
const photoIndex = ref(0);
const rejection = ref(false);
const reason = ref('');
const reasonTouched = ref(false);
const corrected = ref<readonly string[]>([]);
const linkedCorrection = computed(() => props.item.report_corrections?.find(item => item.case_id === props.linkedCase));
const correctionOptions = computed(() => (props.item.report_corrections ?? []).map((item) => {
  const { target } = item;
  const index = target.kind === 'photo' ? photos.value.findIndex(photo => photo.id === target.media_id) : -1;
  const field = target.kind !== 'photo'
    ? poiReportTargetLabel[target.kind]
    : index === -1 ? `Снятое фото · дело ${item.case_id.slice(0, 8)}` : `Фото ${index + 1}`;
  return {
    value: item.case_id,
    label: `${field} · ${poiReportReasonLabel[item.reason]}`,
    disabled: corrected.value.length >= 20 && !corrected.value.includes(item.case_id),
  };
}));
const reasonTitle = useTemplateRef<HTMLElement>('reasonTitle');
const approvalActions = useTemplateRef<HTMLElement>('approvalActions');
const reasonTooLong = computed(() => [...reason.value.trim()].length > 1000);
const reasonValid = computed(() => !!reason.value.trim() && !reasonTooLong.value);
const reasonError = computed(() => reasonTouched.value && !reasonValid.value
  ? reasonTooLong.value ? 'Укажи причину до 1 000 символов' : 'Укажи причину отказа'
  : undefined);

async function openRejection() {
  rejection.value = true;
  await nextTick();
  reasonTitle.value?.focus();
}

async function cancelRejection() {
  rejection.value = false;
  await nextTick();
  approvalActions.value?.querySelector('button')?.focus();
}

function submitRejection() {
  if (reasonValid.value && !props.disabled) {
    emit('decide', 'rejected', reason.value);
  }
}
</script>

<template>
  <div class="poi-review">
    <p v-if="item.has_publication" class="poi-review-previous">На общей карте доступна предыдущая версия.</p>
    <dl class="poi-review-fields">
      <div>
        <dt>Тип места</dt>
        <dd>{{ category ?? 'Тип пока недоступен' }}</dd>
      </div>
      <div>
        <dt>Координаты</dt>
        <dd>{{ coordinates }}</dd>
      </div>
      <div v-if="item.draft.description">
        <dt>Описание</dt>
        <dd class="poi-review-description">{{ item.draft.description }}</dd>
      </div>
      <div v-if="item.duplicate_reason">
        <dt>Почему это отдельное место</dt>
        <dd class="poi-review-description">{{ item.duplicate_reason }}</dd>
      </div>
    </dl>
    <div v-if="photos.length" aria-label="Фотографии места" class="poi-review-photos">
      <UiButton
        v-for="(photo, index) in photos"
        :key="photo.id"
        :aria-label="`Открыть фото ${index + 1}`"
        :disabled="disabled"
        variant="ghost"
        @click="photoViewer?.open($event.currentTarget as HTMLElement, index)"
      ><img :alt="photo.alt" loading="lazy" :src="photo.src"></UiButton>
      <UiPhotoViewer
        ref="photoViewer"
        v-model:index="photoIndex"
        :images="photos"
        label="Фотографии места"
      />
    </div>
    <form
      v-if="rejection"
      class="poi-review-rejection"
      novalidate
      @submit.prevent="submitRejection"
    >
      <h3 ref="reasonTitle" class="tk-section-title" tabindex="-1">Отказ в публикации</h3>
      <UiTextField
        v-model="reason"
        :disabled="disabled"
        :error="reasonError"
        label="Причина отказа"
        required
        :rows="4"
        @blur="reasonTouched = true"
      />
      <div class="poi-review-actions">
        <UiButton :disabled="disabled" @click="cancelRejection">Отмена</UiButton>
        <UiButton :disabled="disabled || !reasonValid" type="submit" variant="danger">Отправить отказ</UiButton>
      </div>
    </form>
    <template v-else>
      <div v-if="correctionOptions.length" class="poi-review-corrections">
        <UiSelect
          v-model="corrected"
          :disabled="disabled"
          label="Исправленные жалобы"
          multiple
          :options="correctionOptions"
          placeholder="Выбрать проверенные исправления"
        />
        <NuxtLink
          v-if="linkedCorrection"
          class="tk-text-link"
          no-prefetch
          :to="{ path: '/moderation/poi-reports', query: { case: linkedCorrection.case_id } }"
        >Открыть связанное дело</NuxtLink>
        <p class="tk-muted">Отмеченные дела закроются при одобрении правки.</p>
      </div>
      <div ref="approvalActions" class="poi-review-actions">
        <UiButton :disabled="disabled" @click="openRejection">Отклонить</UiButton>
        <UiButton
          :disabled="disabled || !item.workflow_revision_id"
          variant="primary"
          @click="emit('decide', 'approved', undefined, corrected)"
        >Одобрить</UiButton>
      </div>
    </template>
  </div>
</template>

<style scoped>
.poi-review, .poi-review-fields, .poi-review-rejection {
  display: grid;
  gap: var(--tk-space-4);
  min-inline-size: 0;
}

.poi-review-fields { margin: 0; }
.poi-review-previous { margin: 0; color: var(--tk-muted); }
.poi-review-fields dt { font-weight: 600; }
.poi-review-fields dd { margin: var(--tk-space-1) 0 0; overflow-wrap: anywhere; }
.poi-review-description { white-space: pre-wrap; }

.poi-review-photos {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 7rem), 1fr));
  gap: var(--tk-space-2);
}
.poi-review-photos :deep(.tk-ui-button) { display: block; min-block-size: 0; block-size: auto; overflow: hidden; padding: 0; }
.poi-review-photos :deep(.tk-ui-button-content) { display: block; }
.poi-review-photos img { display: block; inline-size: 100%; aspect-ratio: 1; object-fit: cover; }

.poi-review-actions { display: flex; flex-wrap: wrap; gap: var(--tk-space-2); }
.poi-review-corrections { display: grid; gap: var(--tk-space-2); }
.poi-review-corrections p { margin: 0; }
</style>
