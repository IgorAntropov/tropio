<script setup lang="ts">
import { browserSession } from '@fsd/shared/api';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiAvatar,
  UiButton,
  UiScrollPagination,
  UiSkeleton,
  UiTextField,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import TripReviewDiscussion from './TripReviewDiscussion.vue';
import TripReviewReportMenu from './TripReviewReportMenu.vue';
import { mayReportTripReview } from './use-trip-review-report';
import {
  tripReviewTextLimit,
  useTripReviews,
} from './use-trip-reviews';

const props = defineProps<{ tripId: string; title: string }>();
const { t, locale } = useI18n();
const triggerId = useId();
const contentId = useId();
const starsLabelId = useId();
const starsErrorId = useId();
const starChoices = [1, 2, 3, 4, 5];
const ratingKeys: Partial<Record<string, number>> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};
const numberFormat = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }));
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'long', timeZone: 'UTC' }));
const plural = computed(() => new Intl.PluralRules(locale.value));
const mounted = ref(false);
const expanded = ref(false);
const opened = ref(false);
const formOpen = ref(false);
const draftStars = ref(0);
const draftText = ref('');
const starsTouched = ref(false);
const textTouched = ref(false);
const announcement = ref<'published' | 'updated' | 'report.sent'>();
const panel = useTemplateRef<HTMLElement>('panel');
const scrollRoot = shallowRef<HTMLElement | null>(null);
const starsField = useTemplateRef<HTMLElement>('starsField');
const formTitle = useTemplateRef<HTMLHeadingElement>('formTitle');
const {
  items,
  viewerId,
  guest,
  rating,
  own,
  cursor,
  canReview,
  pending,
  loadingMore,
  saving,
  issue,
  paginationIssue,
  saveIssue,
  clearSaveIssue,
  retry,
  loadMore,
  save,
} = useTripReviews(() => ({ id: props.tripId, completed: true, mounted: mounted.value && opened.value }));
const starsError = computed(() => starsTouched.value && !draftStars.value);
const tooLong = computed(() => Array.from(draftText.value.trim()).length > tripReviewTextLimit);
const ready = computed(() => canReview.value && draftStars.value > 0 && !tooLong.value);
const editing = computed(() => formOpen.value && issue.value !== 'unavailable');
const loading = computed(() => !mounted.value || pending.value);
const average = computed(() => rating.value.average === null ? '' : numberFormat.value.format(rating.value.average));

onMounted(() => {
  scrollRoot.value = panel.value?.closest<HTMLElement>('.catalog-card-expanded, .workspace-page-panel') ?? null;
  mounted.value = true;
});

watch([() => props.tripId, () => browserSession?.profile.value?.id, guest], () => {
  formOpen.value = false;
  draftText.value = '';
  announcement.value = undefined;
}, { flush: 'sync' });

function toggleReviews() {
  expanded.value = !expanded.value;
  if (expanded.value) {
    opened.value = true;
  }
}

async function startEditing() {
  if (!canReview.value) {
    return;
  }
  draftStars.value = own.value?.stars ?? 0;
  draftText.value = own.value?.text_hidden ? '' : own.value?.text ?? '';
  starsTouched.value = false;
  textTouched.value = false;
  announcement.value = undefined;
  clearSaveIssue();
  formOpen.value = true;
  await nextTick();
  formTitle.value?.focus({ preventScroll: true });
}

async function backToReviews() {
  formOpen.value = false;
  await nextTick();
  if (expanded.value) {
    panel.value?.querySelector<HTMLButtonElement>('.trip-reviews-edit')?.focus({ preventScroll: true });
  }
}

function leaveRating(event: FocusEvent) {
  if (!starsField.value?.contains(event.relatedTarget as Node | null)) {
    starsTouched.value = true;
  }
}

function moveRating(event: KeyboardEvent, value: number) {
  const offset = ratingKeys[event.key];
  if (offset === undefined) {
    return;
  }
  event.preventDefault();
  draftStars.value = (value - 1 + offset + starChoices.length) % starChoices.length + 1;
  starsField.value?.querySelectorAll<HTMLButtonElement>('button')[draftStars.value - 1]?.focus();
}

async function publish() {
  if (!ready.value || saving.value) {
    return;
  }
  const action = own.value ? 'updated' : 'published';
  if (await save({ stars: draftStars.value, text: draftText.value })) {
    announcement.value = action;
    await backToReviews();
  }
}
</script>

