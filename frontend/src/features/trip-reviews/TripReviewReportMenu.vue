<script setup lang="ts">
import {
  PhDotsThree,
  PhFlag,
} from '@phosphor-icons/vue';
import { browserSession } from '@fsd/shared/api';
import type {
  TripReview,
  TripReviewReply,
} from '@fsd/shared/api';
import {
  UiButton,
  UiDialog,
  UiTextField,
} from '@fsd/shared/ui/kit';
import {
  reviewReportReasonIssue,
  tripReviewReportReasonLimit,
  useTripReviewReport,
} from './use-trip-review-report';

const props = defineProps<{
  tripId: string;
  tripTitle: string;
  review: TripReview;
  reply?: TripReviewReply;
  viewerId: string | null;
}>();
const emit = defineEmits<{ reported: []; refresh: [] }>();
const { t } = useI18n();
const menuId = useId();
const root = useTemplateRef<HTMLElement>('root');
const menu = useTemplateRef<HTMLElement>('menu');
const expanded = ref(false);
const dialogOpen = ref(false);
const reason = ref('');
const touched = ref(false);
const { available, pending, reported, issue, submit } = useTripReviewReport(() => props);
const validation = computed(() => reviewReportReasonIssue(reason.value));
const reasonError = computed(() => touched.value && validation.value
  ? t('tripReviews.report.' + validation.value, { max: tripReviewReportReasonLimit })
  : undefined);
const actionLabel = computed(() => t(reported.value ? 'tripReviews.report.sent' : 'tripReviews.report.action'));

function focusTrigger() {
  root.value?.querySelector('button')?.focus({ preventScroll: true });
}

function closeMenu(restore = false) {
  expanded.value = false;
  if (restore) {
    focusTrigger();
  }
}

function focusChoice() {
  menu.value?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
}

async function toggleMenu(event: MouseEvent) {
  expanded.value = !expanded.value;
  if (expanded.value && event.detail === 0) {
    await nextTick();
    focusChoice();
  }
}

function movedFocus(event: FocusEvent) {
  if (event.relatedTarget instanceof HTMLElement && !root.value?.contains(event.relatedTarget)) {
    closeMenu();
  }
}

watch(expanded, (open, _previous, cleanup) => {
  if (!open) {
    return;
  }
  const pointer = (event: PointerEvent) => {
    if (root.value && !event.composedPath().includes(root.value)) {
      closeMenu();
    }
  };
  const keyboard = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu(true);
    }
  };
  document.addEventListener('pointerdown', pointer, true);
  document.addEventListener('keydown', keyboard);
  cleanup(() => {
    document.removeEventListener('pointerdown', pointer, true);
    document.removeEventListener('keydown', keyboard);
  });
});

watch([available, () => props.tripId, () => props.viewerId, () => props.review.id, () => props.reply?.id, () => browserSession?.profile.value], () => {
  closeMenu();
  dialogOpen.value = false;
  reason.value = '';
  touched.value = false;
}, { flush: 'sync' });

function showDialog() {
  if (!available.value || reported.value) {
    return;
  }
  closeMenu(true);
  reason.value = '';
  touched.value = false;
  issue.value = undefined;
  dialogOpen.value = true;
}

function restoreAfterDialog() {
  focusTrigger();
  if (issue.value === 'unavailable') {
    emit('refresh');
  }
}

async function report() {
  if (await submit(reason.value)) {
    dialogOpen.value = false;
    emit('reported');
  }
}
</script>

<template>
  <div
    v-if="available"
    ref="root"
    class="trip-review-report-menu"
    @focusout="movedFocus"
  >
    <UiButton
      :aria-controls="expanded ? menuId : undefined"
      :aria-expanded="expanded"
      aria-haspopup="menu"
      :aria-label="t(reply ? 'tripReviews.report.replyMenu' : 'tripReviews.report.menu', { author: (reply ?? review).author.display_name })"
      class="trip-review-report-trigger"
      icon-only
      variant="ghost"
      @click="toggleMenu"
    ><PhDotsThree aria-hidden="true" weight="bold" /></UiButton>

    <div
      v-if="expanded"
      :id="menuId"
      ref="menu"
      class="trip-review-report-options"
      role="menu"
      @keydown.down.prevent="focusChoice"
      @keydown.up.prevent="focusChoice"
    >
      <UiButton
        :disabled="reported"
        role="menuitem"
        variant="ghost"
        @click="showDialog"
      >
        <template #leading><PhFlag aria-hidden="true" /></template>
        {{ actionLabel }}
      </UiButton>
    </div>

    <UiDialog
      v-model="dialogOpen"
      layout="compact"
      :persistent="pending"
      :subtitle="reply?.author.display_name ?? tripTitle"
      :title="t(reply ? 'tripReviews.report.replyTitle' : 'tripReviews.report.title')"
      @closed="restoreAfterDialog"
    >
      <form class="trip-review-report-form" novalidate @submit.prevent="report">
        <UiTextField
          v-model="reason"
          :disabled="pending"
          :error="reasonError"
          :label="t('tripReviews.report.reason')"
          name="report-reason"
          required
          :rows="3"
          @blur="touched = true"
        />
        <p v-if="issue" class="tk-field-error" role="alert">{{ t('tripReviews.report.' + (reply && issue === 'unavailable' ? 'replyUnavailable' : issue)) }}</p>
        <div class="trip-review-report-buttons">
          <UiButton :disabled="pending" @click="dialogOpen = false">{{ t('tripReviews.report.cancel') }}</UiButton>
          <UiButton
            :disabled="!!validation || issue === 'unavailable'"
            :loading="pending"
            type="submit"
            variant="primary"
          >{{ t('tripReviews.report.submit') }}</UiButton>
        </div>
      </form>
    </UiDialog>
  </div>
</template>

<style scoped>
.trip-review-report-menu { position: relative; flex: none; }
.trip-review-report-trigger { inline-size: var(--tk-target); }
.trip-review-report-options {
  position: absolute;
  z-index: 2;
  inset: calc(100% + var(--tk-space-1)) 0 auto auto;
  display: grid;
  min-inline-size: 11rem;
  padding: var(--tk-space-1);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
  box-shadow: var(--tk-shadow);
}
.trip-review-report-options .tk-ui-button { justify-content: flex-start; padding-inline: var(--tk-space-2); }
.trip-review-report-form { display: grid; gap: var(--tk-space-4); }
.trip-review-report-form > p { margin: 0; }
.trip-review-report-form :deep(textarea) { resize: none; }
.trip-review-report-buttons { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--tk-space-2); }
.trip-review-report-buttons > .tk-ui-button { inline-size: auto; }
</style>
