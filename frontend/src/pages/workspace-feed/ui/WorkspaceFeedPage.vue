<script setup lang="ts">
import {
  PhArrowLeft,
  PhGlobeHemisphereWest,
  PhPencilSimple,
  PhUsers,
} from '@phosphor-icons/vue';
import {
  feedApi,
  IdentityResponseError,
  readFailureStatus,
} from '@fsd/shared/api';
import type {
  FeedAudience,
  FeedPage,
  FeedPost,
  FeedPublication,
  FeedStoryGroup,
} from '@fsd/shared/api';
import {
  readListDepth,
  writeListDepth,
} from '@fsd/shared/navigation';
import {
  workspaceMemberKey,
  workspaceReloadNoticeKey,
} from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiBackLink,
  UiButton,
  UiScrollPagination,
  UiSegmented,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page';
import FeedComposer from './FeedComposer.vue';
import FeedPeoplePanel from './FeedPeoplePanel.vue';
import FeedPublicationCard from './FeedPublicationCard.vue';
import FeedStories from './FeedStories.vue';
import '@fsd/shared/ui/kit/kit.css';
import './feed-motion.css';

const props = defineProps<{ embedded?: boolean; authorId?: string }>();
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const notice = useState<string | null>(workspaceReloadNoticeKey, () => null);
const feedContent = useTemplateRef<HTMLElement>('feedContent');
const panel = computed(() => feedContent.value?.closest<HTMLElement>(props.embedded ? '[data-scroll-region="profile-activity"]' : '.workspace-page-panel'));
const audience = computed<FeedAudience>(() => !props.embedded && route.query.audience === 'world' ? 'world' : 'friends');
const author = computed(() => {
  if (props.embedded) {
    return props.authorId ?? member.value?.id;
  }
  const value = route.query.author;
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) ? value : undefined;
});
const peopleTarget = computed(() => ({ path: '/feed/people', query: { audience: audience.value === 'world' ? 'world' : undefined } }));
const backTo = computed(() => author.value === member.value?.id ? '/profile' : '/organizers/' + author.value);
const returnTo = computed(() => props.embedded && !props.authorId
  ? '/profile?section=publications'
  : props.authorId ? '/organizers/' + props.authorId : route.fullPath);
const selection = computed<string>({
  get: () => audience.value,
  set(value) {
    if ((value === 'friends' || value === 'world') && value !== audience.value) {
      void router.replace({ query: { ...route.query, audience: value === 'world' ? value : undefined } });
    }
  },
});
const options = computed(() => [{ value: 'friends', label: t('workspace.feed.friends') }, { value: 'world', label: t('workspace.feed.world') }]);
const page = shallowRef<FeedPage>();
const loading = ref(true);
const switching = ref(false);
const displayedAudience = ref<FeedAudience>(audience.value);
const loadingMore = ref(false);
const issue = ref<number>();
const expiredCursor = ref(false);
const wide = ref(false);
const stories = shallowRef<readonly FeedStoryGroup[]>([]);
const storiesLoading = ref(true);
const storiesIssue = ref(false);
const deletingStory = ref(false);
const storyDeleteIssue = ref(false);
const seenStory = new Set<string>();
const deletedStories = new Set<string>();
const pendingStory = new Set<string>();
const composerOpen = ref(false);
const composerMode = ref<'post' | 'story'>('post');
const editDraft = shallowRef<FeedPost>();
const frameRatio = ref(1.5);
const operationStatus = ref('');
let request: AbortController | undefined;
let storyRequest: AbortController | undefined;
let storyExpiry: ReturnType<typeof setTimeout> | undefined;
let geometry: ResizeObserver | undefined;
let media: MediaQueryList | undefined;
let pages = 0;

function reset() {
  request?.abort();
  switching.value = false;
  displayedAudience.value = audience.value;
  page.value = undefined;
  loading.value = true;
  loadingMore.value = false;
  issue.value = undefined;
  expiredCursor.value = false;
  pages = 0;
}

