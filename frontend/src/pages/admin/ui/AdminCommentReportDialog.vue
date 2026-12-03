<script setup lang="ts">
import {
  browserSession,
  IdentityResponseError,
} from '@fsd/shared/api';
import type {
  AdminFeedCommentReportDecisionInput,
  AdminFeedCommentReportDetail,
  AdminFeedCommentReportSummary,
} from '@fsd/shared/api/moderation';
import { moderationApi } from '@fsd/shared/api/moderation';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiButton,
  UiDialog,
  UiScrollArea,
  UiSkeleton,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';

const open = defineModel<boolean>({ required: true });
const props = defineProps<{ report: AdminFeedCommentReportSummary }>();
const emit = defineEmits<{ closed: []; decided: [report: AdminFeedCommentReportDetail]; accessLost: [] }>();
const { t, locale } = useI18n();
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }));
const date = computed(() => dateFormat.value.format(new Date(props.report.reported_at)));
const detail = shallowRef<AdminFeedCommentReportDetail>();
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

const actionOptions = computed<AdminFeedCommentReportDecisionInput['action'][]>(() => {
  const state = (detail.value ?? props.report).comment_state;
  return state === 'unavailable' || state === 'hidden' ? ['close'] : ['reject', 'hide'];
});
const stateTone = {
  visible: 'success',
  edited: 'warning',
  unavailable: 'danger',
  hidden: 'muted',
} as const;

async function load() {
  read?.abort();
  const request = new AbortController();
  const revision = browserSession?.revision();
  read = request;
  detail.value = undefined;
  pending.value = true;
  failed.value = false;
  try {
    const response = await moderationApi.detail(props.report.id, request.signal);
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
  if (!next || !reason || saving.value || !detail.value || detail.value.decision) {
    return;
  }
  const request = new AbortController();
  const revision = browserSession?.revision();
  write = request;
  saving.value = true;
  serverNotice.value = '';
  try {
    const saved = await moderationApi.decide(detail.value.id, { action: next, basis: reason }, request.signal);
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
      serverNotice.value = t('admin.moderation.changed');
      await load();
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
      class="comment-report-dialog"
      :persistent="saving"
      size="medium"
      :subtitle="t('admin.moderation.detailDate', { date })"
      :title="t('admin.moderation.detailTitle')"
      @closed="emit('closed')"
    >
      <UiScrollArea :aria-busy="pending || undefined" class="report-body" tabindex="0">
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
            <p>{{ detail.reason }}</p>
          </section>
          <section aria-labelledby="report-evidence-title" class="report-detail">
            <div class="report-detail-heading">
              <h3 id="report-evidence-title">{{ t('admin.moderation.snapshot') }}</h3>
              <UiStatus :tone="stateTone[detail.comment_state]">{{ t(`admin.moderation.commentState.${detail.comment_state}`) }}</UiStatus>
            </div>
            <p v-if="detail.comment_state === 'edited'" class="tk-muted">{{ t('admin.moderation.editedNote') }}</p>
            <p v-else-if="detail.comment_state === 'unavailable'" class="tk-muted">{{ t('admin.moderation.unavailableNote') }}</p>
            <blockquote>
              <p>{{ detail.comment_text }}</p>
              <footer class="tk-muted">{{ detail.author_name ?? t('admin.moderation.authorUnavailable') }}</footer>
            </blockquote>
          </section>
          <section aria-labelledby="report-context-title" class="report-detail">
            <h3 id="report-context-title">{{ t('admin.moderation.context') }}</h3>
            <strong>{{ detail.entry_title ?? t('admin.moderation.entryUnavailable') }}</strong>
            <p v-if="detail.entry_context && detail.entry_context !== detail.entry_title" class="tk-muted">{{ detail.entry_context }}</p>
          </section>
          <section v-if="detail.decision" aria-labelledby="report-outcome-title" class="report-detail">
            <h3 id="report-outcome-title">{{ t('admin.moderation.decision') }}</h3>
            <strong>{{ t(`admin.moderation.actions.${detail.decision.action}.result`) }}</strong>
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
            <h3>{{ t(`admin.moderation.actions.${action}.label`) }}</h3>
            <p class="tk-muted">{{ t(`admin.moderation.actions.${action}.hint`) }}</p>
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
          >{{ t(`admin.moderation.actions.${action}.confirm`) }}</UiButton>
        </template>
        <template v-else>
          <UiButton
            v-for="option in actionOptions"
            :key="option"
            :data-decision-option="option"
            :variant="option === 'hide' ? 'danger' : option === 'close' ? 'primary' : 'secondary'"
            @click="choose(option)"
          >{{ t(`admin.moderation.actions.${option}.label`) }}</UiButton>
        </template>
      </div>
    </UiDialog>
  </Teleport>
</template>

<style scoped>
.comment-report-dialog :deep(.tk-dialog-inner) { box-sizing: border-box; grid-template-rows: auto minmax(0, 1fr) auto; block-size: min(33rem, var(--tk-dialog-max-height)); }
.report-body, .report-loading { display: grid; align-content: start; gap: var(--tk-space-4); }
.report-detail { min-inline-size: 0; }
.report-detail + .report-detail { padding-block-start: var(--tk-space-4); border-block-start: 1px solid var(--tk-line); }
.report-detail h3 { margin: 0 0 var(--tk-space-1); font-size: var(--tk-text-md); }
.report-detail p, .report-notice { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.report-detail-heading { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--tk-space-1) var(--tk-space-2); }
.report-body blockquote { margin: var(--tk-space-2) 0 0; padding: var(--tk-space-3) var(--tk-space-4); border-radius: var(--tk-radius); background: var(--tk-raised); }
.report-body blockquote footer { margin-block-start: var(--tk-space-2); overflow-wrap: anywhere; }
.decision-form > .tk-field, .decision-form > .tk-field-error { margin-block-start: var(--tk-space-3); }
.report-actions { display: flex; justify-content: flex-end; gap: var(--tk-space-2); }
.report-actions > .tk-ui-button { inline-size: auto; }
.report-action-skeleton { inline-size: 10rem; block-size: var(--tk-target); }
.report-detail-skeleton { display: grid; gap: var(--tk-space-2); }
.report-detail-skeleton > :first-child { inline-size: 40%; }
.report-detail-skeleton:nth-of-type(2) > :last-child { block-size: 5rem; }
@media (max-width: 639px) {
  .comment-report-dialog :deep(.tk-dialog-inner) { block-size: 100%; gap: var(--tk-space-3); }
  .report-actions { display: grid; grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr)); }
  .report-actions > .tk-ui-button, .report-action-skeleton { inline-size: 100%; }
}
</style>
