<script setup lang="ts">
import { TravelerRating } from '@fsd/entities/traveler';
import type {
  FriendRequestAction,
  FriendsKind,
} from '@fsd/shared/api';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiAvatar,
  UiButton,
  UiScrollPagination,
  UiSegmented,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import { useFriendsRequests } from '../model/use-friends-requests';

const { t } = useI18n();
const router = useRouter();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const viewer = computed(() => member.value?.id);
const tabs: readonly FriendsKind[] = ['friends', 'incoming', 'sent'];
const actions: Record<FriendsKind, FriendRequestAction[]> = { friends: [], incoming: ['accept', 'decline'], sent: ['revoke'] };
const tab = defineModel<FriendsKind>({ required: true });
const returnTo = computed(() => router.resolve({
  path: '/profile',
  query: { section: 'friends', tab: tab.value === 'friends' ? undefined : tab.value },
}).fullPath);
const selected = computed<string>({
  get: () => tab.value,
  set: (value: string) => {
    if (value === 'friends' || value === 'incoming' || value === 'sent') {
      tab.value = value;
    }
  },
});
const options = computed(() => tabs.map(value => ({ value, label: t('friendships.tabs.' + value) })));
const content = useTemplateRef('content');
const state = useFriendsRequests(viewer, tab);
const { page, count, loading, loadingMore, listError, countError, feedback, pending } = state;

async function respond(event: MouseEvent, id: string, action: FriendRequestAction) {
  const row = (event.currentTarget as HTMLButtonElement).closest('li');
  const focused = row?.contains(document.activeElement);
  const nextRow = row?.nextElementSibling ?? row?.previousElementSibling;
  const current = tab.value;
  const removed = await state.respond(id, action);
  await nextTick();
  if (removed && focused && current === tab.value && document.activeElement === document.body) {
    const target = nextRow?.querySelector<HTMLElement>('button:not(:disabled)')
      ?? content.value?.querySelector<HTMLElement>('input[type="radio"]:checked');
    target?.focus({ preventScroll: true });
  }
}
</script>

<template>
  <div
    ref="content"
    class="friends-panel"
    :data-scroll-pending="loading || undefined"
  >
    <UiSegmented
      v-model="selected"
      class="friends-tabs"
      :label="t('friendships.listTabs')"
      :options="options"
    >
      <template #suffix="{ value }">
        <template v-if="value === 'incoming'">
          <span v-if="count" class="friends-count">{{ count }}</span>
          <UiSkeleton v-else-if="count === undefined && !countError" class="friends-count-skeleton" />
        </template>
      </template>
    </UiSegmented>
    <p v-if="count === undefined && !countError" class="tk-sr-only" role="status">{{ t('friendships.loadingCount') }}</p>
    <div v-if="countError" class="friends-error">
      <p role="status">{{ t('friendships.errors.count') }}</p>
      <UiButton @click="state.loadCount()">{{ t('identity.retry') }}</UiButton>
    </div>
    <div :aria-label="t('friendships.tabs.' + tab)" role="region">
      <template v-if="page?.items.length">
        <ul class="friends-list">
          <li
            v-for="row in page.items"
            :key="row.user.id"
            class="friends-row"
            :data-scroll-anchor="row.user.id"
          >
            <NuxtLink
              class="friends-person"
              :prefetch="false"
              :to="{ path: '/organizers/' + row.user.id, query: { returnTo } }"
            >
              <UiAvatar
                aria-hidden="true"
                :name="row.user.display_name"
                :presence="row.user.presence"
                :src="row.user.avatar?.url"
              />
              <div class="friends-person-details">
                <strong class="friends-name">{{ row.user.display_name }}</strong>
                <TravelerRating
                  v-if="row.rating"
                  compact
                  hide-votes
                  :rating="row.rating"
                />
                <span v-if="row.user.presence" class="tk-sr-only">{{ t('profileOverview.presence.' + row.user.presence) }}</span>
              </div>
            </NuxtLink>
            <div
              v-if="row.request_id && actions[tab].length"
              :aria-busy="pending.has(row.request_id)"
              class="friends-actions"
            >
              <UiButton
                v-for="action in actions[tab]"
                :key="action"
                :aria-label="t('friendships.actionFor', { action: t('friendships.action.' + action), name: row.user.display_name })"
                :disabled="pending.has(row.request_id)"
                :variant="action === 'accept' ? 'primary' : 'secondary'"
                @click="respond($event, row.request_id, action)"
              >{{ t('friendships.action.' + action) }}</UiButton>
            </div>
          </li>
        </ul>
      </template>
      <div v-else-if="loading" role="status">
        <p class="tk-sr-only">{{ t('friendships.loading') }}</p>
        <div
          v-for="row in 2"
          :key="row"
          aria-hidden="true"
          class="friends-row"
        >
          <div class="friends-person friends-person-skeleton">
            <UiSkeleton class="friends-avatar-skeleton" />
            <div class="friends-person-details">
              <UiSkeleton class="friends-name-skeleton" />
              <UiSkeleton class="friends-rating-skeleton" />
            </div>
          </div>
          <div v-if="actions[tab].length" class="friends-actions">
            <UiSkeleton v-for="action in actions[tab]" :key="action" class="friends-action-skeleton" />
          </div>
        </div>
      </div>
      <UiEmptyState
        v-else-if="page && !page.next_cursor && !listError"
        :description="t('friendships.empty.' + tab)"
        illustration="people"
        role="status"
      />
      <div v-if="listError" class="friends-error">
        <p role="status">{{ t(page ? 'friendships.errors.more' : 'friendships.errors.list') }}</p>
        <UiButton @click="state.load(!!page)">{{ t('identity.retry') }}</UiButton>
      </div>
      <UiScrollPagination
        v-else-if="page?.next_cursor"
        :cursor="page.next_cursor"
        :loading="loadingMore"
        :paused="loading"
        @more="state.load(true)"
      />
      <div v-if="feedback" class="friends-feedback">
        <UiStatus :tone="feedback.tone">{{ t(feedback.message) }}</UiStatus>
      </div>
    </div>
  </div>
