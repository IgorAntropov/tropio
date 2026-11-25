<script setup lang="ts">
import type {
  FriendRequestAction,
  FriendsKind,
} from '@fsd/shared/api';
import { workspaceMemberKey } from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiAvatar,
  UiBackLink,
  UiButton,
  UiScrollPagination,
  UiSegmented,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page/index';
import { useFriendsRequests } from '../model/use-friends-requests';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const viewer = computed(() => member.value?.id);
const tabs: readonly FriendsKind[] = ['friends', 'incoming', 'sent'];
const actions: Record<FriendsKind, FriendRequestAction[]> = { friends: [], incoming: ['accept', 'decline'], sent: ['revoke'] };
const tab = computed(() => {
  const value = route.query.tab;
  return value === 'incoming' || value === 'sent' ? value : 'friends';
});
const selected = computed({
  get: () => tab.value as string,
  set: (value: string) => {
    if (value !== tab.value) {
      void router.replace({ query: value === 'friends' ? {} : { tab: value } });
    }
  },
});
const options = computed(() => tabs.map(value => ({ value, label: t('friendships.tabs.' + value) })));
const content = useTemplateRef('content');
const scrollPanel = computed(() => content.value?.closest<HTMLElement>('.workspace-page-panel'));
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
  <WorkspacePage>
    <section
      ref="content"
      aria-labelledby="friends-title"
      class="friends-requests workspace-page-body"
      :data-scroll-pending="loading || undefined"
      data-scroll-region="friends-requests"
    >
      <UiBackLink class="friends-back tk-button tk-button-text" to="/profile">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m10 5-7 7 7 7M3 12h18" /></svg>
        {{ t('friendships.back') }}
      </UiBackLink>
      <h1 id="friends-title" class="workspace-page-title">{{ t('friendships.title') }}</h1>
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
              <UiAvatar aria-hidden="true" :name="row.user.display_name" :src="row.user.avatar?.url" />
              <strong class="friends-name">{{ row.user.display_name }}</strong>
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
            <UiSkeleton class="friends-avatar-skeleton" />
            <UiSkeleton class="friends-name-skeleton" />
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
          :root="scrollPanel"
          @more="state.load(true)"
        />
        <div v-if="feedback" class="friends-feedback">
          <UiStatus :tone="feedback.tone">{{ t(feedback.message) }}</UiStatus>
        </div>
      </div>
    </section>
  </WorkspacePage>
</template>

<style scoped>
.friends-requests { inline-size: min(100%, 58rem); margin-inline: auto; }
.friends-back { display: inline-flex; margin-block-end: var(--tk-space-2); padding-inline: 0; text-decoration: none; }
.friends-back svg { inline-size: 1rem; fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.75; }
.friends-tabs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin-block: var(--tk-space-4) var(--tk-space-2); border-radius: var(--tk-radius); background: var(--tk-raised); }
.friends-tabs :deep(.tk-segment > span) { display: flex; justify-content: center; align-items: center; gap: var(--tk-space-1); padding-inline: var(--tk-space-1); border: 1px solid transparent; border-radius: var(--tk-radius); font-size: var(--tk-text-sm); }
.friends-tabs :deep(.tk-segment > input:checked + span) { border-color: var(--tk-line); background: var(--tk-surface); color: var(--tk-accent); }
.friends-count, .friends-count-skeleton { flex: none; min-inline-size: 1.2rem; block-size: 1.2rem; border-radius: 100vmax; }
.friends-count { display: inline-grid; place-items: center; padding-inline: .2em; background: var(--tk-selected); color: var(--tk-accent); font-size: .75em; font-variant-numeric: tabular-nums; }
.friends-list { margin: 0; padding: 0; list-style: none; }
.friends-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: var(--tk-space-2) var(--tk-space-3); padding-block: var(--tk-space-3); }
.friends-row + .friends-row, .friends-feedback { border-block-start: 1px solid var(--tk-line); }
.friends-row :deep(.tk-avatar), .friends-avatar-skeleton { inline-size: 2.75rem; block-size: 2.75rem; border-radius: 50%; }
.friends-name { overflow-wrap: anywhere; }
.friends-actions { display: flex; flex-wrap: wrap; gap: var(--tk-space-2); }
.friends-actions > :deep(.tk-ui-button) { flex: 0 1 max-content; }
.friends-name-skeleton { inline-size: min(9rem, 90%); }
.friends-action-skeleton { inline-size: 5.5rem; block-size: var(--tk-target); }
.friends-error p { margin: 0; color: var(--tk-muted); }
.friends-error, .friends-feedback { padding-block: var(--tk-space-3); }
.friends-error { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-2); }
@media (max-width: 520px) {
  .friends-row { grid-template-columns: auto minmax(0, 1fr); }
  .friends-actions { grid-column: 2; }
  .friends-actions > .tk-button { padding-inline: var(--tk-space-2); }
  .friends-tabs :deep(.tk-segment > span) { font-size: clamp(.72rem, 3vw, var(--tk-text-sm)); }
}
</style>
