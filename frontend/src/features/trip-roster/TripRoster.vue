<script setup lang="ts">
import { TravelerRating } from '@fsd/entities/traveler';
import {
  canRetryRead,
  editorApi,
  identityApi,
  readFailureStatus,
} from '@fsd/shared/api';
import type { PublicProfileOverview } from '@fsd/shared/api';
import {
  workspaceMemberKey,
  workspaceReloadNoticeKey,
} from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiAvatar,
  UiButton,
  UiDialog,
  UiSegmented,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import TripFriendInvitationDialog from './TripFriendInvitationDialog.vue';
import TripInvitationLinkDialog from './TripInvitationLinkDialog.vue';

type Roster = Awaited<ReturnType<typeof editorApi.getTripRoster>>;
type Entry = Roster['items'][number];
type Action = Parameters<typeof editorApi.updateTripRoster>[2]['action'];
type Rating = PublicProfileOverview['rating'];
const props = withDefaults(defineProps<{ tripId: string; title: string; revision: string; published?: boolean; invitations?: boolean }>(), { invitations: true });
const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const reloadNotice = useState<string | null>(workspaceReloadNoticeKey, () => null);
const roster = shallowRef<Roster>();
const section = ref<HTMLElement>();
const selected = ref(route.hash === '#requests' ? 'pending' : 'joined');
const pending = computed(() => roster.value?.items.filter(item => item.status === 'pending') ?? []);
const joined = computed(() => roster.value?.items.filter(item => item.status === 'joined') ?? []);
const visible = computed(() => selected.value === 'pending' ? pending.value : joined.value);
const ratings = reactive(new Map<string, Rating | null>());
const returnTo = computed(() => router.resolve({
  path: route.path,
  query: route.query,
  hash: selected.value === 'pending' ? '#requests' : '#members',
}).fullPath);
const tabs = computed(() => [
  { value: 'joined', label: t('tripRoster.members', { n: joined.value.length }) },
  { value: 'pending', label: t('tripRoster.requests', { n: pending.value.length }) },
]);
const confirmation = shallowRef<{ entry: Entry; action: 'decline' | 'remove' }>();
const dialogOpen = ref(false);
const invitationOpen = ref(false);
const friendInvitationOpen = ref(false);
const canInviteFriend = ref(false);
const readError = ref<number>();
const message = ref('');
const saving = ref(false);
let current: AbortController | undefined;

function displayName(entry: Entry) {
  return entry.profile?.display_name ?? t('tripRoster.anonymous');
}

watch(visible, async (entries, _, onCleanup) => {
  ratings.clear();
  const controller = new AbortController();
  const { signal } = controller;
  onCleanup(() => controller.abort());
  const users = [...new Set(entries.flatMap(entry => entry.profile ? [entry.profile.id] : []))].values();

  async function readRatings() {
    for (const id of users) {
      if (signal.aborted) {
        return;
      }
      const summary = await $fetch<PublicProfileOverview>('/api/v1/users/' + encodeURIComponent(id) + '/overview', {
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
        cache: 'no-store',
        credentials: 'omit',
        retry: 0,
      }).catch(() => null);
      if (!signal.aborted) {
        ratings.set(id, summary?.rating ?? null);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(4, entries.length) }, readRatings));
});

function sessionChanged() {
  current?.abort();
  roster.value = undefined;
  confirmation.value = undefined;
  dialogOpen.value = false;
  invitationOpen.value = false;
  friendInvitationOpen.value = false;
  canInviteFriend.value = false;
  message.value = '';
  reloadNotice.value = t('tripDrafts.accountChanged');
  window.location.reload();
}

async function readFriendInvitationAccess(viewerId: string, signal: AbortSignal) {
  try {
    const state = await editorApi.getTripInvitationLink(props.tripId, signal);
    signal.throwIfAborted();
    if (state.viewer_id !== viewerId || viewerId !== member.value?.id) {
      sessionChanged();
      return;
    }
    canInviteFriend.value = state.can_create;
  }
  catch (error) {
    if (!signal.aborted && readFailureStatus(error) === 401) {
      sessionChanged();
    }
  }
}

