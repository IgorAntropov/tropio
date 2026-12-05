<script setup lang="ts">
import {
  PhCalendarBlank,
  PhChatCircle,
  PhEye,
  PhFlag,
  PhGlobeHemisphereWest,
  PhHeart,
  PhLockSimple,
  PhUsers,
} from '@phosphor-icons/vue';
import {
  publicTripCover,
  tripTypeIcons,
} from '@fsd/entities/public-trip';
import { feedApi } from '@fsd/shared/api';
import type {
  FeedMetrics,
  FeedPost,
  FeedPublication,
} from '@fsd/shared/api';
import { formatCalendarPeriod } from '@fsd/shared/i18n/format-calendar-period';
import { UiIcon } from '@fsd/shared/ui/icon';
import { UiButton } from '@fsd/shared/ui/kit';
import FeedAuthorLink from './FeedAuthorLink.vue';
import FeedComments from './FeedComments.vue';
import FeedEntryMenu from './FeedEntryMenu.vue';
import FeedGallery from './FeedGallery.vue';
import FeedPostText from './FeedPostText.vue';
import FeedProgressContent from './FeedProgressContent.vue';

const props = defineProps<{ publication: FeedPublication; returnTo: string; eager?: boolean; viewerId: string }>();
const emit = defineEmits<{ edit: [post: FeedPost]; removed: [id: string] }>();
const { t, locale } = useI18n();
const { baseURL } = useRuntimeConfig().app;
const head = useTemplateRef<HTMLElement>('head');
const heading = useId();
const discussion = useId();
const trip = computed(() => props.publication.kind === 'trip' ? props.publication.trip : undefined);
const progress = computed(() => {
  if (props.publication.kind === 'progress') {
    const value = props.publication.progress;
    if (value.achievement || ('level' in value && value.level)) {
      return value;
    }
  }
  return undefined;
});
const headings = computed(() => [
  progress.value?.achievement && heading + '-achievement',
  progress.value && 'level' in progress.value && progress.value.level && heading + '-level',
].filter(Boolean).join(' ') || heading);
const audiences = {
  friends: { icon: PhUsers, label: 'workspace.feed.onlyFriends' },
  private: { icon: PhLockSimple, label: 'workspace.feed.onlyMe' },
  world: { icon: PhGlobeHemisphereWest, label: 'workspace.feed.everyone' },
};
const visibility = computed(() => audiences[props.publication.audience]);
const own = computed(() => props.publication.organizer.id === props.viewerId);
const action = computed(() => trip.value ? t(trip.value.completed ? 'workspace.feed.completedTrip' : 'workspace.feed.publishedTrip') : '');
const images = computed(() => {
  if (props.publication.photos.length) {
    return props.publication.photos.map(photo => ({ ...photo, src: photo.url }));
  }
  if (!trip.value) {
    return [];
  }
  return [{ id: trip.value.cover_id ?? trip.value.trip_id, src: trip.value.cover_id ? publicTripCover(trip.value) : baseURL + 'default-trip-cover.webp' }];
});
const postedAt = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(props.publication.published_at)));
const period = computed(() => {
  const start = trip.value?.start_date;
  const end = trip.value?.end_date;
  if (start) {
    return formatCalendarPeriod(t, new Date(start + 'T00:00:00Z'), end ? new Date(end + 'T00:00:00Z') : undefined);
  }
  if (end) {
    return t('dateRange.through', { date: formatCalendarPeriod(t, new Date(end + 'T00:00:00Z')) });
  }
  return undefined;
});
const participants = computed(() => {
  const count = trip.value?.confirmed_participants;
  if (count !== undefined) {
    return t('workspace.feed.participants.' + new Intl.PluralRules(locale.value).select(count), { count });
  }
  return undefined;
});
const metrics = ref<FeedMetrics>({ ...props.publication.metrics });
const likePending = ref(false);
const issue = ref(false);
const reported = ref(false);
const commentsOpen = ref(false);
const commentsMounted = ref(false);
let observer: IntersectionObserver | undefined;
let viewTimer: ReturnType<typeof setTimeout> | undefined;

watch(() => props.publication.metrics, (value) => {
  metrics.value = { ...value };
});

