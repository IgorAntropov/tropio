<script setup lang="ts">
import {
  browserSession,
  IdentityResponseError,
} from '@fsd/shared/api';
import type {
  AdminFeedCommentReportDecisionInput,
  AdminModerationReportDetail,
  AdminModerationReportSummary,
} from '@fsd/shared/api/moderation';
import {
  entryModerationApi,
  moderationApi,
  poiModerationApi,
  reviewModerationApi,
} from '@fsd/shared/api/moderation';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiButton,
  UiDialog,
  UiImage,
  UiScrollArea,
  UiSkeleton,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';

const open = defineModel<boolean>({ required: true });
const props = defineProps<{ report: AdminModerationReportSummary }>();
const emit = defineEmits<{ closed: []; decided: [report: AdminModerationReportDetail]; accessLost: [] }>();
const { t, locale } = useI18n();
const isEntry = computed(() => 'entry_state' in props.report);
const isReview = computed(() => 'review_state' in props.report);
const isPoi = computed(() => 'entry_kind' in props.report && props.report.entry_kind === 'poi');
const isReply = computed(() => 'review_state' in props.report && Boolean(props.report.reply_id));
const reviewSubject = computed(() => isReply.value ? 'reply' : 'review');
const api = computed(() => isReview.value
  ? reviewModerationApi
  : isEntry.value ? entryModerationApi : isPoi.value ? poiModerationApi : moderationApi);
const detailTitle = computed(() => t(isReview.value
  ? `admin.moderation.${reviewSubject.value}DetailTitle`
  : isEntry.value ? 'admin.moderation.entryDetailTitle' : isPoi.value ? 'admin.moderation.poiDetailTitle' : 'admin.moderation.detailTitle'));
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }));
const date = computed(() => dateFormat.value.format(new Date(props.report.reported_at)));
const detail = shallowRef<AdminModerationReportDetail>();
const entryDetail = computed(() => detail.value && 'entry_state' in detail.value ? detail.value : undefined);
const commentDetail = computed(() => detail.value && 'comment_state' in detail.value ? detail.value : undefined);
const reviewDetail = computed(() => detail.value && 'review_state' in detail.value ? detail.value : undefined);
const state = computed(() => {
  const report = detail.value ?? props.report;
  if ('review_state' in report) {
    return report.review_state;
  }
  return 'entry_state' in report ? report.entry_state : report.comment_state;
});
const unavailable = computed(() => state.value === 'unavailable' || state.value === 'hidden');
const reviewCurrentNote = computed(() => t(state.value === 'hidden'
  ? `admin.moderation.${reviewSubject.value}HiddenNote`
  : reviewDetail.value?.trip_title ? 'admin.moderation.reviewUnavailableNote' : 'admin.moderation.tripUnavailableNote'));
const pending = ref(true);
const failed = ref(false);
const saving = ref(false);
const touched = ref(false);
const action = ref<AdminFeedCommentReportDecisionInput['action']>();
const basis = ref('');
const serverNotice = ref('');
const decisionError = computed(() => touched.value && !basis.value.trim() ? t('admin.moderation.basisRequired') : undefined);
const decisionForm = useTemplateRef<HTMLFormElement>('decisionForm');
const dialogActions = useTemplateRef<HTMLElement>('dialogActions');
let read: AbortController | undefined;
let write: AbortController | undefined;

const actionOptions = computed<AdminFeedCommentReportDecisionInput['action'][]>(() => unavailable.value ? ['close'] : ['reject', 'hide']);
const stateTone = {
  visible: 'success',
  edited: 'warning',
  unavailable: 'danger',
  hidden: 'muted',
} as const;

function actionText(action: AdminFeedCommentReportDecisionInput['action'], field: 'label' | 'hint' | 'result' | 'confirm') {
  const contextual = field === 'hint' || (action === 'hide' && field !== 'confirm');
  const reviewGroup = `${reviewSubject.value}Actions`;
  const group = contextual && isReview.value ? reviewGroup : contextual && isEntry.value ? 'entryActions' : 'actions';
  return t(`admin.moderation.${group}.${action}.${field}`);
}