async function load(append = false) {
  const viewer = member.value?.id;
  if (!viewer || document.hidden || switching.value || (append && (!page.value?.next_cursor || loading.value || loadingMore.value))) {
    return;
  }
  if (!append) {
    reset();
  }
  const controller = new AbortController();
  request = controller;
  const { signal } = controller;
  const path = route.fullPath;
  const selected = audience.value;
  const filteredAuthor = author.value;
  const key = props.embedded ? viewer + ':publications' : viewer;
  const depth = append ? 1 : readListDepth(path, key);
  const items = new Map<string, FeedPublication>(page.value?.items.map(publication => [publication.kind + ':' + publication.id, publication]));
  let cursor = append ? page.value?.next_cursor ?? undefined : undefined;
  const visited = new Set(cursor ? [cursor] : []);
  issue.value = undefined;
  expiredCursor.value = false;
  loadingMore.value = append;
  try {
    for (let index = 0; index < depth; index++) {
      const next = await feedApi.list(selected, cursor, signal, filteredAuthor);
      signal.throwIfAborted();
      if (!expectsViewer(viewer, next.viewer_id)) {
        return;
      }
      cursor = next.next_cursor ?? undefined;
      if (cursor && visited.has(cursor)) {
        issue.value = 502;
        return;
      }
      for (const item of next.items) {
        items.set(item.kind + ':' + item.id, item);
      }
      page.value = { ...next, items: [...items.values()] };
      writeListDepth(path, key, ++pages);
      if (!cursor) {
        break;
      }
      visited.add(cursor);
    }
  }
  catch (error) {
    if (!signal.aborted) {
      if (error instanceof IdentityResponseError && error.status === 401 && error.code === 'SESSION_REQUIRED') {
        page.value = undefined;
      }
      else {
        issue.value = readFailureStatus(error);
        expiredCursor.value = append && error instanceof IdentityResponseError && error.status === 400 && error.code === 'INVALID_REQUEST';
      }
    }
  }
  finally {
    if (!signal.aborted) {
      loading.value = false;
      loadingMore.value = false;
    }
  }
}

function expectsViewer(viewer: string, responseViewer: string) {
  if (responseViewer === viewer && member.value?.id === viewer) {
    return true;
  }
  page.value = undefined;
  stories.value = [];
  notice.value = t('tripDrafts.accountChanged');
  window.location.reload();
  return false;
}

function visibleStories(items: readonly FeedStoryGroup[]) {
  const now = Date.now();
  return items.map(group => ({
    ...group,
    frames: group.frames.filter(frame => !deletedStories.has(frame.id) && Date.parse(frame.expires_at) > now)
      .map(frame => seenStory.has(frame.id) ? { ...frame, seen: true } : frame),
  })).filter(group => group.frames.length);
}

async function switchAudience(viewer: string, selected: FeedAudience) {
  request?.abort();
  storyRequest?.abort();
  const controller = new AbortController();
  const { signal } = controller;
  request = controller;
  storyRequest = controller;
  switching.value = true;
  loadingMore.value = false;
  const path = route.fullPath;
  const [posts, frames] = await Promise.allSettled([
    feedApi.list(selected, undefined, signal),
    feedApi.listStories(selected, signal),
  ]);
  if (signal.aborted) {
    return;
  }
  if ((posts.status === 'fulfilled' && !expectsViewer(viewer, posts.value.viewer_id))
    || (frames.status === 'fulfilled' && !expectsViewer(viewer, frames.value.viewer_id))) {
    return;
  }
  page.value = posts.status === 'fulfilled' ? posts.value : undefined;
  stories.value = frames.status === 'fulfilled' ? visibleStories(frames.value.items) : [];
  storiesIssue.value = frames.status === 'rejected';
  storiesLoading.value = false;
  issue.value = posts.status === 'rejected' ? readFailureStatus(posts.reason) : undefined;
  expiredCursor.value = false;
  displayedAudience.value = selected;
  pages = posts.status === 'fulfilled' ? 1 : 0;
  if (pages) {
    writeListDepth(path, viewer, pages);
  }
  panel.value?.scrollTo({ top: 0 });
  switching.value = false;
}

function trimExpiredStories() {
  const now = Date.now();
  const result = stories.value.map(group => ({
    ...group,
    frames: group.frames.filter(frame => Date.parse(frame.expires_at) > now),
  })).filter(group => group.frames.length);
  stories.value = result;
}