function showComments() {
  commentsMounted.value = true;
  commentsOpen.value = !commentsOpen.value;
}

async function like() {
  if (likePending.value) {
    return;
  }
  likePending.value = true;
  issue.value = false;
  try {
    const result = await feedApi.setLike(props.publication.kind, props.publication.id, !metrics.value.liked);
    metrics.value.likes = result.likes;
    metrics.value.liked = result.liked;
  }
  catch {
    issue.value = true;
  }
  finally {
    likePending.value = false;
  }
}

async function recordView() {
  if (document.hidden) {
    return;
  }
  try {
    const result = await feedApi.view(props.publication.kind, props.publication.id);
    metrics.value.views = result.views;
    observer?.disconnect();
  }
  catch {
    return;
  }
}

onMounted(() => {
  if (!head.value || typeof IntersectionObserver === 'undefined') {
    return;
  }
  observer = new IntersectionObserver(([entry]) => {
    clearTimeout(viewTimer);
    if (entry?.isIntersecting && entry.intersectionRatio >= 0.75) {
      viewTimer = setTimeout(() => void recordView(), 850);
    }
  }, { threshold: 0.75 });
  observer.observe(head.value);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  clearTimeout(viewTimer);
});
</script>

<template>
  <article :aria-labelledby="headings" class="feed-card">
    <header ref="head" class="feed-card-head">
      <div class="feed-card-byline">
        <div class="feed-card-author-line">
          <FeedAuthorLink
            :author="publication.organizer"
            class="feed-card-author"
            :return-to="returnTo"
            :viewer-id="viewerId"
          >
            <span v-if="action" class="feed-card-action" :class="{ 'feed-card-action-completed': trip?.completed }">{{ action }}</span>
            <p class="feed-card-posted">
              <time :datetime="publication.published_at">{{ postedAt }}</time>
              <span aria-hidden="true">·</span>
              <span class="feed-card-visibility">
                <component :is="visibility.icon" aria-hidden="true" />
                {{ t(visibility.label) }}
              </span>
            </p>
          </FeedAuthorLink>
        </div>
      </div>
      <FeedEntryMenu
        v-if="!own || publication.kind === 'post'"
        :author-id="publication.organizer.id"
        :entry-id="publication.id"
        :kind="publication.kind"
        :viewer-id="viewerId"
        @edit="publication.kind === 'post' && emit('edit', publication)"
        @removed="emit('removed', publication.id)"
        @reported="reported = true"
      />
    </header>
    <FeedGallery
      v-if="images.length"
      :eager="eager"
      :images="images"
      :label="trip?.title"
    />
    <h2 v-if="trip" :id="heading" class="feed-card-title">{{ trip.title }}</h2>
    <FeedProgressContent
      v-else-if="progress"
      :eager="eager"
      :heading="heading"
      :progress="progress"
    />
    <h2 v-else :id="heading" class="tk-sr-only">{{ t('workspace.feed.publicationBy', { name: publication.organizer.display_name }) }}</h2>
    <ul v-if="trip && (period || trip.trip_type || trip.difficulty || participants)" class="feed-card-facts">
      <li v-if="period"><PhCalendarBlank aria-hidden="true" /> {{ period }}</li>
      <li v-if="trip.trip_type">
        <UiIcon :name="tripTypeIcons[trip.trip_type]" /> {{ t('catalog.types.' + trip.trip_type) }}
      </li>
      <li v-if="trip.difficulty"><PhFlag aria-hidden="true" /> {{ trip.difficulty }}</li>
      <li v-if="participants"><PhUsers aria-hidden="true" /> {{ participants }}</li>
    </ul>
    <FeedPostText v-if="publication.text" :text="publication.text" />
    <div class="feed-reactions">
      <UiButton
        :aria-label="t(metrics.liked ? 'workspace.feed.unlike' : 'workspace.feed.like', { count: metrics.likes })"
        :aria-pressed="metrics.liked"
        class="feed-reaction"
        :disabled="likePending"
        variant="ghost"
        @click="like"
      >
        <template #leading><PhHeart aria-hidden="true" :weight="metrics.liked ? 'fill' : 'regular'" /></template>
        <span class="feed-reaction-label">{{ t('workspace.feed.likesLabel') }}</span> {{ metrics.likes }}
      </UiButton>
      <UiButton
        :aria-controls="commentsMounted ? discussion : undefined"
        :aria-expanded="commentsOpen"
        :aria-label="t('workspace.feed.comments.open', { count: metrics.comments })"
        class="feed-reaction"
        variant="ghost"
        @click="showComments"
      >
        <template #leading><PhChatCircle aria-hidden="true" /></template>
        <span class="feed-reaction-label">{{ t('workspace.feed.comments.title') }}</span> {{ metrics.comments }}
      </UiButton>
      <span :aria-label="t('workspace.feed.views', { count: metrics.views })" class="feed-views">
        <PhEye aria-hidden="true" /> {{ metrics.views }}
      </span>
    </div>
    <p v-if="issue" class="tk-field-error" role="alert">{{ t('workspace.feed.reactionError') }}</p>
    <p v-if="reported" class="feed-card-reported" role="status">{{ t('workspace.feed.actions.reported') }}</p>
    <FeedComments
      v-if="commentsMounted"
      v-show="commentsOpen"
      :id="discussion"
      :entry-id="publication.id"
      :kind="publication.kind"
      :return-to="returnTo"
      :viewer-id="viewerId"
      @count-change="metrics.comments = Math.max(0, metrics.comments + $event)"
    />
  </article>
