<script setup lang="ts">
import { PhThumbsUp } from '@phosphor-icons/vue';
import type { TripReview } from '@fsd/shared/api';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiAvatar,
  UiButton,
  UiScrollPagination,
  UiSkeleton,
  UiStatus,
  UiTextField,
} from '@fsd/shared/ui/kit';
import TripReviewReportMenu from './TripReviewReportMenu.vue';
import {
  reviewReplyValidation,
  tripReviewReplyLimit,
  useTripReviewDiscussion,
} from './use-trip-review-discussion';
import { mayReportTripReviewReply } from './use-trip-review-report';

const props = defineProps<{
  tripId: string;
  tripTitle: string;
  review: TripReview;
  viewerId: string | null;
  scrollRoot: HTMLElement | null;
}>();
const emit = defineEmits<{ refresh: [] }>();
const { t, locale } = useI18n();
const threadId = useId();
const root = useTemplateRef<HTMLElement>('root');
const replyForm = useTemplateRef<HTMLFormElement>('replyForm');
const expanded = ref(false);
const draft = ref('');
const touched = ref(false);
const notice = ref<'published' | 'reported'>();
const formatDate = computed(() => new Intl.DateTimeFormat(locale.value, {
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
}));
const {
  viewerId,
  visibleText,
  shouldRefreshReview,
  canReply,
  canMarkUseful,
  usefulCount,
  markedUseful,
  replies,
  replyCount,
  cursor,
  loading,
  loadingMore,
  posting,
  marking,
  readIssue,
  replyIssue,
  usefulIssue,
  load,
  loadMore,
  sendReply,
  toggleUseful,
} = useTripReviewDiscussion(() => props);
const validation = computed(() => reviewReplyValidation(draft.value));
const draftError = computed(() => touched.value && validation.value
  ? t('tripReviews.discussion.' + validation.value, { max: tripReviewReplyLimit })
  : undefined);
const canOpen = computed(() => canReply.value || replyCount.value > 0);

watch([() => props.tripId, () => props.review.id, () => props.viewerId], () => {
  expanded.value = false;
  draft.value = '';
  touched.value = false;
  notice.value = undefined;
}, { flush: 'sync' });

watch(visibleText, (value) => {
  if (!value) {
    draft.value = '';
    touched.value = false;
  }
});

watch(shouldRefreshReview, (value) => {
  if (value) {
    emit('refresh');
  }
});

function focusReply() {
  replyForm.value?.querySelector('textarea')?.focus();
}

async function toggleDiscussion() {
  expanded.value = !expanded.value;
  if (expanded.value) {
    void load();
    if (!replyCount.value && canReply.value) {
      await nextTick();
      focusReply();
    }
  }
}

async function publish() {
  notice.value = undefined;
  if (await sendReply(draft.value)) {
    draft.value = '';
    touched.value = false;
    notice.value = 'published';
    await nextTick();
    focusReply();
  }
}

async function mark() {
  if (!await toggleUseful() && usefulIssue.value === 'unavailable') {
    emit('refresh');
  }
}

async function refreshReplies() {
  await load();
  await nextTick();
  if (document.activeElement === document.body) {
    root.value?.querySelector<HTMLButtonElement>('.trip-review-replies-trigger')?.focus({ preventScroll: true });
  }
}
</script>