</template>

<style scoped>
.friends-panel { container-type: inline-size; }
.friends-tabs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin-block-end: var(--tk-space-2); border-radius: var(--tk-radius); background: var(--tk-surface); }
.friends-tabs :deep(.tk-segment > span) { display: flex; justify-content: center; align-items: center; gap: var(--tk-space-1); padding-inline: var(--tk-space-1); border: 1px solid transparent; border-radius: var(--tk-radius); font-size: var(--tk-text-sm); }
.friends-tabs :deep(.tk-segment > input:checked + span) { border-color: var(--tk-line); background: var(--tk-selected); color: var(--tk-accent); }
.friends-count, .friends-count-skeleton { flex: none; min-inline-size: 1.2rem; block-size: 1.2rem; border-radius: 100vmax; }
.friends-count { display: inline-grid; place-items: center; padding-inline: .2em; background: var(--tk-selected); color: var(--tk-accent); font-size: .75em; font-variant-numeric: tabular-nums; }
.friends-list { margin: 0; padding: 0; list-style: none; }
.friends-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--tk-space-2) var(--tk-space-3); padding-block: var(--tk-space-3); }
.friends-row + .friends-row, .friends-feedback { border-block-start: 1px solid var(--tk-line); }
.friends-person { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; justify-self: start; gap: var(--tk-space-3); max-inline-size: 100%; color: var(--tk-accent); text-decoration: none; }
.friends-person:focus-visible { border-radius: var(--tk-radius); outline: 2px solid var(--tk-focus); outline-offset: 3px; }
.friends-row :deep(.tk-avatar), .friends-avatar-skeleton { inline-size: 2.75rem; block-size: 2.75rem; border-radius: 50%; }
.friends-person-details { display: grid; gap: var(--tk-space-1); min-inline-size: 0; overflow-wrap: anywhere; }
.friends-person-details :deep(.traveler-rating) { font-size: var(--tk-text-xs); gap: .3rem; }
.friends-person-details :deep(.traveler-rating-mark) { inline-size: .7rem; }
.friends-name { text-decoration: underline; text-underline-offset: .18em; }
.friends-actions { display: flex; flex-wrap: wrap; gap: var(--tk-space-2); }
.friends-actions > :deep(.tk-ui-button) { flex: 0 1 max-content; }
.friends-person-skeleton { inline-size: 100%; }
.friends-name-skeleton { inline-size: min(9rem, 90%); }
.friends-rating-skeleton { inline-size: min(5.5rem, 65%); block-size: .7rem; }
.friends-action-skeleton { inline-size: 5.5rem; block-size: var(--tk-target); }
.friends-error p { margin: 0; color: var(--tk-muted); }
.friends-error, .friends-feedback { padding-block: var(--tk-space-3); }
.friends-error { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-2); }
@container (max-width: 26rem) {
  .friends-row { grid-template-columns: minmax(0, 1fr); }
  .friends-actions { margin-inline-start: calc(2.75rem + var(--tk-space-3)); }
  .friends-actions > .tk-button { padding-inline: var(--tk-space-2); }
  .friends-tabs :deep(.tk-segment > span) { font-size: clamp(.72rem, 3vw, var(--tk-text-sm)); }
}
</style>