watch(stories, () => {
  clearTimeout(storyExpiry);
  const expiry = Math.min(...stories.value.flatMap(group => group.frames.map(frame => Date.parse(frame.expires_at))));
  if (Number.isFinite(expiry)) {
    storyExpiry = setTimeout(trimExpiredStories, Math.max(0, expiry - Date.now()));
  }
});

async function loadStories(clear = false) {
  storyRequest?.abort();
  if (clear) {
    stories.value = [];
    storiesIssue.value = false;
  }
  const viewer = member.value?.id;
  if (!viewer || props.embedded || author.value || document.hidden) {
    return;
  }
  const controller = new AbortController();
  storyRequest = controller;
  storiesLoading.value = true;
  storiesIssue.value = false;
  try {
    const result = await feedApi.listStories(audience.value, controller.signal);
    controller.signal.throwIfAborted();
    if (expectsViewer(viewer, result.viewer_id)) {
      stories.value = visibleStories(result.items);
    }
  }
  catch {
    if (!controller.signal.aborted) {
      storiesIssue.value = true;
    }
  }
  finally {
    if (!controller.signal.aborted) {
      storiesLoading.value = false;
    }
  }
}

async function recordStory(id: string) {
  if (seenStory.has(id) || pendingStory.has(id)) {
    return;
  }
  const viewer = member.value?.id;
  pendingStory.add(id);
  try {
    await feedApi.markStorySeen(id);
    if (member.value?.id === viewer) {
      seenStory.add(id);
      stories.value = stories.value.map(group => ({
        ...group,
        frames: group.frames.map(frame => frame.id === id ? { ...frame, seen: true } : frame),
      }));
    }
  }
  catch {
    return;
  }
  finally {
    pendingStory.delete(id);
  }
}

async function removeStory(id: string) {
  if (deletingStory.value) {
    return;
  }
  const viewer = member.value?.id;
  deletingStory.value = true;
  storyDeleteIssue.value = false;
  try {
    await feedApi.deleteStory(id);
    if (member.value?.id !== viewer) {
      return;
    }
    deletedStories.add(id);
    stories.value = stories.value.map(group => ({
      ...group,
      frames: group.frames.filter(frame => frame.id !== id),
    })).filter(group => group.frames.length);
  }
  catch {
    storyDeleteIssue.value = true;
  }
  finally {
    deletingStory.value = false;
  }
}

function openComposer(mode: 'post' | 'story', draft?: FeedPost) {
  if (switching.value) {
    return;
  }
  operationStatus.value = '';
  composerMode.value = mode;
  editDraft.value = draft;
  composerOpen.value = true;
}

async function storyPublished(visibility: FeedAudience) {
  operationStatus.value = t('workspace.feed.stories.created');
  if (audience.value === 'world' && visibility === 'friends') {
    selection.value = 'friends';
  }
  else {
    await loadStories();
  }
}

function cancelAppend() {
  if (loadingMore.value) {
    request?.abort();
    loadingMore.value = false;
  }
}

function removePost(id: string) {
  cancelAppend();
  if (page.value) {
    page.value = { ...page.value, items: page.value.items.filter(item => item.kind !== 'post' || item.id !== id) };
  }
}

function savePost(post: FeedPost, editing: boolean) {
  cancelAppend();
  operationStatus.value = t(editing ? 'workspace.feed.compose.updated' : 'workspace.feed.compose.created');
  if (editing && page.value) {
    if (audience.value === 'world' && post.audience === 'friends') {
      removePost(post.id);
    }
    else {
      page.value = { ...page.value, items: page.value.items.map(item => item.kind === 'post' && item.id === post.id ? post : item) };
    }
    return;
  }
  panel.value?.scrollTo({ top: 0 });
  if (audience.value === 'world') {
    selection.value = 'friends';
  }
  else if (page.value?.viewer_id === post.organizer.id) {
    page.value = { ...page.value, items: [post, ...page.value.items.filter(item => item.kind !== 'post' || item.id !== post.id)] };
  }
  else {
    void load();
  }
}