<template>
  <section
    id="trip-reviews"
    ref="panel"
    :aria-labelledby="triggerId"
    class="trip-reviews"
  >
    <h2 class="trip-reviews-disclosure">
      <UiButton
        :id="triggerId"
        :aria-controls="contentId"
        :aria-expanded="expanded"
        class="trip-reviews-trigger"
        variant="ghost"
        @click="toggleReviews"
      >
        {{ t('tripReviews.list') }}
        <template #trailing><span aria-hidden="true" class="tk-chevron" /></template>
      </UiButton>
    </h2>
    <div v-show="expanded" :id="contentId" class="trip-reviews-content">
      <template v-if="opened">
        <header v-if="editing" class="trip-reviews-heading">
          <UiButton
            :aria-label="t('tripReviews.back')"
            class="trip-reviews-mark"
            :disabled="saving"
            icon-only
            variant="info"
            @click="backToReviews"
          ><UiIcon name="arrowLeft" /></UiButton>
          <div>
            <h3 ref="formTitle" tabindex="-1">{{ t('tripReviews.formTitle') }}</h3>
            <p class="tk-muted">{{ title }}</p>
          </div>
        </header>

        <form v-if="editing" class="trip-reviews-form" @submit.prevent="publish">
          <fieldset class="trip-reviews-rating" :disabled="saving">
            <legend :id="starsLabelId" class="tk-label">{{ t('tripReviews.stars') }} <span aria-hidden="true" class="tk-required">*</span></legend>
            <div
              ref="starsField"
              :aria-describedby="starsError ? starsErrorId : undefined"
              :aria-invalid="starsError || undefined"
              :aria-labelledby="starsLabelId"
              aria-required="true"
              class="trip-reviews-options"
              role="radiogroup"
              @focusout="leaveRating"
            >
              <UiButton
                v-for="value in starChoices"
                :key="value"
                :aria-checked="draftStars === value"
                :aria-label="t('tripReviews.starCount.' + plural.select(value), { count: value })"
                class="trip-reviews-option"
                :disabled="saving"
                icon-only
                role="radio"
                :tabindex="value === (draftStars || 1) ? 0 : -1"
                @click="draftStars = value"
                @keydown="moveRating($event, value)"
              ><span aria-hidden="true">{{ value <= draftStars ? '★' : '☆' }}</span></UiButton>
            </div>
            <p
              v-if="starsError"
              :id="starsErrorId"
              class="tk-field-error"
              role="alert"
            >{{ t('tripReviews.starsRequired') }}</p>
          </fieldset>
          <p v-if="own?.text_hidden" class="tk-muted">{{ t('tripReviews.textHidden') }}</p>
          <UiTextField
            v-else
            v-model="draftText"
            :disabled="saving"
            :error="textTouched && tooLong ? t('tripReviews.textLimit', { max: tripReviewTextLimit }) : undefined"
            :label="t('tripReviews.text')"
            :max-rows="7"
            name="review"
            :placeholder="t('tripReviews.placeholder')"
            :rows="3"
            @blur="textTouched = true"
          />
          <p v-if="saveIssue" class="tk-field-error" role="alert">{{ t(saveIssue === 'unavailable' ? 'tripReviews.saveUnavailable' : 'tripReviews.saveError') }}</p>
          <UiButton
            class="trip-reviews-action"
            :disabled="!ready"
            :loading="saving"
            type="submit"
            variant="primary"
          >
            {{ t(own ? 'tripReviews.save' : 'tripReviews.publish') }}
          </UiButton>
        </form>

        <div v-else-if="loading" aria-busy="true" class="trip-reviews-loading">
          <span class="tk-sr-only" role="status">{{ t('tripReviews.loading') }}</span>
          <div class="trip-reviews-summary">
            <UiSkeleton class="trip-reviews-score-skeleton" />
            <UiSkeleton v-if="browserSession?.profile.value" class="trip-reviews-button-skeleton" />
          </div>
          <div v-for="row in 2" :key="row" class="trip-review">
            <UiSkeleton class="trip-reviews-avatar-skeleton" />
            <div class="trip-review-body">
              <UiSkeleton class="trip-reviews-author-skeleton" />
              <UiSkeleton class="trip-reviews-text-skeleton" />
            </div>
          </div>
        </div>

        <SystemErrorState
          v-else-if="issue"
          compact
          :status-code="issue === 'unavailable' ? 404 : 503"
          :title="t(issue === 'unavailable' ? 'tripReviews.unavailable' : 'tripReviews.readError')"
        >
          <UiButton v-if="issue === 'read'" size="sm" @click="retry">{{ t('catalog.retry') }}</UiButton>
        </SystemErrorState>

        <template v-else>
          <div v-if="rating.count || canReview" class="trip-reviews-summary">
            <p v-if="rating.count && average" class="trip-reviews-aggregate">
              <span aria-hidden="true" class="trip-reviews-star">★</span>
              <strong>{{ t('tripReviews.result', { score: average }) }}</strong>
              <span class="tk-muted">{{ t('tripReviews.count.' + plural.select(rating.count), { count: rating.count }) }}</span>
            </p>
            <UiButton
              v-if="canReview"
              class="trip-reviews-action trip-reviews-edit"
              variant="primary"
              @click="startEditing"
            >{{ t(own ? 'tripReviews.edit' : 'tripReviews.create') }}</UiButton>
          </div>
          <p v-if="announcement" class="trip-reviews-announcement" role="status">{{ t(`tripReviews.${announcement}`) }}</p>
          <ul v-if="items.length" :aria-label="t('tripReviews.list')" class="trip-reviews-list">
            <li v-for="review in items" :key="review.id" class="trip-review">
              <UiAvatar :name="review.author.display_name" :src="review.author.avatar?.url" />
              <div class="trip-review-body">
                <div class="trip-review-author">
                  <strong>{{ review.id === own?.id ? t('tripReviews.you') : review.author.display_name }}</strong>
                  <div class="trip-review-actions">
                    <span class="trip-review-score"><span aria-hidden="true">★</span> {{ t('tripReviews.result', { score: review.stars }) }}</span>
                    <TripReviewReportMenu
                      v-if="mayReportTripReview(review, viewerId)"
                      :review="review"
                      :trip-id="tripId"
                      :trip-title="title"
                      :viewer-id="viewerId"
                      @refresh="retry"
                      @reported="announcement = 'report.sent'"
                    />
                  </div>
                </div>
                <time class="tk-muted" :datetime="review.created_at">{{ dateFormat.format(new Date(review.created_at)) }}</time>
                <p v-if="review.text_hidden && review.id === own?.id" class="tk-muted">{{ t('tripReviews.textHidden') }}</p>
                <p v-else-if="!review.text_hidden && review.text">{{ review.text }}</p>
                <TripReviewDiscussion
                  :review="review"
                  :scroll-root="scrollRoot"
                  :trip-id="tripId"
                  :trip-title="title"
                  :viewer-id="viewerId"
                  @refresh="retry"
                />
              </div>
            </li>
          </ul>
          <UiEmptyState
            v-else
            heading="h3"
            illustration="trips"
            size="compact"
            :title="t('tripReviews.empty')"
          />
          <div v-if="cursor && paginationIssue" class="trip-reviews-pagination-issue">
            <p class="tk-field-error" role="alert">{{ t('tripReviews.moreError') }}</p>
            <UiButton size="sm" @click="loadMore">{{ t('catalog.retry') }}</UiButton>
          </div>
          <UiScrollPagination
            v-else-if="cursor"
            :cursor="cursor"
            :loading="loadingMore"
            :root="scrollRoot"
            @more="loadMore"
          />
        </template>
      </template>
    </div>
  </section>