<template>
  <div v-if="visibleText || canOpen || expanded" ref="root" class="trip-review-discussion">
    <div class="trip-review-discussion-actions">
      <UiButton
        v-if="canMarkUseful"
        :aria-pressed="markedUseful"
        class="trip-review-discussion-action"
        :loading="marking"
        :variant="markedUseful ? 'info' : 'ghost'"
        @click="mark"
      >
        <template #leading><PhThumbsUp aria-hidden="true" :weight="markedUseful ? 'fill' : 'regular'" /></template>
        {{ t('tripReviews.discussion.useful', { count: usefulCount }) }}
      </UiButton>
      <span
        v-else-if="visibleText"
        class="tk-muted trip-review-discussion-readonly"
      >{{ t('tripReviews.discussion.useful', { count: usefulCount }) }}</span>

      <UiButton
        v-if="canOpen || expanded"
        :aria-controls="threadId"
        :aria-expanded="expanded"
        class="trip-review-discussion-action trip-review-replies-trigger"
        variant="ghost"
        @click="toggleDiscussion"
      >
        <template #leading><UiIcon name="chat" /></template>
        {{ !replyCount && canReply ? t('tripReviews.discussion.reply') : t('tripReviews.discussion.replies', { count: replyCount }) }}
      </UiButton>
    </div>
    <p v-if="usefulIssue" class="tk-field-error" role="alert">{{ t('tripReviews.discussion.usefulError') }}</p>

    <div v-show="expanded" :id="threadId" class="trip-review-thread">
      <p v-if="notice" class="trip-review-discussion-notice" role="status">
        {{ t(notice === 'published' ? 'tripReviews.discussion.published' : 'tripReviews.report.sent') }}
      </p>
      <div v-if="loading && !replies.length" aria-busy="true" class="trip-review-thread-loading">
        <span class="tk-sr-only" role="status">{{ t('tripReviews.discussion.loading') }}</span>
        <UiSkeleton />
      </div>
      <ul v-if="replies.length" :aria-label="t('tripReviews.discussion.list')" class="trip-review-replies">
        <li v-for="reply in replies" :key="reply.id" class="trip-review-reply">
          <UiAvatar :name="reply.author.display_name" :src="reply.author.avatar?.url" />
          <div class="trip-review-reply-body">
            <div class="trip-review-reply-header">
              <div class="trip-review-reply-byline">
                <strong>{{ reply.author.display_name }}</strong>
                <UiStatus v-if="reply.role === 'organizer'" tone="muted">{{ t('tripReviews.discussion.organizer') }}</UiStatus>
                <time class="tk-muted trip-review-reply-date" :datetime="reply.created_at">{{ formatDate.format(new Date(reply.created_at)) }}</time>
              </div>
              <TripReviewReportMenu
                v-if="mayReportTripReviewReply(reply, viewerId)"
                :reply="reply"
                :review="review"
                :trip-id="tripId"
                :trip-title="tripTitle"
                :viewer-id="viewerId"
                @refresh="refreshReplies"
                @reported="notice = 'reported'"
              />
            </div>
            <p class="trip-review-reply-text">{{ reply.text }}</p>
          </div>
        </li>
      </ul>
      <div v-if="readIssue" class="trip-review-thread-issue">
        <p class="tk-field-error" role="alert">{{ t('tripReviews.discussion.' + (readIssue === 'unavailable' ? 'unavailable' : 'readError')) }}</p>
        <UiButton
          v-if="readIssue !== 'unavailable'"
          size="sm"
          @click="readIssue === 'more' ? loadMore() : load()"
        >{{ t('catalog.retry') }}</UiButton>
      </div>
      <UiScrollPagination
        v-else-if="cursor"
        :cursor="cursor"
        :loading="loadingMore"
        :paused="!expanded || posting"
        :root="scrollRoot"
        @more="loadMore"
      />
      <p v-if="replyIssue" class="tk-field-error" role="alert">{{ t('tripReviews.discussion.' + (replyIssue === 'unavailable' ? 'unavailable' : 'sendError')) }}</p>

      <form
        v-if="canReply"
        ref="replyForm"
        class="trip-review-reply-form"
        novalidate
        @submit.prevent="publish"
      >
        <UiTextField
          v-model="draft"
          :disabled="posting"
          :error="draftError"
          :label="t('tripReviews.discussion.field')"
          name="reply"
          :placeholder="t('tripReviews.discussion.placeholder')"
          required
          :rows="3"
          @blur="touched = true"
        />
        <UiButton
          class="trip-review-discussion-action"
          :disabled="!!validation"
          :loading="posting"
          type="submit"
          variant="primary"
        >{{ t('tripReviews.discussion.submit') }}</UiButton>
      </form>
    </div>
  </div>
</template>

<style scoped>
.trip-review-discussion { min-inline-size: 0; }
.trip-review-discussion-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--tk-space-1) var(--tk-space-2);
  margin-block-start: var(--tk-space-2);
}
.trip-review-discussion-action { inline-size: auto; max-inline-size: 100%; }
.trip-review-discussion-readonly, .trip-review-reply-date { font-size: var(--tk-text-sm); }
.trip-review-thread { min-inline-size: 0; margin-block-start: var(--tk-space-2); border-block-start: 1px solid var(--tk-line); }
.trip-review-replies { margin: 0; padding: 0; list-style: none; }
.trip-review-reply {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: start;
  gap: var(--tk-space-2);
  padding-block: var(--tk-space-3);
}
.trip-review-reply + .trip-review-reply { border-block-start: 1px solid var(--tk-line); }
.trip-review-reply > :deep(.tk-avatar) { inline-size: 2rem; block-size: 2rem; font-size: var(--tk-text-xs); }
.trip-review-reply-header { display: flex; align-items: start; justify-content: space-between; gap: var(--tk-space-1); }
.trip-review-reply-byline {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--tk-space-1) var(--tk-space-2);
  min-inline-size: 0;
  overflow-wrap: anywhere;
}
.trip-review-reply-text { margin: var(--tk-space-2) 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.trip-review-discussion-notice { margin: var(--tk-space-2) 0 0; color: var(--tk-success); }
.trip-review-reply-form { display: grid; justify-items: start; gap: var(--tk-space-3); padding-block-start: var(--tk-space-3); }
.trip-review-reply-form :deep(.tk-field) { inline-size: 100%; }
.trip-review-thread-loading { padding-block-start: var(--tk-space-3); }
.trip-review-thread-loading > .tk-skeleton { inline-size: min(100%, 20rem); block-size: 1.5rem; }
.trip-review-thread-issue { display: grid; justify-items: start; gap: var(--tk-space-2); }
.trip-review-thread-issue > .tk-ui-button { inline-size: auto; }
</style>