function visibilityChanged() {
  if (!document.hidden) {
    if (!request || (!page.value && !issue.value && !loadingMore.value)) {
      void load();
    }
    trimExpiredStories();
    if (!storyRequest) {
      void loadStories();
    }
  }
}

function viewportChanged() {
  wide.value = media?.matches ?? false;
}

onMounted(() => {
  watch([audience, author, () => member.value?.id], ([selected, filteredAuthor, viewer], previous) => {
    const [previousAudience, previousAuthor, previousViewer] = previous;
    if (previousViewer && previousViewer !== viewer) {
      composerOpen.value = false;
      editDraft.value = undefined;
      seenStory.clear();
      deletedStories.clear();
    }
    if (viewer && viewer === previousViewer && !filteredAuthor && !previousAuthor && selected !== previousAudience && page.value && !loading.value) {
      void switchAudience(viewer, selected);
      return;
    }
    reset();
    void load();
    void loadStories(true);
  }, { immediate: true, flush: 'sync' });
  document.addEventListener('visibilitychange', visibilityChanged);
  media = window.matchMedia('(min-width: 1050px)');
  viewportChanged();
  media.addEventListener('change', viewportChanged);
  if (feedContent.value && typeof ResizeObserver !== 'undefined') {
    geometry = new ResizeObserver(([entry]) => {
      if (entry) {
        const inset = parseFloat(getComputedStyle(entry.target).getPropertyValue('--feed-card-gutter'));
        const width = entry.contentRect.width - 2 * (inset + 1);
        frameRatio.value = Math.max(1.5, width / 420);
      }
    });
    geometry.observe(feedContent.value);
  }
});
onBeforeUnmount(() => {
  request?.abort();
  storyRequest?.abort();
  clearTimeout(storyExpiry);
  geometry?.disconnect();
  media?.removeEventListener('change', viewportChanged);
  document.removeEventListener('visibilitychange', visibilityChanged);
});
</script>

