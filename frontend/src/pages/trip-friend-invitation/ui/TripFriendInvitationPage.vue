<script setup lang="ts">
import { PhArrowLeft } from '@phosphor-icons/vue';
import { publicTripCover } from '@fsd/entities/public-trip';
import {
  browserSession,
  canRetryRead,
  friendInvitationsApi,
  identityApi,
  isResourceId,
  readFailureStatus,
} from '@fsd/shared/api';
import type {
  TripFriendInvitation,
  TripFriendInvitationAction,
} from '@fsd/shared/api';
import { formatCalendarPeriod } from '@fsd/shared/i18n/format-calendar-period';
import {
  friendInvitationReturnPath,
  notificationInvitationOriginKey,
} from '@fsd/shared/session';
import type { NotificationInvitationOrigin } from '@fsd/shared/session';
import {
  UiAvatar,
  UiBackLink,
  UiButton,
  UiImage,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page';
import {
  ensureInvitationViewer,
  readTripFriendInvitation,
} from '../model/read-trip-friend-invitation';

const props = defineProps<{ id: string }>();
const route = useRoute();
const router = useRouter();
const nuxt = useNuxtApp();
const { locale, n, t } = useI18n();
const origin = useState<NotificationInvitationOrigin | null>(notificationInvitationOriginKey, () => null);
const invitation = shallowRef<TripFriendInvitation>();
const loading = ref(true);
const readStatus = ref<number>();
const issue = ref('');
const saving = ref<TripFriendInvitationAction>();
const tripHeading = useTemplateRef<HTMLElement>('tripHeading');
const outcomeHeading = useTemplateRef<HTMLElement>('outcomeHeading');
const errorHeading = useTemplateRef<HTMLElement>('errorHeading');
const keys = new Map<TripFriendInvitationAction, string>();
const actions = ['apply', 'accept', 'decline'] as const;
const actionLabels = {
  apply: 'tripInvitation.apply',
  accept: 'tripInvitation.accept',
  decline: 'tripFriendInvitation.decline',
};
const participationLabels = {
  pending: 'tripInvitation.requested',
  joined: 'participation.joined',
};
let request: AbortController | undefined;
let removedNotification: string | undefined;
const backTo = ref('/notifications');

const trip = computed(() => invitation.value?.trip);
const dates = computed(() => {
  const first = trip.value?.start_date;
  const last = trip.value?.end_date;
  if (!first && !last) {
    return t('accountTrips.noDates');
  }
  const start = new Date((first ?? last) + 'T00:00:00Z');
  const end = last ? new Date(last + 'T00:00:00Z') : undefined;
  const period = formatCalendarPeriod(t, start, end);
  return first ? period : t('dateRange.through', { date: period });
});
const currentParticipation = computed(() => invitation.value?.participation_status);
const historicalResult = computed(() => invitation.value?.result_status);
const currentLabel = computed(() => currentParticipation.value
  ? t(participationLabels[currentParticipation.value])
  : t('tripFriendInvitation.noParticipation'));
const participationChanged = computed(() => {
  const card = invitation.value;
  return (card?.status === 'accepted' && historicalResult.value !== currentParticipation.value)
    || (card?.status === 'declined' && !!currentParticipation.value);
});
const full = computed(() => invitation.value?.available_seats === 0);
const availableActions = computed(() => actions.filter(action => invitation.value?.allowed_actions.includes(action)));
const outcome = computed(() => {
  const card = invitation.value;
  if (card?.status === 'declined') {
    return t('tripFriendInvitation.declined');
  }
  if (historicalResult.value === 'joined' && participationChanged.value) {
    return t('tripFriendInvitation.accepted');
  }
  const participation = historicalResult.value ?? currentParticipation.value;
  if (participation) {
    return t(participationLabels[participation]);
  }
  if (full.value) {
    return t('tripInvitation.full');
  }
  const seats = card?.available_seats;
  return seats === null || seats === undefined
    ? t('tripInvitation.openSeats')
    : t(`tripInvitation.seats.${new Intl.PluralRules(locale.value).select(seats)}`, { n: n(seats) });
});
const outcomeHint = computed(() => {
  if (participationChanged.value || invitation.value?.status === 'declined') {
    return '';
  }
  if (currentParticipation.value) {
    return t(currentParticipation.value === 'joined' ? 'tripInvitation.joinedHint' : 'tripInvitation.requestedHint');
  }
  if (full.value) {
    return t('tripFriendInvitation.fullHint');
  }
  return t(invitation.value?.admission_mode === 'request' ? 'tripInvitation.applyHint' : 'tripFriendInvitation.acceptHint');
});

async function restoreLogin(notificationId: unknown) {
  const path = '/trip-friend-invitations/' + props.id.toLowerCase();
  const returnTo = friendInvitationReturnPath(isResourceId(notificationId)
    ? `${path}?notificationId=${notificationId.toLowerCase()}`
    : path);
  if (returnTo) {
    await router.replace({ path: '/login', query: { returnTo } });
  }
}

async function focusOutcome() {
  await nextTick();
  (outcomeHeading.value ?? errorHeading.value)?.focus();
}

async function load({ keepCard = false, focus = false, message = '' } = {}) {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
  const notificationId = route.query.notificationId;
  const previous = origin.value;
  if (isResourceId(notificationId) && previous?.notificationId === notificationId.toLowerCase()
    && previous.invitationId === props.id.toLowerCase() && previous.viewerId === browserSession?.profile.value?.id) {
    backTo.value = previous.path;
    origin.value = { ...previous, focusPending: true };
  }
  loading.value = true;
  saving.value = undefined;
  readStatus.value = undefined;
  issue.value = '';
  if (!keepCard) {
    invitation.value = undefined;
  }
  try {
    const card = await readTripFriendInvitation(props.id, notificationId, signal);
    if (isResourceId(notificationId)) {
      const notice = notificationId.toLowerCase();
      origin.value = {
        viewerId: card.viewer_id,
        invitationId: card.invitation_id,
        notificationId: notice,
        path: backTo.value,
        focusPending: true,
      };
      removedNotification = notificationId;
      await router.replace({ path: route.path });
      ensureInvitationViewer(card.viewer_id, signal);
      void nuxt.hooks.callHook('notifications:invitation:read', notice);
    }
    invitation.value = card;
    issue.value = message;
  }
  catch (error) {
    if (!controller.signal.aborted) {
      invitation.value = undefined;
      readStatus.value = readFailureStatus(error);
      if (readStatus.value === 401) {
        await restoreLogin(notificationId);
      }
    }
  }
  finally {
    if (request === controller) {
      loading.value = false;
      if (focus || notificationId !== undefined) {
        await nextTick();
        (focus ? outcomeHeading.value ?? errorHeading.value : tripHeading.value ?? errorHeading.value)?.focus();
      }
    }
  }
}

async function respond(action: TripFriendInvitationAction) {
  const card = invitation.value;
  if (!card || loading.value || saving.value || !card.allowed_actions.includes(action)) {
    return;
  }
  request?.abort();
  const controller = new AbortController();
  request = controller;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
  const key = keys.get(action) ?? crypto.randomUUID();
  keys.set(action, key);
  saving.value = action;
  issue.value = '';
  try {
    const session = await identityApi.me(signal);
    ensureInvitationViewer(card.viewer_id, signal);
    await friendInvitationsApi.respond(card.invitation_id, { action }, { key, csrf: session.csrf_token, signal });
    ensureInvitationViewer(card.viewer_id, signal);
    keys.clear();
    await load({ keepCard: true, focus: true });
  }
  catch (error) {
    if (controller.signal.aborted) {
      return;
    }
    const status = readFailureStatus(error);
    if (status === 409) {
      keys.clear();
      await load({ keepCard: true, focus: true, message: 'tripFriendInvitation.changed' });
    }
    else if (status === 401 || status === 404) {
      keys.clear();
      invitation.value = undefined;
      readStatus.value = status;
      if (status === 401) {
        await restoreLogin(route.query.notificationId);
      }
      else {
        await focusOutcome();
      }
    }
    else {
      issue.value = 'tripFriendInvitation.submitError';
    }
  }
  finally {
    if (request === controller) {
      saving.value = undefined;
    }
  }
}

function refreshVisible() {
  if (!document.hidden && !saving.value && !loading.value && invitation.value) {
    void load({ keepCard: true });
  }
}

watch(() => route.query.notificationId, (value, previous) => {
  if (value === undefined && previous === removedNotification) {
    removedNotification = undefined;
  }
  else {
    backTo.value = '/notifications';
    void load();
  }
});
watch(() => browserSession?.profile.value?.id, (id, previous) => {
  if (previous && id !== previous) {
    invitation.value = undefined;
    backTo.value = '/notifications';
    keys.clear();
    if (id) {
      void load();
    }
  }
}, { flush: 'sync' });
onMounted(() => {
  document.addEventListener('visibilitychange', refreshVisible);
  void load();
});
onBeforeUnmount(() => {
  request?.abort();
  document.removeEventListener('visibilitychange', refreshVisible);
});
</script>

<template>
  <WorkspacePage class="friend-invitation-page">
    <div class="friend-invitation-stage">
      <UiBackLink class="friend-invitation-back" :to="backTo">
        <PhArrowLeft aria-hidden="true" :size="20" />
        {{ t('tripFriendInvitation.back') }}
      </UiBackLink>
      <article v-if="invitation && trip" aria-labelledby="friend-invitation-title" class="friend-invitation-card">
        <UiImage
          alt=""
          class="friend-invitation-cover"
          loading="eager"
          :src="publicTripCover(trip)"
        >
          <template #error><img alt="" class="friend-invitation-cover-fallback" src="/default-trip-cover.webp"></template>
        </UiImage>
        <div class="friend-invitation-content">
          <div>
            <p class="friend-invitation-label">{{ t('tripFriendInvitation.title') }}</p>
            <h1 id="friend-invitation-title" ref="tripHeading" tabindex="-1">{{ trip.title }}</h1>
            <p class="tk-muted">{{ dates }}<template v-if="trip.trip_type"> · {{ t(`catalog.types.${trip.trip_type}`) }}</template></p>
            <div v-if="trip.organizer" class="friend-invitation-organizer">
              <UiAvatar :name="trip.organizer.display_name" :presence="trip.organizer.presence" :src="trip.organizer.avatar?.url" />
              <span><strong>{{ trip.organizer.display_name }}</strong><small class="tk-muted">{{ t('catalog.organizer') }}</small></span>
            </div>
          </div>
          <div :aria-busy="loading || !!saving" class="friend-invitation-decision">
            <div aria-live="polite">
              <h2 ref="outcomeHeading" tabindex="-1">{{ outcome }}</h2>
              <p v-if="outcomeHint" class="tk-muted">{{ outcomeHint }}</p>
              <p v-if="participationChanged" class="friend-invitation-current"><span class="tk-muted">{{ t('tripFriendInvitation.currentStatus') }}</span> <strong>{{ currentLabel }}</strong></p>
            </div>
            <p v-if="issue" class="tk-field-error" role="alert">{{ t(issue) }}</p>
            <div v-if="availableActions.length || currentParticipation" class="friend-invitation-actions">
              <UiButton
                v-for="action in availableActions"
                :key="action"
                :disabled="loading || !!saving"
                :loading="saving === action"
                :variant="action === 'decline' ? 'secondary' : 'primary'"
                @click="respond(action)"
              >{{ t(actionLabels[action]) }}</UiButton>
              <template v-if="currentParticipation">
                <NuxtLink class="tk-button tk-button-primary" :prefetch="false" to="/trips">{{ t('tripFriendInvitation.myTrips') }}</NuxtLink>
                <NuxtLink class="tk-button" :prefetch="false" :to="'/catalog/' + trip.trip_id">{{ t('tripInvitation.openTrip') }}</NuxtLink>
              </template>
            </div>
          </div>
        </div>
      </article>
      <div
        v-else-if="loading"
        :aria-label="t('tripInvitation.loading')"
        class="friend-invitation-card"
        role="status"
      >
        <UiSkeleton class="friend-invitation-cover" />
        <div aria-hidden="true" class="friend-invitation-content friend-invitation-skeleton">
          <div>
            <UiSkeleton class="friend-invitation-skeleton-label" />
            <UiSkeleton class="friend-invitation-skeleton-title" />
            <UiSkeleton class="friend-invitation-skeleton-line" />
            <div class="friend-invitation-organizer"><UiSkeleton class="friend-invitation-skeleton-avatar" /><UiSkeleton class="friend-invitation-skeleton-name" /></div>
          </div>
          <div class="friend-invitation-decision">
            <UiSkeleton class="friend-invitation-skeleton-label" />
            <UiSkeleton class="friend-invitation-skeleton-line" />
            <div class="friend-invitation-actions">
              <UiSkeleton class="friend-invitation-skeleton-button" />
              <UiSkeleton class="friend-invitation-skeleton-button" />
            </div>
          </div>
        </div>
      </div>
      <section v-else-if="readStatus === 404" class="friend-invitation-unavailable">
        <h1 ref="errorHeading" tabindex="-1">{{ t('tripFriendInvitation.unavailable') }}</h1>
        <p class="tk-muted">{{ t('tripFriendInvitation.unavailableHint') }}</p>
      </section>
      <SystemErrorState
        v-else
        compact
        :description="t('tripFriendInvitation.readHint')"
        heading="h1"
        :status-code="readStatus"
        :title="t('tripFriendInvitation.readError')"
      >
        <UiButton v-if="readStatus && canRetryRead(readStatus)" variant="primary" @click="load()">{{ t('catalog.retry') }}</UiButton>
      </SystemErrorState>
    </div>
  </WorkspacePage>
</template>

<style scoped>
.friend-invitation-page :deep(.workspace-page-panel) {
  padding: clamp(.875rem, 2vw, 1.5rem);
  background: var(--tk-surface);
}
.friend-invitation-stage {
  display: grid;
  gap: var(--tk-space-3);
  max-inline-size: 58.75rem;
  margin-inline: auto;
}
.friend-invitation-back {
  display: inline-flex;
  min-block-size: var(--tk-target);
  align-items: center;
  justify-self: start;
  gap: var(--tk-space-2);
  color: var(--tk-accent);
  font-weight: 650;
  text-decoration: none;
}
.friend-invitation-back:hover { text-decoration: underline; text-underline-offset: .2em; }
.friend-invitation-back:focus-visible { outline: 2px solid var(--tk-focus); outline-offset: 3px; }
.friend-invitation-card {
  display: grid;
  grid-template-columns: minmax(0, .78fr) minmax(0, 1fr);
  min-block-size: 25.75rem;
  overflow: hidden;
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius-panel);
  background: var(--tk-surface);
}
.friend-invitation-cover {
  position: relative;
  block-size: 100%;
  background: var(--tk-raised);
}
.friend-invitation-cover-fallback {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  block-size: 100%;
  object-fit: cover;
}
.friend-invitation-content {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: clamp(1rem, 3vw, 1.75rem);
}
.friend-invitation-content h1, .friend-invitation-unavailable h1 {
  margin: var(--tk-space-1) 0 var(--tk-space-2);
  font-size: clamp(1.5rem, 3.25vw, 2.375rem);
  line-height: 1.12;
  letter-spacing: -.025em;
  overflow-wrap: anywhere;
}
.friend-invitation-content h1 {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.friend-invitation-label {
  color: var(--tk-accent);
  font-size: var(--tk-text-sm);
  font-weight: 650;
}
.friend-invitation-stage p { margin: 0; }
.friend-invitation-organizer {
  display: flex;
  align-items: center;
  gap: var(--tk-space-2);
  min-block-size: var(--tk-target);
  margin-block-start: var(--tk-space-3);
}
.friend-invitation-organizer :deep(.tk-avatar) { flex-shrink: 0; }
.friend-invitation-organizer > span:last-child { min-inline-size: 0; }
.friend-invitation-organizer strong, .friend-invitation-organizer small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.friend-invitation-decision {
  margin-block-start: var(--tk-space-3);
  padding-block-start: var(--tk-space-3);
  border-block-start: 1px solid var(--tk-line);
}
.friend-invitation-decision h2 { margin: 0 0 var(--tk-space-1); font-size: var(--tk-text-lg); }
.friend-invitation-current { display: flex; flex-wrap: wrap; column-gap: var(--tk-space-2); }
.friend-invitation-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--tk-space-2);
  margin-block-start: var(--tk-space-4);
}
.friend-invitation-stage .tk-field-error { margin-block-start: var(--tk-space-2); }
.friend-invitation-stage a.tk-button { text-decoration: none; }
.friend-invitation-skeleton-label { inline-size: 45%; block-size: 1rem; }
.friend-invitation-skeleton-title { inline-size: 95%; block-size: clamp(3.35rem, 7vw, 5.3rem); margin-block: var(--tk-space-1) var(--tk-space-2); }
.friend-invitation-skeleton-line { inline-size: 65%; block-size: 1rem; margin-block-start: var(--tk-space-2); }
.friend-invitation-skeleton-name { inline-size: 38%; block-size: 2rem; }
.friend-invitation-skeleton-avatar { inline-size: 2.75rem; block-size: 2.75rem; border-radius: 50%; }
.friend-invitation-skeleton-button { inline-size: 12.5rem; block-size: var(--tk-target); }
.friend-invitation-unavailable { padding: clamp(1rem, 3vw, 1.75rem); }
@media (min-width: 1024px) {
  .friend-invitation-actions > .tk-button { inline-size: auto; }
}
@media (min-width: 700px) {
  .friend-invitation-page :deep(.workspace-page-panel) { align-self: start; max-block-size: 100%; }
}
@media (max-width: 699px) {
  .friend-invitation-page :deep(.workspace-page-panel) { border: 1px solid var(--tk-line); border-radius: var(--tk-radius-panel); }
  .friend-invitation-card { grid-template-columns: minmax(0, 1fr); min-block-size: auto; }
  .friend-invitation-cover { block-size: auto; aspect-ratio: 21 / 9; }
  .friend-invitation-actions { display: grid; grid-template-columns: minmax(0, 1fr); }
  .friend-invitation-actions > * { inline-size: 100%; }
}
</style>
