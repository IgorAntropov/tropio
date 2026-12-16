<script setup lang="ts">
import {
  UiButton,
  UiTextField,
} from '@fsd/shared/ui/kit';
import {
  caseApi,
  statusOf,
} from '../model/poi-report-case-api';
import {
  type CaseDetail,
  type Evidence,
  validBasis,
} from '../model/poi-report-moderation';

type Photo = NonNullable<CaseDetail['materials']>['photos'][number];
const props = defineProps<{ caseId: string; revision: string; photo: Photo; disabled: boolean }>();
const emit = defineEmits<{ accessDenied: []; stale: [] }>();
const basis = ref('');
const touched = ref(false);
const basisError = computed(() => touched.value && !validBasis(basis.value) ? 'Укажи основание просмотра.' : undefined);
const pending = ref(false);
const error = ref('');
const preview = ref('');
const previewTitle = ref('');
const previewPanel = useTemplateRef<HTMLElement>('previewPanel');
const previewImage = useTemplateRef<HTMLImageElement>('previewImage');
const viewControls = useTemplateRef<HTMLElement>('viewControls');
let opener: HTMLElement | null = null;
let photoRequest: AbortController | undefined;

function releasePreview() {
  photoRequest?.abort();
  previewImage.value?.removeAttribute('src');
  if (preview.value) {
    URL.revokeObjectURL(preview.value);
    preview.value = '';
  }
}

async function closePreview() {
  releasePreview();
  await nextTick();
  if (opener?.matches(':enabled')) {
    opener.focus();
  }
  else {
    viewControls.value?.querySelector('textarea')?.focus();
  }
}

async function view(variant: Evidence['variant'], event: Event) {
  const needsBasis = variant === 'original' && props.photo.original_requires_basis;
  if (pending.value || props.disabled || !props.photo.variants.includes(variant) || (needsBasis && !validBasis(basis.value))) {
    return;
  }
  releasePreview();
  opener = event.currentTarget as HTMLElement;
  const request = new AbortController();
  photoRequest = request;
  error.value = '';
  pending.value = true;
  try {
    const bytes = await caseApi.view(props.caseId, props.photo.media_id, {
      case_revision_id: props.revision,
      variant,
      ...(needsBasis ? { basis: basis.value.trim() } : {}),
    }, request.signal);
    request.signal.throwIfAborted();
    preview.value = URL.createObjectURL(bytes);
    previewTitle.value = variant === 'original' ? 'Оригинал фото по жалобе' : 'Фото с закрытыми деталями';
    basis.value = '';
    touched.value = false;
    await nextTick();
    previewPanel.value?.focus();
  }
  catch (failure) {
    if (!request.signal.aborted) {
      const status = statusOf(failure);
      if (status === 401 || status === 403) {
        emit('accessDenied');
      }
      else if (status === 404 || status === 409) {
        emit('stale');
      }
      else {
        error.value = 'Не удалось открыть фото. Попробуй ещё раз.';
      }
    }
  }
  finally {
    if (!request.signal.aborted) {
      pending.value = false;
    }
  }
}

watch(() => props.disabled, (disabled) => {
  if (disabled) {
    releasePreview();
    pending.value = false;
  }
});
onMounted(() => window.addEventListener('pagehide', releasePreview));
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', releasePreview);
  releasePreview();
});
</script>

<template>
  <div class="poi-report-evidence">
    <div
      v-if="preview"
      ref="previewPanel"
      class="poi-report-evidence"
      tabindex="-1"
      @keydown.esc.stop="closePreview"
    >
      <img
        ref="previewImage"
        :alt="previewTitle"
        class="poi-report-evidence__image"
        :src="preview"
      >
      <UiButton @click="closePreview">Закрыть фото</UiButton>
    </div>
    <div v-show="!preview" ref="viewControls" class="poi-report-evidence">
      <UiButton
        v-if="photo.variants.includes('redacted')"
        :disabled="disabled || pending"
        :loading="pending"
        @click="view('redacted', $event)"
      >Посмотреть фото с закрытыми деталями</UiButton>
      <UiTextField
        v-if="photo.variants.includes('original') && photo.original_requires_basis"
        v-model="basis"
        :disabled="disabled || pending"
        :error="basisError"
        label="Обоснование просмотра"
        :max-rows="5"
        :maxlength="1000"
        name="evidence-basis"
        required
        :rows="2"
        @blur="touched = true"
      />
      <UiButton
        v-if="photo.variants.includes('original')"
        :disabled="disabled || pending || (photo.original_requires_basis && !validBasis(basis))"
        :loading="pending"
        @click="view('original', $event)"
      >{{ photo.original_requires_basis ? 'Посмотреть оригинал' : 'Посмотреть фото' }}</UiButton>
    </div>
    <p v-if="error" class="poi-report-evidence__error" role="status">{{ error }}</p>
  </div>
</template>

<style scoped>
.poi-report-evidence {
  display: grid;
  inline-size: 100%;
  min-inline-size: 0;
  justify-items: start;
  gap: var(--tk-space-2);
}

.poi-report-evidence > .tk-field {
  inline-size: 100%;
}

.poi-report-evidence__image {
  max-inline-size: 100%;
  max-block-size: min(60dvh, 32rem);
  object-fit: contain;
  border-radius: var(--tk-radius);
}

.poi-report-evidence__error {
  margin: 0;
  color: var(--tk-danger);
}
</style>