async function read(signal: AbortSignal) {
  const result = await editorApi.getTripRoster(props.tripId, signal);
  const viewer = await identityApi.me(signal);
  signal.throwIfAborted();
  if (result.viewer_id !== viewer.id || viewer.id !== member.value?.id) {
    sessionChanged();
    return;
  }
  roster.value = result;
  readError.value = undefined;
  canInviteFriend.value = false;
  if (result.can_manage && props.published && props.invitations) {
    void readFriendInvitationAccess(result.viewer_id, signal);
  }
}

function failedRead(error: unknown) {
  roster.value = undefined;
  readError.value = readFailureStatus(error);
  if (readError.value === 401) {
    sessionChanged();
  }
}

async function load() {
  current?.abort();
  const { signal } = current = new AbortController();
  roster.value = undefined;
  readError.value = undefined;
  saving.value = false;
  dialogOpen.value = false;
  invitationOpen.value = false;
  friendInvitationOpen.value = false;
  canInviteFriend.value = false;
  message.value = '';
  try {
    await read(signal);
  }
  catch (error) {
    if (!signal.aborted) {
      failedRead(error);
    }
  }
}

function locateTab(initial = false) {
  if (route.hash === '#members' || route.hash === '#requests') {
    const tab = route.hash === '#requests' ? 'pending' : 'joined';
    if (initial || selected.value !== tab) {
      selected.value = tab;
      section.value?.scrollIntoView({ block: 'start' });
    }
  }
}

function changeTab(tab: string) {
  selected.value = tab;
  if (returnTo.value !== route.fullPath) {
    void router.replace(returnTo.value);
  }
}

async function decide(entry: Entry, action: Action) {
  if (saving.value || !roster.value?.can_manage) {
    return;
  }
  const { signal } = current = new AbortController();
  saving.value = true;
  dialogOpen.value = false;
  message.value = '';
  try {
    const viewer = await identityApi.me(signal);
    signal.throwIfAborted();
    if (viewer.id !== member.value?.id || viewer.id !== roster.value.viewer_id) {
      sessionChanged();
      return;
    }
    await editorApi.updateTripRoster(props.tripId, entry.id, { action }, { csrf: viewer.csrf_token, signal });
    message.value = t(`tripRoster.result.${action}`, { name: displayName(entry) });
  }
  catch (error) {
    if (!signal.aborted) {
      message.value = t(readFailureStatus(error) === 409 ? 'tripRoster.changed' : 'tripRoster.writeError');
    }
  }
  finally {
    if (!signal.aborted) {
      try {
        await read(signal);
      }
      catch (error) {
        if (!signal.aborted) {
          failedRead(error);
        }
      }
      if (!signal.aborted) {
        saving.value = false;
      }
    }
  }
}

function confirm(entry: Entry, action: 'decline' | 'remove') {
  confirmation.value = { entry, action };
  dialogOpen.value = true;
}
function visibilityChanged() {
  if (document.hidden) {
    current?.abort();
    roster.value = undefined;
    confirmation.value = undefined;
    dialogOpen.value = false;
    invitationOpen.value = false;
    friendInvitationOpen.value = false;
    canInviteFriend.value = false;
    message.value = '';
    return;
  }
  void load();
}
onMounted(() => {
  document.addEventListener('visibilitychange', visibilityChanged);
  locateTab(true);
  void load();
});
watch(() => route.hash, () => locateTab());
watch(() => [props.tripId, props.revision, props.published, props.invitations, member.value?.id], load);
onBeforeUnmount(() => {
  current?.abort();
  if (import.meta.client) {
    document.removeEventListener('visibilitychange', visibilityChanged);
  }
});
</script>

