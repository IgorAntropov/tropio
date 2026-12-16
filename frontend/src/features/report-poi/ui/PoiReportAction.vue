<script setup lang="ts">
import {
  browserSession,
  isResourceId,
  readFailureStatus,
} from '@fsd/shared/api';
import type { Poi } from '@fsd/shared/api/editor';
import { workspaceConfirmedKey } from '@fsd/shared/session';
import {
  UiButton,
  UiDialog,
  UiSelect,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';
import {
  filePoiReport,
  reportReasonOptions,
  reportTargetOptions,
  validateReportDetails,
} from '../model/report';
import type {
  CreatePoiReport,
  FilingReason,
} from '../model/report';

const props = defineProps<{
  poi: Poi;
  refreshContext: (signal: AbortSignal) => Promise<boolean>;
}>();
const emit = defineEmits<{ duplicate: []; dismissed: [] }>();
const route = useRoute();
const authenticated = useState<boolean | null>(workspaceConfirmedKey, () => null);
const open = ref(false);
const fixedPhoto = ref<string>();
const trigger = useTemplateRef<InstanceType<typeof UiButton>>('trigger');
const selectedReason = ref<readonly string[]>([]);
const selectedTarget = ref<readonly string[]>([]);
const details = ref('');
const detailsTouched = ref(false);
const reasonTouched = ref(false);
const targetTouched = ref(false);
const receiptPath = ref<string>();
const issue = ref('');
const needsRefresh = ref(false);
const reviewedRevision = ref(false);
const signedOut = ref(false);
const sending = ref(false);
const refreshing = ref(false);
let request: AbortController | undefined;
let command: { body: string; key: string } | undefined;
let openDuplicate = false;
let restored = false;
let previousFocus: HTMLElement | null = null;

const reason = computed(() => selectedReason.value[0] as FilingReason | undefined);
const reasons = computed(() => reportReasonOptions(Boolean(fixedPhoto.value)));
const targets = computed(() => reportTargetOptions(reason.value, props.poi.media, fixedPhoto.value));
const target = computed(() => targets.value.length === 1
  ? targets.value[0]
  : targets.value.find(option => option.value === selectedTarget.value[0]));
const detailsRequired = computed(() => reason.value === 'closed_or_missing' || reason.value === 'other');
const detailsError = computed(() => validateReportDetails(details.value, detailsRequired.value));
const missingPhoto = computed(() => Boolean(fixedPhoto.value && !props.poi.media.some(photo => photo.media_id === fixedPhoto.value)));
const selectedPhoto = computed(() => fixedPhoto.value
  ?? (target.value?.target.kind === 'photo' ? target.value.target.media_id : undefined));
const photoIndex = computed(() => props.poi.media.findIndex(photo => photo.media_id === selectedPhoto.value));
const currentPhoto = computed(() => props.poi.media[photoIndex.value]);
const reviewedSubject = computed(() => {
  const kind = target.value?.target.kind;
  if (kind === 'description' || kind === 'place') {
    return props.poi.description || 'У места нет описания.';
  }
  if (kind === 'position') {
    return `${props.poi.position.lat.toFixed(5)}, ${props.poi.position.lon.toFixed(5)}`;
  }
  return '';
});
const blocked = computed(() => sending.value || refreshing.value);
const canSubmit = computed(() => props.poi.report_revision_id && target.value && !detailsError.value && !needsRefresh.value && !blocked.value);
const login = computed(() => ({
  path: '/login',
  query: { returnTo: `/pois/${props.poi.poi_id}#${fixedPhoto.value ? 'report-photo-' + fixedPhoto.value : 'report-place'}` },
}));

watch(selectedReason, () => {
  selectedTarget.value = [];
  targetTouched.value = false;
  detailsTouched.value = false;
});

function markTouched(event: FocusEvent, field: 'reason' | 'target') {
  const { currentTarget, relatedTarget } = event;
  if (currentTarget instanceof HTMLElement && !(relatedTarget instanceof Node && currentTarget.contains(relatedTarget))) {
    if (field === 'reason') {
      reasonTouched.value = true;
    }
    else {
      targetTouched.value = true;
    }
  }
}

function show(photo?: string, opener: HTMLElement | null = null) {
  fixedPhoto.value = photo;
  previousFocus = opener;
  open.value = true;
}

onMounted(() => {
  watch(authenticated, (active) => {
    if (!active || restored || String(route.params.poiId).toLowerCase() !== props.poi.poi_id) {
      return;
    }
    const requestedPhoto = route.hash.startsWith('#report-photo-') ? route.hash.slice('#report-photo-'.length) : undefined;
    if (route.hash === '#report-place' || isResourceId(requestedPhoto)) {
      restored = true;
      show(requestedPhoto);
    }
  }, { immediate: true });

  watch(() => browserSession?.profile.value?.id, (id, before) => {
    if (before && id !== before) {
      request?.abort();
      if (!id && sending.value) {
        signedOut.value = true;
        sending.value = false;
      }
      else {
        open.value = false;
      }
    }
  });
});

onBeforeUnmount(() => request?.abort());

function closed() {
  request?.abort();
  selectedReason.value = [];
  selectedTarget.value = [];
  details.value = '';
  detailsTouched.value = false;
  reasonTouched.value = false;
  targetTouched.value = false;
  fixedPhoto.value = undefined;
  receiptPath.value = undefined;
  issue.value = '';
  needsRefresh.value = false;
  reviewedRevision.value = false;
  signedOut.value = false;
  command = undefined;
  const opener = previousFocus ?? trigger.value?.$el as HTMLElement | undefined;
  opener?.focus({ preventScroll: true });
  previousFocus = null;
  if (openDuplicate) {
    openDuplicate = false;
    emit('duplicate');
  }
  else {
    emit('dismissed');
  }
}

async function refresh(signal: AbortSignal) {
  refreshing.value = true;
  try {
    const fresh = await props.refreshContext(signal);
    if (!signal.aborted) {
      needsRefresh.value = !fresh;
      reviewedRevision.value = fresh;
      issue.value = fresh
        ? 'Карточка изменилась. Проверь актуальные сведения и отправь жалобу ещё раз.'
        : 'Не удалось перечитать карточку. Повтори попытку.';
    }
  }
  finally {
    refreshing.value = false;
  }
}

async function retryRefresh() {
  const operation = new AbortController();
  request = operation;
  await refresh(operation.signal);
}

async function submit() {
  const reportRevision = props.poi.report_revision_id;
  if (!authenticated.value || !reason.value || blocked.value) {
    return;
  }
  if (reason.value === 'duplicate') {
    openDuplicate = true;
    open.value = false;
    return;
  }
  if (!canSubmit.value || !reportRevision || !target.value) {
    return;
  }
  const normalized = details.value.trim();
  const input = {
    report_revision_id: reportRevision,
    reason: reason.value,
    target: target.value.target,
    ...(normalized ? { details: normalized } : {}),
  } as CreatePoiReport;
  const body = JSON.stringify(input);
  if (!command || command.body !== body) {
    command = { body, key: crypto.randomUUID() };
  }
  const operation = new AbortController();
  request = operation;
  const { signal } = operation;
  sending.value = true;
  issue.value = '';
  reviewedRevision.value = false;
  try {
    const receipt = await filePoiReport(props.poi.poi_id, input, command.key, signal);
    const path = `/poi-reports/${receipt.report_id}`;
    if (!signal.aborted && isResourceId(receipt.report_id) && receipt.status_href === path) {
      receiptPath.value = path;
    }
    else if (!signal.aborted) {
      issue.value = 'Не удалось получить ссылку на статус. Повтори попытку.';
    }
  }
  catch (error) {
    if (signal.aborted) {
      return;
    }
    const status = readFailureStatus(error);
    if (status === 401) {
      signedOut.value = true;
    }
    else if (status === 409 || status === 404) {
      command = undefined;
      needsRefresh.value = true;
      await refresh(signal);
    }
    else if (status === 429) {
      issue.value = 'Слишком много попыток. Попробуй позже.';
    }
    else {
      issue.value = status === 400 ? 'Проверь причину, предмет жалобы и пояснение.' : 'Не удалось отправить жалобу. Повтори попытку.';
    }
  }
  finally {
    sending.value = false;
  }
}

defineExpose({ show });
</script>

<template>
  <UiButton
    v-if="poi.report_revision_id && authenticated !== null"
    ref="trigger"
    variant="ghost"
    @click="show(undefined, $event.currentTarget as HTMLElement)"
  >Пожаловаться</UiButton>
  <UiDialog
    v-model="open"
    class="poi-filing-dialog"
    :persistent="blocked"
    :subtitle="poi.name"
    :title="fixedPhoto ? 'Жалоба на фото' : 'Жалоба на место'"
    @closed="closed"
  >
    <div v-if="receiptPath" class="poi-filing-state" role="status">
      <UiStatus tone="success">Жалоба отправлена</UiStatus>
      <p>Сохрани ссылку, чтобы вернуться к статусу жалобы.</p>
      <NuxtLink class="tk-text-link" :prefetch="false" :to="receiptPath">Посмотреть статус</NuxtLink>
    </div>
    <div v-else-if="!authenticated || signedOut" class="poi-filing-state">
      <p>Чтобы отправить жалобу, войди в аккаунт.</p>
      <NuxtLink class="tk-text-link" :prefetch="false" :to="login">Войти</NuxtLink>
    </div>
    <div v-else-if="missingPhoto" class="poi-filing-state" role="status">
      <p>Это фото больше недоступно.</p>
      <UiButton variant="secondary" @click="open = false">К карточке места</UiButton>
    </div>
    <form v-else class="poi-filing-form" @submit.prevent="submit">
      <div class="poi-filing-fields">
        <p v-if="fixedPhoto && currentPhoto" class="poi-filing-photo">
          <img alt="" :src="currentPhoto.href">
          <span>Фото {{ photoIndex + 1 }}</span>
        </p>
        <UiSelect
          v-model="selectedReason"
          :disabled="blocked"
          :error="reasonTouched && !reason ? 'Выбери причину' : undefined"
          label="Причина *"
          :options="reasons"
          placeholder="Выбери причину"
          @focusout="markTouched($event, 'reason')"
        />
        <template v-if="reason && reason !== 'duplicate'">
          <UiSelect
            v-if="targets.length > 1"
            v-model="selectedTarget"
            :disabled="blocked"
            :error="targetTouched && !target ? 'Укажи, что проверить' : undefined"
            label="Что проверить *"
            :options="targets"
            placeholder="Выбери, что проверить"
            @focusout="markTouched($event, 'target')"
          />
          <p v-if="!fixedPhoto && currentPhoto" class="poi-filing-photo">
            <img alt="" :src="currentPhoto.href">
            <span>Фото {{ photoIndex + 1 }}</span>
          </p>
          <UiTextField
            v-model="details"
            :disabled="blocked"
            :error="detailsTouched ? detailsError : undefined"
            :hint="!detailsRequired ? 'Необязательно' : undefined"
            label="Пояснение"
            :required="detailsRequired"
            :rows="3"
            @blur="detailsTouched = true"
          />
        </template>
        <p v-if="refreshing" role="status">Обновляем карточку…</p>
        <template v-else-if="issue">
          <p class="tk-field-error" role="alert">{{ issue }}</p>
          <p v-if="reviewedRevision && reviewedSubject" class="poi-filing-review">{{ reviewedSubject }}</p>
          <UiButton v-if="needsRefresh" variant="ghost" @click="retryRefresh">Перечитать карточку</UiButton>
        </template>
      </div>
      <div class="poi-filing-actions">
        <UiButton :disabled="blocked" variant="secondary" @click="open = false">Отмена</UiButton>
        <UiButton
          :disabled="reason !== 'duplicate' && !canSubmit"
          :loading="blocked"
          type="submit"
          variant="primary"
        >{{ reason === 'duplicate' ? 'Выбрать второе место' : 'Отправить жалобу' }}</UiButton>
      </div>
    </form>
  </UiDialog>
</template>

<style scoped>
.poi-filing-dialog {
  block-size: min(32rem, var(--tk-dialog-max-height));
}
.poi-filing-dialog :deep(.tk-dialog-inner) {
  block-size: 100%;
  box-sizing: border-box;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr);
  min-block-size: 0;
}
.poi-filing-dialog :deep(.tk-dialog-header) { overflow-wrap: anywhere; }
.poi-filing-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr) auto;
  gap: var(--tk-space-4);
  min-block-size: 0;
}
.poi-filing-fields,
.poi-filing-state {
  display: grid;
  align-content: start;
  gap: var(--tk-space-4);
  min-block-size: 0;
  overflow: auto;
  padding: var(--tk-space-2) 2px 2px;
  margin: 0 -2px;
}
.poi-filing-state { justify-items: start; }
.poi-filing-fields p,
.poi-filing-state p { margin: 0; }
.poi-filing-review { overflow-wrap: anywhere; white-space: pre-wrap; }
.poi-filing-photo {
  display: flex;
  align-items: center;
  gap: var(--tk-space-2);
}
.poi-filing-photo img {
  inline-size: 3.5rem;
  aspect-ratio: 1;
  object-fit: cover;
  border-radius: var(--tk-radius);
}
.poi-filing-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--tk-space-2);
}
@media (max-width: 639px) {
  .poi-filing-dialog { block-size: 100dvh; }
}
</style>