</template>

<style scoped>
.feed-card { display: grid; min-inline-size: 0; gap: var(--tk-space-3); padding: var(--tk-space-4); border: 1px solid var(--tk-line); border-radius: var(--tk-radius-panel); background: var(--tk-surface); }
.feed-card-head { display: flex; align-items: flex-start; justify-content: space-between; min-inline-size: 0; gap: var(--tk-space-1); }
.feed-card-byline, .feed-card-author-line { min-inline-size: 0; }
.feed-card-action { margin-inline-start: var(--tk-space-1); color: var(--tk-muted); font-size: var(--tk-text-sm); }
.feed-card-action-completed { white-space: nowrap; }
.feed-card-posted { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-1); margin: 0; color: var(--tk-muted); font-size: var(--tk-text-xs); }
.feed-card-visibility { display: inline-flex; align-items: center; gap: var(--tk-space-1); white-space: nowrap; }
.feed-card-title { margin: 0; font-size: clamp(1.125rem, 2.3vw, 1.375rem); font-weight: 680; line-height: 1.2; overflow-wrap: anywhere; }
.feed-card-facts { display: flex; align-items: center; flex-wrap: wrap; gap: var(--tk-space-1) var(--tk-space-3); margin: calc(-1 * var(--tk-space-1)) 0 0; padding: 0; color: var(--tk-muted); font-size: var(--tk-text-sm); line-height: 1.4; list-style: none; }
.feed-card-facts li { display: inline-flex; align-items: center; gap: var(--tk-space-1); }
.feed-reactions { display: flex; align-items: center; min-inline-size: 0; gap: var(--tk-space-1); margin-block: calc(-1 * var(--tk-space-2)); }
.feed-reaction { flex: none; inline-size: auto; min-inline-size: var(--tk-target); padding-inline: var(--tk-space-2); color: var(--tk-muted); font-size: var(--tk-text-sm); }
.feed-reaction[aria-pressed="true"], .feed-reaction[aria-expanded="true"] { color: var(--tk-accent); background: var(--tk-raised); }
.feed-reaction :deep(.tk-ui-button-content) { gap: var(--tk-space-1); }
.feed-reaction svg { font-size: 1.125rem; }
.feed-views { display: inline-flex; align-items: center; gap: var(--tk-space-1); margin-inline-start: auto; color: var(--tk-muted); font-size: var(--tk-text-sm); }
.feed-views svg { font-size: 1rem; }
.feed-card-reported { margin: 0; color: var(--tk-success); font-size: var(--tk-text-sm); }
@media (max-width: 700px) {
  .feed-card { gap: var(--tk-space-2); padding: var(--tk-space-3); border-radius: var(--tk-radius); }
  .feed-card-facts, .feed-reactions { margin-block: 0; }
  .feed-reaction-label { display: none; }
}
</style>