</template>

<style scoped>
.trip-reviews {
  container-type: inline-size;
  min-inline-size: 0;
  margin-block-start: var(--tk-space-4);
  border-block-start: 1px solid var(--tk-line);
}
.trip-reviews-disclosure { margin: 0; }
.trip-reviews-trigger {
  padding-inline: var(--tk-space-2);
  color: var(--tk-ink);
  text-align: start;
}
.trip-reviews-trigger :deep(.tk-ui-button-content) { inline-size: 100%; justify-content: space-between; }
.trip-reviews-trigger[aria-expanded="true"] .tk-chevron { transform: rotate(225deg); }
.trip-reviews-content { padding: 0 var(--tk-space-2) var(--tk-space-2); }
.trip-reviews-heading {
  display: flex;
  align-items: center;
  gap: var(--tk-space-3);
  padding-block-end: var(--tk-space-4);
  border-block-end: 1px solid var(--tk-line);
}
.trip-reviews-heading h3 {
  margin: 0;
  font-size: clamp(var(--tk-text-lg), 3vw, 1.65rem);
  font-weight: 680;
  line-height: 1.18;
}
.trip-reviews-heading h3:focus { outline: none; }
.trip-reviews-heading p { margin: var(--tk-space-1) 0 0; font-size: var(--tk-text-base); }
.trip-reviews-mark {
  flex: none;
  inline-size: var(--tk-target);
  block-size: var(--tk-target);
}
.trip-reviews-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  min-block-size: calc(var(--tk-target) + 2 * var(--tk-space-3));
  gap: var(--tk-space-3);
  padding-block: var(--tk-space-3);
  border-block-end: 1px solid var(--tk-line);
}
.trip-reviews-aggregate {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--tk-space-2);
  margin: 0;
}
.trip-reviews-aggregate strong { font-size: var(--tk-text-lg); }
.trip-reviews-star, .trip-review-score { color: var(--tk-warning); }
.trip-reviews-action { inline-size: auto; }
.trip-reviews-list { margin: 0; padding: 0; list-style: none; }
.trip-review {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--tk-space-3);
  padding-block: var(--tk-space-4);
}
.trip-review + .trip-review { border-block-start: 1px solid var(--tk-line); }
.trip-review-author {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--tk-space-1) var(--tk-space-2);
  overflow-wrap: anywhere;
}
.trip-review-score { font-size: var(--tk-text-sm); font-weight: 650; white-space: nowrap; }
.trip-review-actions { display: flex; align-items: center; gap: var(--tk-space-1); }
.trip-review-body time { font-size: var(--tk-text-sm); }
.trip-review-body p { margin: var(--tk-space-2) 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.trip-reviews-announcement { margin: var(--tk-space-3) 0 0; color: var(--tk-success); }
.trip-reviews-form { display: grid; justify-items: start; gap: var(--tk-space-4); padding-block-start: var(--tk-space-4); }
.trip-reviews-form :deep(.tk-field) { inline-size: 100%; }
.trip-reviews-form > p, .trip-reviews-pagination-issue p { margin: 0; }
.trip-reviews-rating { min-inline-size: 0; margin: 0; padding: 0; border: 0; }
.trip-reviews-rating legend { margin-block-end: var(--tk-space-2); padding: 0; }
.trip-reviews-rating > p { margin: var(--tk-space-2) 0 0; }
.trip-reviews-options {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, var(--tk-target)));
  gap: var(--tk-space-1);
  border-radius: var(--tk-radius);
}
.trip-reviews-options[aria-invalid="true"] { outline: 1px solid var(--tk-danger); outline-offset: 3px; }
.trip-reviews-option { color: var(--tk-warning); font-size: var(--tk-text-lg); }
.trip-reviews-option[aria-checked="true"] { border-color: var(--tk-warning); }
.trip-reviews-option:not(:hover) {
  background: color-mix(in srgb, var(--tk-brand-orange) 15%, var(--tk-surface));
}
.trip-reviews-pagination-issue { display: grid; justify-items: center; gap: var(--tk-space-2); padding-block: var(--tk-space-3); }
.trip-reviews-pagination-issue :deep(.tk-ui-button) { inline-size: auto; }
.trip-reviews-score-skeleton { inline-size: min(10rem, 42%); block-size: 1.5rem; }
.trip-reviews-button-skeleton { inline-size: min(10rem, 48%); block-size: var(--tk-target); }
.trip-reviews-avatar-skeleton { inline-size: 3rem; block-size: 3rem; border-radius: 50%; }
.trip-reviews-author-skeleton { inline-size: min(12rem, 60%); block-size: 1rem; }
.trip-reviews-text-skeleton { inline-size: min(25rem, 85%); block-size: 1rem; margin-block-start: var(--tk-space-2); }

@container (max-width: 14.75rem) {
  .trip-reviews-heading { gap: var(--tk-space-2); }
  .trip-reviews-heading h3 { font-size: var(--tk-text-lg); }
  .trip-review { gap: var(--tk-space-2); }
  .trip-review :deep(.tk-avatar), .trip-reviews-avatar-skeleton {
    inline-size: 2rem;
    block-size: 2rem;
  }
  .trip-reviews-options { grid-template-columns: repeat(3, var(--tk-target)); }
}
</style>