<template>
  <section
    ref="section"
    :aria-label="t('tripRoster.title')"
    class="trip-roster"
    :data-scroll-pending="!roster && !readError || undefined"
  >
    <div class="trip-roster-heading">
      <div class="trip-roster-summary">
        <h2 class="tk-section-title">{{ t('tripRoster.title') }}</h2>
        <span v-if="roster" class="trip-roster-capacity">{{ roster.capacity === null
          ? t('tripRoster.occupied', { n: roster.occupied_slots })
          : t('tripRoster.capacity', { n: roster.occupied_slots, limit: roster.capacity }) }}</span>
      </div>
      <template v-if="roster?.can_manage && published && invitations">
        <div class="trip-roster-invitation">
          <UiButton
            v-if="canInviteFriend"
            aria-haspopup="dialog"
            variant="primary"
            @click="friendInvitationOpen = true"
          >{{ t('tripFriendInvitation.manage.title') }}</UiButton>
          <UiButton
            aria-haspopup="dialog"
            :aria-label="t('tripInvitation.manage.open')"
            :variant="canInviteFriend ? 'secondary' : 'primary'"
            @click="invitationOpen = true"
          >{{ t(canInviteFriend ? 'tripInvitation.manage.open' : 'tripInvitation.manage.openShort') }}</UiButton>
        </div>
        <TripFriendInvitationDialog
          v-if="canInviteFriend"
          v-model="friendInvitationOpen"
          :title="title"
          :trip-id="tripId"
          :viewer-id="roster.viewer_id"
          @session-mismatch="sessionChanged"
        />
        <TripInvitationLinkDialog
          v-model="invitationOpen"
          :revision="revision"
          :trip-id="tripId"
          :viewer-id="roster.viewer_id"
        />
      </template>
    </div>
    <SystemErrorState
      v-if="readError"
      compact
      :description="t('tripRoster.readHint')"
      :status-code="readError"
      :title="t('tripRoster.readError')"
    >
      <UiButton v-if="canRetryRead(readError)" @click="load">{{ t('catalog.retry') }}</UiButton>
    </SystemErrorState>
    <div
      v-else-if="!roster"
      :aria-label="t('tripRoster.loading')"
      class="trip-roster-loading"
      role="status"
    >
      <UiSkeleton v-for="n in 2" :key="n" />
    </div>
    <template v-else>
      <UiSegmented
        class="trip-roster-tabs"
        :label="t('tripRoster.title')"
        :model-value="selected"
        :options="tabs"
        @update:model-value="changeTab"
      />
      <p v-if="selected === 'pending' && pending.length && roster.can_manage && !roster.can_accept" class="trip-roster-note">
        {{ t(roster.capacity !== null && roster.occupied_slots >= roster.capacity ? 'tripRoster.full' : 'tripRoster.closed') }}
      </p>
      <ul v-if="visible.length" class="trip-roster-list">
        <li v-for="entry in visible" :key="entry.id" :data-scroll-anchor="entry.id">
          <div class="trip-roster-person">
            <UiAvatar :name="displayName(entry)" :src="entry.profile?.avatar?.url" />
            <div v-if="entry.profile" class="trip-roster-identity">
              <NuxtLink
                class="trip-roster-profile"
                :prefetch="false"
                :to="{ path: '/organizers/' + entry.profile.id, query: { returnTo } }"
              >{{ displayName(entry) }}</NuxtLink>
              <TravelerRating v-if="ratings.get(entry.profile.id)" compact :rating="ratings.get(entry.profile.id)!" />
              <p v-else-if="ratings.has(entry.profile.id)" class="trip-roster-rating">{{ t('tripRoster.ratingUnavailable') }}</p>
              <div
                v-else
                :aria-label="t('tripRoster.ratingLoading')"
                class="trip-roster-rating"
                role="status"
              ><UiSkeleton /></div>
            </div>
            <span v-else>{{ displayName(entry) }}</span>
          </div>
          <div v-if="roster.can_manage" class="trip-roster-actions">
            <template v-if="entry.status === 'pending'">
              <UiButton :aria-label="t('tripRoster.declineNamed', { name: displayName(entry) })" :disabled="saving" @click="confirm(entry, 'decline')">
                {{ t('tripRoster.decline') }}
              </UiButton>
              <UiButton
                :aria-label="t('tripRoster.acceptNamed', { name: displayName(entry) })"
                :disabled="saving || !roster.can_accept"
                variant="primary"
                @click="decide(entry, 'accept')"
              >{{ t('tripRoster.accept') }}</UiButton>
            </template>
            <UiButton
              v-else
              :aria-label="t('tripRoster.removeNamed', { name: displayName(entry) })"
              :disabled="saving"
              @click="confirm(entry, 'remove')"
            >
              {{ t('tripRoster.remove') }}
            </UiButton>
          </div>
        </li>
      </ul>
      <UiEmptyState
        v-else
        :description="t(selected === 'pending' ? 'tripRoster.noRequests' : 'tripRoster.noMembers')"
        illustration="people"
        role="status"
        size="inline"
      />
    </template>
    <p v-if="message" class="trip-roster-feedback" role="status">{{ message }}</p>
    <UiDialog v-model="dialogOpen" layout="confirmation" :title="t(confirmation?.action === 'decline' ? 'tripRoster.confirmDecline' : 'tripRoster.confirmRemove')">
      <template v-if="confirmation">
        <p>{{ t(confirmation.action === 'decline' ? 'tripRoster.declineHint' : 'tripRoster.removeHint', { name: displayName(confirmation.entry) }) }}</p>
        <div class="trip-roster-actions">
          <UiButton @click="dialogOpen = false">{{ t('tripRoster.cancel') }}</UiButton>
          <UiButton :disabled="saving" variant="danger" @click="decide(confirmation.entry, confirmation.action)">{{ t(`tripRoster.${confirmation.action}`) }}</UiButton>
        </div>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.trip-roster { display: grid; gap: var(--tk-space-3); padding: var(--tk-space-4); border: 1px solid var(--tk-line); border-radius: var(--tk-radius); background: var(--tk-surface); scroll-margin-block-start: var(--tk-space-4); }