async function load() {
  read?.abort();
  const request = new AbortController();
  const revision = browserSession?.revision();
  read = request;
  detail.value = undefined;
  pending.value = true;
  failed.value = false;
  try {
    const response = await api.value.detail(props.report.id, request.signal);
    if (!request.signal.aborted && browserSession?.revision() === revision) {
      detail.value = response;
    }
  }
  catch (error) {
    if (request.signal.aborted) {
      return;
    }
    if (error instanceof IdentityResponseError && error.status === 401) {
      emit('accessLost');
    }
    else if (browserSession?.revision() === revision) {
      failed.value = true;
    }
  }
  finally {
    if (read === request) {
      read = undefined;
      pending.value = false;
    }
  }
}

async function choose(next: AdminFeedCommentReportDecisionInput['action']) {
  action.value = next;
  basis.value = '';
  touched.value = false;
  serverNotice.value = '';
  await nextTick();
  decisionForm.value?.querySelector('textarea')?.focus();
}

async function back() {
  const previous = action.value;
  action.value = undefined;
  serverNotice.value = '';
  await nextTick();
  dialogActions.value?.querySelector<HTMLElement>(`[data-decision-option="${previous}"]`)?.focus();
}

async function submit() {
  const next = action.value;
  const reason = basis.value.trim();
  const report = detail.value;
  if (!next || !reason || saving.value || !report || report.decision) {
    return;
  }
  const version = next === 'hide' ? reviewDetail.value?.review_version : undefined;
  if (isReview.value && next === 'hide' && !version) {
    serverNotice.value = t('admin.moderation.reviewChanged');
    return;
  }
  const request = new AbortController();
  const revision = browserSession?.revision();
  write = request;
  saving.value = true;
  serverNotice.value = '';
  try {
    const body = { action: next, basis: reason, ...(version ? { review_version: version } : {}) };
    const saved = await api.value.decide(report.id, body, request.signal);
    if (request.signal.aborted || browserSession?.revision() !== revision) {
      return;
    }
    detail.value = saved;
    action.value = undefined;
    emit('decided', saved);
    if (saved.decision?.action === next && saved.decision.basis === reason) {
      open.value = false;
    }
    else {
      await nextTick();
      dialogActions.value?.querySelector('button')?.focus();
    }
  }
  catch (error) {
    if (request.signal.aborted) {
      return;
    }
    if (error instanceof IdentityResponseError && error.status === 401) {
      emit('accessLost');
      return;
    }
    if (browserSession?.revision() !== revision) {
      return;
    }
    if (error instanceof IdentityResponseError && (error.status === 409 || error.status === 404)) {
      action.value = undefined;
      serverNotice.value = t(isReview.value
        ? `admin.moderation.${reviewSubject.value}Changed`
        : isEntry.value ? 'admin.moderation.entryChanged' : 'admin.moderation.changed');
      await load();
      if (isReview.value && detail.value?.decision) {
        emit('decided', detail.value);
      }
      await nextTick();
      dialogActions.value?.querySelector('button')?.focus();
    }
    else {
      serverNotice.value = t('admin.moderation.decisionError');
    }
  }
  finally {
    saving.value = false;
    write = undefined;
  }
}

onMounted(load);
onBeforeUnmount(() => {
  read?.abort();
  write?.abort();
});
</script>

