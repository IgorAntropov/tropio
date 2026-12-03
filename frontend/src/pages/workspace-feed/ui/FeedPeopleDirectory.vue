<script setup lang="ts">
import {
  PhClock,
  PhUserCheck,
  PhUserPlus,
} from '@phosphor-icons/vue';
import {
  TravelerRating,
  useAccountSessionRecovery,
} from '@fsd/entities/traveler';
import {
  feedApi,
  friendshipApi,
  identityApi,
  IdentityResponseError,
} from '@fsd/shared/api';
import type { FeedPeoplePage } from '@fsd/shared/api';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import {
  UiAvatar,
  UiButton,
  UiSearchField,
  UiSegmented,
  UiSelect,
  UiSkeleton,
} from '@fsd/shared/ui/kit';

const props = defineProps<{ compact?: boolean }>();
const { t } = useI18n();
const route = useRoute();
const recover = useAccountSessionRecovery();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const search = ref('');
const selected = ref('all');
const options = computed(() => ['all', 'friends'].map(value => ({ value, label: t('feedPeople.' + value) })));
const sort = ref<readonly string[]>(['recent']);
const ratingSort = computed(() => sort.value[0] === 'rating');
const sortOptions = computed(() => [
  { value: 'recent', label: t('feedPeople.sortRecent') },
  { value: 'rating', label: t('feedPeople.sortRating') },
]);
const people = shallowRef<FeedPeoplePage['items']>([]);
const cursor = ref<string>();
const issue = ref('');
const pending = ref(true);
const sending = reactive(new Set<string>());
const sendErrors = reactive(new Set<string>());
const sendKeys = new Map<string, string>();
let loadRequest: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const sendRequests = new Set<AbortController>();

async function read(more = false) {
  const viewerId = member.value?.id;
  if (!viewerId) {
    return;
  }
  loadRequest?.abort();
  const request = new AbortController();
  loadRequest = request;
  const { signal } = request;
  const sortBy = !props.compact && ratingSort.value ? 'rating' : undefined;
  pending.value = true;
  issue.value = '';
  try {
    const page = await feedApi.people({
      kind: selected.value === 'friends' ? 'friends' : 'all',
      q: search.value.trim(),
      cursor: more ? cursor.value : undefined,
      sort: sortBy,
      limit: props.compact ? 3 : undefined,
    }, signal);
    signal.throwIfAborted();
    if (page.viewer_id !== viewerId || member.value?.id !== viewerId) {
      recover();
      return;
    }
    cursor.value = page.next_cursor ?? undefined;
    const items = new Map((more ? people.value : []).map(row => [row.user.id, row]));
    for (const row of page.items) {
      items.set(row.user.id, row);
    }
    people.value = [...items.values()];
  }
  catch (error) {
    if (!signal.aborted) {
      if (error instanceof IdentityResponseError && error.code === 'SESSION_REQUIRED') {
        recover();
      }
      else if (more && sortBy === 'rating' && error instanceof IdentityResponseError && error.code === 'FEED_PEOPLE_ORDER_CHANGED') {
        reset();
        await read();
      }
      else {
        issue.value = t('feedPeople.error');
      }
    }
  }
  finally {
    if (loadRequest === request) {
      pending.value = false;
    }
  }
}

function reset() {
  clearTimeout(timer);
  loadRequest?.abort();
  loadRequest = undefined;
  pending.value = true;
  people.value = [];
  cursor.value = undefined;
  issue.value = '';
}

async function send(userId: string) {
  const viewerId = member.value?.id;
  if (!viewerId || sending.has(userId)) {
    return;
  }
  const request = new AbortController();
  const { signal } = request;
  sendRequests.add(request);
  sendErrors.delete(userId);
  sending.add(userId);
  try {
    const member = await identityApi.me(signal);
    if (member.id !== viewerId) {
      recover();
      return;
    }
    const key = sendKeys.get(userId) ?? crypto.randomUUID();
    sendKeys.set(userId, key);
    const result = await friendshipApi.send(userId, member.csrf_token, key, signal);
    signal.throwIfAborted();
    if (result.viewer_id !== viewerId) {
      recover();
      return;
    }
    sendKeys.delete(userId);
    people.value = people.value.map(row => row.user.id === userId ? { ...row, state: result.state } : row);
  }
  catch (error) {
    if (!signal.aborted) {
      if (error instanceof IdentityResponseError && error.code === 'SESSION_REQUIRED') {
        recover();
      }
      else {
        sendErrors.add(userId);
      }
    }
  }
  finally {
    sending.delete(userId);
    sendRequests.delete(request);
  }
}

onMounted(() => {
  watch(search, () => {
    reset();
    timer = setTimeout(() => void read(), 200);
  });
  watch([selected, ratingSort], () => {
    reset();
    void read();
  });
  watch(() => member.value?.id, (id) => {
    sendRequests.forEach(request => request.abort());
    sendKeys.clear();
    reset();
    if (id) {
      void read();
    }
  }, { immediate: true });
});
onBeforeUnmount(() => {
  clearTimeout(timer);
  loadRequest?.abort();
  sendRequests.forEach(request => request.abort());
});
</script>