.trip-roster-heading { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: var(--tk-space-2); }
.trip-roster-invitation { display: grid; justify-items: end; gap: var(--tk-space-2); }
.trip-roster-list li, .trip-roster-person { display: flex; align-items: center; gap: var(--tk-space-2); }
.trip-roster-list li { justify-content: space-between; flex-wrap: wrap; }
.trip-roster p { margin: 0; }
.trip-roster-capacity, .trip-roster-note, .trip-roster-feedback { color: var(--tk-muted); font-size: var(--tk-text-sm); }
.trip-roster-tabs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.trip-roster-tabs :deep(.tk-segment > span) { padding-inline: var(--tk-space-2); font-size: var(--tk-text-sm); text-align: center; }
.trip-roster-list { list-style: none; margin: 0; padding: 0; }
.trip-roster-list li { border-block-start: 1px solid var(--tk-line); padding-block: var(--tk-space-2); }
.trip-roster-list li:last-child { padding-block-end: 0; }
.trip-roster-person { position: relative; min-inline-size: 0; min-block-size: var(--tk-target); font-weight: 650; }
.trip-roster-person :deep(.tk-avatar) { inline-size: 2rem; block-size: 2rem; flex-shrink: 0; }
.trip-roster-identity { display: grid; justify-items: start; gap: var(--tk-space-1); min-inline-size: 0; }
.trip-roster-profile { color: var(--tk-accent); text-underline-offset: .2em; overflow-wrap: anywhere; }
.trip-roster-profile::after { position: absolute; inset: 0; content: ''; }
.trip-roster-person:hover .trip-roster-profile, .trip-roster-profile:focus-visible { text-decoration: underline; }
.trip-roster-profile:focus-visible { outline: 2px solid var(--tk-focus); outline-offset: 2px; }
.trip-roster-rating { color: var(--tk-muted); font-size: var(--tk-text-sm); font-weight: 400; line-height: 1.25; }
.trip-roster-rating :deep(.tk-skeleton) { inline-size: 8rem; block-size: 1em; }
.trip-roster-actions { display: grid; grid-auto-columns: max-content; grid-auto-flow: column; justify-content: end; gap: var(--tk-space-2); }
.trip-roster-loading { display: grid; gap: var(--tk-space-2); }
.trip-roster-loading > span { block-size: var(--tk-target); }
@container (min-width: 60rem) {
  .trip-roster-heading:has(.trip-roster-invitation .tk-button + .tk-button) {
    grid-template-columns: minmax(0, 1fr);
  }
  .trip-roster-heading:has(.trip-roster-invitation .tk-button + .tk-button) .trip-roster-summary {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--tk-space-1) var(--tk-space-2);
  }
  .trip-roster-invitation:has(.tk-button + .tk-button) {
    display: flex;
    flex-wrap: wrap;
  }
  .trip-roster-invitation:has(.tk-button + .tk-button) > .tk-button {
    --tk-control-padding: var(--tk-space-2);
    flex: 1 0 auto;
    inline-size: auto;
    max-inline-size: 100%;
  }
}
@media (max-width: 35rem) {
  .trip-roster-heading:has(.trip-roster-invitation .tk-button + .tk-button) { grid-template-columns: minmax(0, 1fr); }
  .trip-roster-invitation { display: flex; flex-wrap: wrap; }
  .trip-roster-list li { align-items: start; flex-direction: column; }
  .trip-roster-actions { grid-auto-columns: minmax(0, max-content); max-width: 100%; }
}
</style>