<template>
  <Teleport to="body">
    <UiDialog
      v-model="open"
      class="moderation-report-dialog"
      :class="isReview ? 'review-report-dialog' : isEntry ? 'entry-report-dialog' : 'comment-report-dialog'"
      :persistent="saving"
      size="medium"
      :subtitle="t('admin.moderation.detailDate', { date })"
      :title="detailTitle"
      @closed="emit('closed')"
    >
      <UiScrollArea
        :aria-busy="pending || undefined"
        :aria-label="t('admin.moderation.detailContent')"
        class="report-body"
        tabindex="0"
      >
        <p v-if="serverNotice && !action" class="tk-muted report-notice" role="status">{{ serverNotice }}</p>
        <div v-if="pending" class="report-loading" role="status">
          <span class="tk-sr-only">{{ t('admin.moderation.detailLoading') }}</span>
          <section v-for="section in 3" :key="section" class="report-detail report-detail-skeleton">
            <UiSkeleton /><UiSkeleton />
          </section>
        </div>
        <UiEmptyState
          v-else-if="failed"
          heading="h3"
          illustration="records"
          size="compact"
          :title="t('admin.moderation.detailError')"
        >
          <UiButton @click="load">{{ t('admin.moderation.retry') }}</UiButton>
        </UiEmptyState>
        <template v-else-if="detail">
          <section aria-labelledby="report-reason-title" class="report-detail">
            <h3 id="report-reason-title">{{ t('admin.moderation.reason') }}</h3>
            <p :class="{ 'tk-muted': !detail.reason }">{{ detail.reason || t('admin.moderation.noReason') }}</p>
          </section>
          <template v-if="entryDetail">
            <section aria-labelledby="report-context-title" class="report-detail">
              <div class="report-detail-heading">
                <h3 id="report-context-title">{{ entryDetail.entry_title ?? t('admin.moderation.entryUnavailable') }}</h3>
                <UiStatus :tone="state === 'hidden' ? 'success' : stateTone[state]">{{ t(`admin.moderation.entryState.${state}`) }}</UiStatus>
              </div>
              <p class="tk-muted">{{ t('admin.moderation.entryAuthor', { kind: t(`admin.moderation.entryKind.${entryDetail.entry_kind}`), name: entryDetail.author_name ?? t('admin.moderation.authorUnavailable') }) }}</p>
            </section>
            <section aria-labelledby="report-evidence-title" class="report-detail">
              <template v-if="entryDetail.snapshot">
                <h3 id="report-evidence-title">{{ t('admin.moderation.entrySnapshot') }}</h3>
                <blockquote v-if="entryDetail.snapshot.text"><p>{{ entryDetail.snapshot.text }}</p></blockquote>
                <p v-else class="tk-muted">{{ t('admin.moderation.noSnapshotText') }}</p>
                <div v-if="entryDetail.snapshot.caption" class="report-caption">
                  <h4>{{ t('admin.moderation.captionSnapshot') }}</h4>
                  <blockquote><p>{{ entryDetail.snapshot.caption }}</p></blockquote>
                </div>
              </template>
              <template v-else>
                <h3 id="report-evidence-title">{{ t('admin.moderation.currentEntry') }}</h3>
                <p class="tk-muted">{{ t('admin.moderation.noSnapshot') }}</p>
                <blockquote v-if="entryDetail.current_text && !unavailable"><p>{{ entryDetail.current_text }}</p></blockquote>
                <p v-else class="tk-muted">{{ t('admin.moderation.currentEntryUnavailable') }}</p>
              </template>
            </section>
            <section v-if="unavailable || entryDetail.photos.length" aria-labelledby="report-photos-title" class="report-detail">
              <h3 id="report-photos-title">{{ t('admin.moderation.currentPhotos') }}</h3>
              <p v-if="unavailable" class="tk-muted">{{ t('admin.moderation.photosUnavailable') }}</p>
              <div v-else class="report-photos">
                <UiImage
                  v-for="(photo, index) in entryDetail.photos"
                  :key="photo.id"
                  :alt="t('admin.moderation.photoAlt', { number: index + 1 })"
                  class="report-photo"
                  fit="contain"
                  loading="lazy"
                  :src="photo.url"
                >
                  <template #error><span class="report-photo-error tk-muted">{{ t('admin.moderation.photoUnavailable') }}</span></template>
                </UiImage>
              </div>
            </section>
          </template>
          <template v-else-if="reviewDetail">
            <section aria-labelledby="report-context-title" class="report-detail">
              <div class="report-detail-heading">
                <h3 id="report-context-title">{{ reviewDetail.trip_title ?? t('admin.moderation.tripUnavailable') }}</h3>
                <UiStatus :tone="stateTone[state]">{{ t(`admin.moderation.reviewState.${state}`) }}</UiStatus>
              </div>
              <p class="tk-muted">{{ t(`admin.moderation.${reviewSubject}Author`, { name: reviewDetail.author_name ?? t('admin.moderation.authorUnavailable') }) }}</p>
            </section>
            <section aria-labelledby="report-evidence-title" class="report-detail">
              <h3 id="report-evidence-title">{{ t(isReply ? 'admin.moderation.replySnapshot' : 'admin.moderation.entrySnapshot') }}</h3>
              <blockquote><p>{{ reviewDetail.snapshot_text }}</p></blockquote>
            </section>
            <section v-if="state !== 'visible'" aria-labelledby="report-current-title" class="report-detail">
              <h3 id="report-current-title">{{ t(isReply ? 'admin.moderation.currentReply' : 'admin.moderation.currentReview') }}</h3>
              <blockquote v-if="reviewDetail.current_text && !unavailable"><p>{{ reviewDetail.current_text }}</p></blockquote>
              <p v-else class="tk-muted">{{ reviewCurrentNote }}</p>
            </section>
          </template>
          <template v-else-if="commentDetail">
            <section aria-labelledby="report-evidence-title" class="report-detail">
              <div class="report-detail-heading">
                <h3 id="report-evidence-title">{{ t('admin.moderation.snapshot') }}</h3>
                <UiStatus :tone="stateTone[state]">{{ t(`admin.moderation.commentState.${state}`) }}</UiStatus>
              </div>
              <p v-if="state === 'edited'" class="tk-muted">{{ t('admin.moderation.editedNote') }}</p>
              <p v-else-if="state === 'unavailable'" class="tk-muted">{{ t('admin.moderation.unavailableNote') }}</p>
              <blockquote>
                <p>{{ commentDetail.comment_text }}</p>
                <footer class="tk-muted">{{ commentDetail.author_name ?? t('admin.moderation.authorUnavailable') }}</footer>
              </blockquote>
            </section>
            <section aria-labelledby="report-context-title" class="report-detail">
              <h3 id="report-context-title">{{ t(isPoi ? 'admin.moderation.poiContext' : 'admin.moderation.context') }}</h3>
              <strong>{{ commentDetail.entry_title ?? t(isPoi ? 'admin.moderation.poiUnavailable' : 'admin.moderation.entryUnavailable') }}</strong>
              <p v-if="commentDetail.entry_context && commentDetail.entry_context !== commentDetail.entry_title" class="tk-muted">{{ commentDetail.entry_context }}</p>
            </section>
          </template>
          <section v-if="detail.decision" aria-labelledby="report-outcome-title" class="report-detail">
            <h3 id="report-outcome-title">{{ t('admin.moderation.decision') }}</h3>
            <strong>{{ actionText(detail.decision.action, 'result') }}</strong>
            <p>{{ detail.decision.basis }}</p>
            <p class="tk-muted">{{ t('admin.moderation.byOwner', { date: dateFormat.format(new Date(detail.decision.decided_at)) }) }}</p>
          </section>
          <form
            v-if="action"
            id="report-decision"
            ref="decisionForm"
            class="report-detail decision-form"
            @submit.prevent="submit"
          >
            <h3>{{ actionText(action, 'label') }}</h3>
            <p class="tk-muted">{{ actionText(action, 'hint') }}</p>
            <UiTextField
              v-model="basis"
              :disabled="saving"
              :error="decisionError"
              :label="t('admin.moderation.basis')"
              :maxlength="500"
              required
              :rows="3"
              @blur="touched = true"
            />
            <p v-if="serverNotice" class="tk-field-error" role="alert">{{ serverNotice }}</p>
          </form>
        </template>
      </UiScrollArea>
      <div ref="dialogActions" class="report-actions">
        <template v-if="!detail && pending">
          <UiSkeleton v-for="option in report.decision ? 1 : actionOptions.length" :key="option" class="report-action-skeleton" />
        </template>
        <UiButton v-else-if="!detail || detail.decision" variant="primary" @click="open = false">{{ t('admin.moderation.toList') }}</UiButton>
        <template v-else-if="action">
          <UiButton :disabled="saving" @click="back">{{ t('admin.moderation.back') }}</UiButton>
          <UiButton
            :disabled="!basis.trim()"
            form="report-decision"
            :loading="saving"
            type="submit"
            :variant="action === 'hide' ? 'danger' : 'primary'"
          >{{ actionText(action, 'confirm') }}</UiButton>
        </template>
        <template v-else>
          <UiButton
            v-for="option in actionOptions"
            :key="option"
            :data-decision-option="option"
            :variant="option === 'hide' ? 'danger' : option === 'close' ? 'primary' : 'secondary'"
            @click="choose(option)"
          >{{ actionText(option, 'label') }}</UiButton>
        </template>
      </div>
    </UiDialog>
  </Teleport>