<template>
  <div class="feed-people-directory">
    <UiSearchField v-model="search" :label="t('feedPeople.search')" :maxlength="100" />
    <UiSegmented
      v-if="!compact"
      v-model="selected"
      :label="t('feedPeople.title')"
      :options="options"
    />
    <strong v-else-if="!search.trim()" class="feed-people-heading">{{ t('feedPeople.recent') }}</strong>
    <UiSelect
      v-if="!compact"
      v-model="sort"
      class="feed-people-sort"
      :label="t('feedPeople.sort')"
      :options="sortOptions"
    />
    <template v-if="pending && !people.length">
      <span class="tk-sr-only" role="status">{{ t('feedPeople.loading') }}</span>
      <ul aria-hidden="true" class="feed-people-list feed-people-skeleton">
        <li v-for="item in compact ? 3 : 5" :key="item">
          <div class="feed-person">
            <UiSkeleton class="feed-person-placeholder-avatar" />
            <div class="feed-person-name">
              <UiSkeleton />
              <UiSkeleton />
            </div>
          </div>
          <UiSkeleton class="feed-person-placeholder-action" />
        </li>
      </ul>
    </template>
    <ul v-if="people.length" class="feed-people-list">
      <li v-for="{ user, rating, state, presence } in people" :key="user.id">
        <NuxtLink class="feed-person" :prefetch="false" :to="{ path: '/organizers/' + user.id, query: { returnTo: route.fullPath } }">
          <UiAvatar :name="user.display_name" :presence="presence" :src="user.avatar?.url" />
          <div class="feed-person-name">
            <strong>{{ user.display_name }}</strong>
            <TravelerRating compact :hide-votes="compact" :rating="rating" />
          </div>
        </NuxtLink>
        <UiButton
          v-if="state === 'none'"
          :aria-label="t('feedPeople.add', { name: user.display_name })"
          class="feed-person-action"
          :disabled="sending.has(user.id)"
          icon-only
          :title="t('feedPeople.add', { name: user.display_name })"
          @click="send(user.id)"
        ><PhUserPlus aria-hidden="true" /></UiButton>
        <NuxtLink
          v-else
          :aria-label="t('feedPeople.' + (state === 'friends' ? 'confirmed' : state))"
          class="tk-button tk-button-icon feed-person-state"
          :title="t('feedPeople.' + (state === 'friends' ? 'confirmed' : state))"
          :to="{ path: '/profile', query: { section: 'friends', tab: state } }"
        >
          <component :is="state === 'friends' ? PhUserCheck : PhClock" aria-hidden="true" />
        </NuxtLink>
        <p v-if="sendErrors.has(user.id)" class="feed-people-error" role="alert">{{ t('feedPeople.sendError') }}</p>
      </li>
    </ul>
    <p v-if="!people.length && !pending && !issue" class="tk-muted feed-people-status" role="status">{{ t('feedPeople.empty') }}</p>
    <p v-if="issue" class="feed-people-error" role="alert">{{ issue }}</p>
    <UiButton v-if="issue" :disabled="pending" @click="read(!!cursor)">{{ t('catalog.retry') }}</UiButton>
    <UiButton v-else-if="cursor && !compact" :disabled="pending" @click="read(true)">{{ t('feedPeople.more') }}</UiButton>
  </div>
</template>

<style scoped>
.feed-people-directory { display: grid; gap: var(--tk-space-2); min-inline-size: 0; }
.feed-people-directory :deep(.tk-segmented) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); margin-block-end: var(--tk-space-2); }
.feed-people-sort { inline-size: min(100%, 19rem); }
.feed-people-heading { margin-block-start: var(--tk-space-1); font-size: var(--tk-text-sm); }
.feed-people-list { margin: 0; padding: 0; list-style: none; }
.feed-people-list li { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--tk-space-2); padding-block: var(--tk-space-2); }
.feed-people-list li + li { border-block-start: 1px solid var(--tk-line); }
.feed-person { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: var(--tk-space-2); color: var(--tk-ink); text-decoration: none; }
.feed-person:hover strong { color: var(--tk-accent); text-decoration: underline; text-underline-offset: .18em; }
.feed-person-name { display: grid; gap: var(--tk-space-1); min-inline-size: 0; }
.feed-person-name strong { font-size: var(--tk-text-sm); overflow-wrap: anywhere; }
.feed-person-state, .feed-person-action { inline-size: var(--tk-target); min-inline-size: var(--tk-target); padding-inline: 0; text-decoration: none; }
.feed-person-state { color: var(--tk-accent); background: var(--tk-raised); }
.feed-person-name :deep(.traveler-rating) { font-size: var(--tk-text-xs); gap: .3rem; }
.feed-person-name :deep(.traveler-rating-mark) { inline-size: .7rem; }
.feed-people-error { grid-column: 1 / -1; margin: 0; color: var(--tk-danger); font-size: var(--tk-text-sm); }
.feed-people-status { margin: 0; }
.feed-person-placeholder-avatar, .feed-person-placeholder-action { inline-size: var(--tk-target); block-size: var(--tk-target); }
.feed-person-placeholder-avatar { border-radius: 50%; }
.feed-people-skeleton .feed-person-name > :first-child { inline-size: min(65%, 9rem); }
.feed-people-skeleton .feed-person-name > :last-child { inline-size: min(48%, 6rem); block-size: .75rem; }
@media (max-width: 639px) {
  .feed-people-sort { inline-size: 100%; }
}
</style>