<template>
  <component :is="embedded ? 'div' : WorkspacePage" class="feed-workspace" :data-scroll-pending="loading || switching || undefined">
    <section
      :aria-label="t(embedded ? authorId ? 'feedPeople.blog' : 'workspace.feed.myPosts' : 'workspace.feed.title')"
      class="workspace-feed"
      :class="{ 'feed-appear': !embedded }"
      :data-author="Boolean(author) || undefined"
      :data-embedded="embedded || undefined"
    >
      <header v-if="!embedded" class="feed-toolbar">
        <template v-if="author">
          <UiBackLink class="feed-back" :to="backTo">
            <PhArrowLeft aria-hidden="true" /> {{ t('workspace.feed.backToProfile') }}
          </UiBackLink>
          <h1 class="feed-author-title">{{ t(author === member?.id ? 'workspace.feed.myPosts' : 'workspace.feed.travelerPosts') }}</h1>
        </template>
        <template v-else>
          <div class="feed-toolbar-actions">
            <NuxtLink class="feed-people-link tk-button" :to="peopleTarget">
              <PhUsers aria-hidden="true" /> {{ t('workspace.feed.peopleLabel') }}
            </NuxtLink>
            <UiButton
              class="feed-compose-button"
              :disabled="switching"
              variant="primary"
              @click="openComposer('post')"
            >
              <template #leading><PhPencilSimple aria-hidden="true" /></template>
              <span class="feed-compose-desktop">{{ t('workspace.feed.compose.action') }}</span>
              <span class="feed-compose-mobile">{{ t('workspace.feed.compose.short') }}</span>
            </UiButton>
          </div>
          <UiSegmented
            v-model="selection"
            class="feed-audience"
            :data-switching="switching || undefined"
            :label="t('workspace.feed.audience')"
            :options="options"
          >
            <template #suffix="{ value }">
              <component :is="value === 'world' ? PhGlobeHemisphereWest : PhUsers" aria-hidden="true" />
            </template>
          </UiSegmented>
          <FeedPeoplePanel v-if="wide" class="feed-people-panel" />
        </template>
      </header>
      <span v-if="loading || switching" class="tk-sr-only" role="status">{{ t('workspace.feed.loading') }}</span>
      <div
        ref="feedContent"
        :aria-busy="loading || switching || undefined"
        class="feed-content"
        :inert="switching || undefined"
      >
        <FeedStories
          v-if="!embedded && !author"
          :delete-failed="storyDeleteIssue"
          :deleting="deletingStory"
          :failed="storiesIssue"
          :groups="stories"
          :loading="storiesLoading && !stories.length"
          :return-to="route.fullPath"
          :viewer-id="member?.id"
          @closed="storyDeleteIssue = false"
          @create="openComposer('story')"
          @remove="removeStory"
          @retry="loadStories()"
          @seen="recordStory"
        />
        <span class="tk-sr-only" role="status">{{ operationStatus }}</span>
        <template v-if="loading">
          <ol aria-hidden="true" class="feed-list">
            <li v-for="position in 2" :key="position" class="feed-skeleton">
              <div class="feed-skeleton-head">
                <UiSkeleton class="feed-skeleton-avatar" />
                <div><UiSkeleton /><UiSkeleton /></div>
              </div>
              <UiSkeleton class="feed-skeleton-cover" />
              <UiSkeleton class="feed-skeleton-title" />
              <UiSkeleton class="feed-skeleton-facts" />
              <div class="feed-skeleton-controls"><UiSkeleton /><UiSkeleton /><UiSkeleton /></div>
            </li>
          </ol>
        </template>
        <template v-else>
          <ul v-if="page?.items.length" class="feed-list">
            <li v-for="(publication, index) in page.items" :key="publication.kind + ':' + publication.id" :data-scroll-anchor="publication.id">
              <FeedPublicationCard
                :eager="index === 0"
                :publication="publication"
                :return-to="returnTo"
                :viewer-id="page.viewer_id"
                @edit="openComposer('post', $event)"
                @removed="removePost"
              />
            </li>
          </ul>
          <UiEmptyState
            v-if="page && !page.items.length && !page.next_cursor && !issue"
            class="feed-empty"
            :description="t(embedded && !authorId ? 'workspace.feed.emptyOwn' : author ? 'workspace.feed.emptyAuthor' : displayedAudience === 'friends' ? 'workspace.feed.emptyFriends' : 'workspace.feed.emptyWorld')"
            illustration="feed"
            role="status"
            :size="embedded ? 'compact' : 'page'"
            :title="t('workspace.feed.empty')"
          >
            <UiButton v-if="!embedded && !author && audience === 'friends'" @click="selection = 'world'">{{ t('workspace.feed.openWorld') }}</UiButton>
          </UiEmptyState>
          <SystemErrorState
            v-if="issue"
            :class="{ 'feed-error': !page?.items.length }"
            compact
            :status-code="issue"
            :title="t(page?.items.length ? 'workspace.feed.moreError' : 'workspace.feed.loadError')"
          >
            <UiButton variant="primary" @click="load(Boolean(page?.next_cursor) && !expiredCursor)">{{ t('catalog.retry') }}</UiButton>
          </SystemErrorState>
          <UiScrollPagination
            v-else-if="page?.next_cursor"
            :cursor="page.next_cursor"
            :loading="loadingMore"
            :root="embedded ? undefined : panel"
            @more="load(true)"
          />
        </template>
      </div>
    </section>
    <FeedComposer
      v-model="composerOpen"
      :draft="editDraft"
      :mode="composerMode"
      :preview-ratio="frameRatio"
      @post="savePost"
      @stories="storyPublished"
    />
  </component>
</template>