</template>

<style scoped>
.moderation-report-dialog :deep(.tk-dialog-inner) { box-sizing: border-box; grid-template-rows: auto minmax(0, 1fr) auto; block-size: min(33rem, var(--tk-dialog-max-height)); }
.review-report-dialog :deep(.tk-dialog-inner) { block-size: min(38rem, var(--tk-dialog-max-height)); }
.report-body, .report-loading { display: grid; align-content: start; gap: var(--tk-space-4); }
.report-detail { min-inline-size: 0; }
.report-detail + .report-detail { padding-block-start: var(--tk-space-4); border-block-start: 1px solid var(--tk-line); }
.report-detail h3 { margin: 0 0 var(--tk-space-1); font-size: var(--tk-text-md); overflow-wrap: anywhere; }
.report-detail p, .report-notice { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.report-detail-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--tk-space-1) var(--tk-space-2); }
.report-body blockquote { margin: var(--tk-space-2) 0 0; padding: var(--tk-space-3) var(--tk-space-4); border-radius: var(--tk-radius); background: var(--tk-raised); }
.report-body blockquote footer { margin-block-start: var(--tk-space-2); overflow-wrap: anywhere; }
.report-caption { margin-block-start: var(--tk-space-3); }
.report-caption h4 { margin: 0; font-size: var(--tk-text-sm); }
.report-photos { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 8rem), 1fr)); gap: var(--tk-space-2); }
.report-photo { overflow: hidden; aspect-ratio: 3 / 2; border-radius: var(--tk-radius); background: var(--tk-raised); }
.report-photo-error { display: grid; block-size: 100%; padding: var(--tk-space-2); place-content: center; text-align: center; }
.decision-form > .tk-field, .decision-form > .tk-field-error { margin-block-start: var(--tk-space-3); }
.report-actions { display: flex; justify-content: flex-end; gap: var(--tk-space-2); }
.report-actions > .tk-ui-button { inline-size: auto; }
.report-action-skeleton { inline-size: 10rem; block-size: var(--tk-target); }
.report-detail-skeleton { display: grid; gap: var(--tk-space-2); }
.report-detail-skeleton > :first-child { inline-size: 40%; }
.report-detail-skeleton:nth-of-type(2) > :last-child { block-size: 5rem; }
@media (max-width: 639px) {
  .moderation-report-dialog :deep(.tk-dialog-inner) { block-size: 100%; gap: var(--tk-space-3); }
  .report-actions { display: grid; grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr)); }
  .report-actions > .tk-ui-button, .report-action-skeleton { inline-size: 100%; }
}
</style>