<style scoped>
.workspace-feed { --feed-card-gutter: var(--tk-space-4); display: grid; grid-template-areas: "toolbar" "content"; grid-template-columns: minmax(0, 1fr); align-content: start; gap: var(--tk-space-3); max-inline-size: 48rem; min-block-size: 100%; margin-inline: auto; padding: var(--tk-space-4); }
.feed-toolbar { display: grid; grid-area: toolbar; min-inline-size: 0; gap: var(--tk-space-3); }
.feed-toolbar :deep(.tk-segmented) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.feed-toolbar :deep(.tk-segment > span) { display: flex; align-items: center; justify-content: center; gap: var(--tk-space-2); padding-inline: var(--tk-space-2); }
.feed-audience { position: relative; }
.feed-audience[data-switching]::after { position: absolute; inset: auto 45% 0; block-size: 2px; border-radius: 2px; background: var(--tk-accent); pointer-events: none; content: ""; }
@media (prefers-reduced-motion: no-preference) {
  .feed-audience[data-switching]::after { animation: feed-wait-indicator 180ms ease-out 180ms both; }
  @keyframes feed-wait-indicator { from { opacity: 0; } to { opacity: .65; } }
}
.feed-toolbar :deep(.tk-segment svg) { order: -1; flex: none; font-size: 1rem; }
.feed-toolbar-actions { display: flex; align-items: center; justify-content: space-between; gap: var(--tk-space-2); }
.feed-people-link, .feed-back { display: inline-flex; align-items: center; justify-content: center; gap: var(--tk-space-2); min-block-size: var(--tk-target); text-decoration: none; }
.feed-people-link { padding-inline: var(--tk-space-3); }
.feed-toolbar-actions .feed-compose-button { inline-size: auto; }
.feed-back { justify-self: start; color: var(--tk-accent); font-size: var(--tk-text-sm); font-weight: 650; }
.feed-back:hover { text-decoration: underline; }
.feed-author-title { margin: 0 0 var(--tk-space-2); font-size: var(--tk-text-lg); }
.feed-people-panel, .feed-compose-mobile { display: none; }
.feed-content { display: grid; grid-area: content; min-inline-size: 0; gap: var(--tk-space-3); }
.feed-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--tk-space-3); margin: 0; padding: 0; list-style: none; }
.feed-skeleton { display: grid; gap: var(--tk-space-3); padding: var(--feed-card-gutter); border: 1px solid var(--tk-line); border-radius: var(--tk-radius-panel); background: var(--tk-surface); }
.feed-skeleton-head { display: flex; align-items: center; gap: var(--tk-space-2); }
.feed-skeleton-head > div { display: grid; inline-size: min(65%, 13rem); gap: var(--tk-space-1); }
.feed-skeleton-head > div > :last-child { inline-size: 72%; }
.feed-skeleton-avatar { flex: 0 0 2.5rem; block-size: 2.5rem; border-radius: 50%; }
.feed-skeleton-cover { block-size: auto; max-block-size: 420px; aspect-ratio: 3 / 2; border-radius: var(--tk-radius); }
.feed-skeleton-title { inline-size: 50%; block-size: 1.4rem; }
.feed-skeleton-facts { inline-size: 65%; }
.feed-skeleton-controls { display: flex; align-items: center; gap: var(--tk-space-3); min-block-size: 2rem; }
.feed-skeleton-controls > * { inline-size: 4rem; }
.feed-skeleton-controls > :last-child { inline-size: 2rem; margin-inline-start: auto; }
.feed-empty { min-block-size: min(55dvh, 25rem); }
.feed-error.system-state--compact { max-inline-size: none; }
@media (min-width: 1050px) {
  .workspace-feed:not([data-author]) { grid-template-areas: "content toolbar"; grid-template-columns: minmax(0, 1fr) minmax(13rem, 18.25rem); align-items: start; column-gap: var(--tk-space-5); max-inline-size: 69rem; padding: var(--tk-space-5); }
  .workspace-feed:not([data-author]) .feed-toolbar { position: sticky; inset-block-start: var(--tk-space-5); }
  .feed-audience { grid-row: 1; }
  .feed-people-panel { display: grid; }
  .feed-people-link { display: none; }
  .feed-toolbar-actions .feed-compose-button { inline-size: 100%; }
}
@media (max-width: 700px) {
  .workspace-feed { --feed-card-gutter: var(--tk-space-3); padding: var(--tk-space-3); }
  .feed-compose-desktop { display: none; }
  .feed-compose-mobile { display: inline; }
  .feed-skeleton { gap: var(--tk-space-2); border-radius: var(--tk-radius); }
}
.workspace-feed[data-embedded] { grid-template-areas: "content"; min-block-size: 0; padding: 0; }
.workspace-feed[data-embedded] .feed-empty { min-block-size: 0; }
</style>
