<script setup lang="ts">
import { ProfileAchievements } from '@fsd/entities/achievement';
import {
  ProfileTripStats,
  TravelerProfileLayout,
  TravelerRating,
} from '@fsd/entities/traveler';
import { FriendRequestControl } from '@fsd/features/friendship-request';
import { OpenConversationButton } from '@fsd/features/open-conversation';
import { PoiAuthorSubscriptionAction } from '@fsd/features/poi-author-subscription';
import type {
  PublicIdentityProfile,
  PublicProfileOverview,
} from '@fsd/shared/api';
import {
  canRetryRead,
  isResourceId,
} from '@fsd/shared/api';
import {
  accountTripsReturnPath,
  organizerReturnPath,
  poiAuthorSubscriptionsPath,
  tripRosterReturnPath,
  workspaceMemberKey,
  workspaceReturnPath,
} from '@fsd/shared/session';
import type { WorkspaceMember } from '@fsd/shared/session';
import {
  UiAvatar,
  UiBackLink,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import { publicOrganizerPoiExpert } from '../model/public-organizer-poi-expert';
import { usePublicResource } from '../model/use-public-resource';
import { useVisitingProfile } from '../model/use-visiting-profile';
import CatalogFrame from './CatalogFrame.vue';
import PublicOrganizerPois from './PublicOrganizerPois.vue';

const props = defineProps<{ id: string; sessionConfirmed: boolean | null }>();
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const fromTrips = computed(() => accountTripsReturnPath(route.query.returnTo));
const fromRoster = computed(() => tripRosterReturnPath(route.query.returnTo));
const fromPlace = computed(() => {
  const path = route.query.returnTo;
  return typeof path === 'string' && path.startsWith('/pois/') && isResourceId(path.slice(6)) ? path : undefined;
});
const fromFeed = computed(() => {
  const path = workspaceReturnPath(route.query.returnTo);
  return props.sessionConfirmed && path && ['/feed', '/feed/people'].includes(router.resolve(path).path) ? path : undefined;
});
const fromChats = computed(() => {
  const path = workspaceReturnPath(route.query.returnTo);
  return props.sessionConfirmed && path && /^\/chats(?:\/|$)/i.test(router.resolve(path).path) ? path : undefined;
});
const chatReturnLabel = computed(() => fromChats.value && router.resolve(fromChats.value).params.conversationId
  ? 'profileOverview.backToChat'
  : 'workspace.chats');
const previousRoute = ref<string>();
const fromSubscriptions = computed(() => {
  if (!props.sessionConfirmed || route.query.returnTo !== poiAuthorSubscriptionsPath) {
    return undefined;
  }
  const previous = previousRoute.value;
  return previous && router.resolve(previous).fullPath === poiAuthorSubscriptionsPath ? previous : poiAuthorSubscriptionsPath;
});
const fromProfile = computed(() => {
  const path = workspaceReturnPath(route.query.returnTo);
  if (!props.sessionConfirmed || !path) {
    return undefined;
  }
  const other = organizerReturnPath(path) && path !== route.path;
  const source = router.resolve(path);
  const section = source.query.section;
  if (!other && (source.path !== '/profile' || (section !== 'friends' && section !== 'publications'))) {
    return undefined;
  }
  const previous = previousRoute.value;
  return previous && router.resolve(previous).path === source.path ? previous : source.fullPath;
});
const previousCatalog = ref<string>();
onMounted(() => {
  const previous = router.options.history.state.back;
  if (typeof previous === 'string') {
    previousRoute.value = previous;
  }
  if (typeof previous !== 'string' || !previous.startsWith('/catalog')) {
    return;
  }
  const source = router.resolve(previous);
  if (source.path === '/catalog' || (source.path.startsWith('/catalog/') && isResourceId(source.path.slice('/catalog/'.length)))) {
    previousCatalog.value = source.fullPath;
  }
});
const canonical = new URL('/organizers/' + encodeURIComponent(props.id), useRuntimeConfig().public.siteUrl).href;

async function readPublic<T>(suffix: string, signal: AbortSignal) {
  if (!isResourceId(props.id)) {
    throw createError({ statusCode: 404 });
  }
  return await $fetch<T>('/api/v1/users/' + encodeURIComponent(props.id) + suffix, {
    signal,
    cache: 'no-store',
    credentials: 'omit',
    retry: 0,
  });
}

const identity = usePublicResource('public-organizer-' + props.id, signal => readPublic<PublicIdentityProfile>('', signal), { live: false });
const summary = usePublicResource('public-organizer-overview-' + props.id, signal => readPublic<PublicProfileOverview>('/overview', signal), { live: false, refreshOnVisible: true });
const member = useState<WorkspaceMember | null>(workspaceMemberKey, () => null);
const viewer = computed(() => props.sessionConfirmed ? member.value?.id : undefined);
const visit = useVisitingProfile(computed(() => props.id.toLowerCase()), viewer);
const profile = computed(() => visit.data.value?.profile ?? identity.value.value);
const presence = computed(() => visit.data.value?.presence);
const overview = computed(() => visit.data.value?.overview ?? summary.value.value);
const poiExpert = computed(() => publicOrganizerPoiExpert(
  props.sessionConfirmed,
  visit.data.value?.overview,
  summary.pending.value ? undefined : summary.value.value,
));
const awards = useTemplateRef<HTMLElement>('awards');
const profileHeading = useTemplateRef<HTMLElement>('profileHeading');

watch(() => props.sessionConfirmed, (confirmed, previous) => {
  if (confirmed === false && previous === true) {
    summary.clear();
    summary.refresh();
  }
}, { flush: 'sync' });

function suspendAwards() {
  if (awards.value) {
    awards.value.hidden = true;
  }
}

async function restoreAwards(event: PageTransitionEvent) {
  if (event.persisted) {
    await nextTick();
    if (awards.value) {
      awards.value.hidden = false;
    }
  }
}

onMounted(() => {
  window.addEventListener('pagehide', suspendAwards);
  window.addEventListener('pageshow', restoreAwards);
});
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', suspendAwards);
  window.removeEventListener('pageshow', restoreAwards);
});

const overviewStatus = computed(() => visit.status.value ?? (visit.data.value ? 200 : summary.status.value));
const publicError = computed(() => {
  if (identity.status.value && identity.status.value !== 200) {
    return identity.status.value;
  }
  if (summary.status.value === 404 || summary.status.value === 410) {
    return summary.status.value;
  }
  return undefined;
});
const profileError = computed(() => {
  if (visit.status.value === 404 || visit.status.value === 410) {
    return visit.status.value;
  }
  return visit.data.value ? undefined : publicError.value;
});
function retry() {
  if (viewer.value) {
    void visit.refresh();
  }
  if (!viewer.value || publicError.value) {
    identity.refresh();
    summary.refresh();
  }
}
function refreshUnavailablePlacesProfile() {
  identity.refresh();
  if (viewer.value) {
    void visit.refresh();
  }
  else {
    summary.clear();
    summary.refresh();
  }
}
const showAchievements = computed(() => !overview.value || Boolean(poiExpert.value || overview.value.level || overview.value.achievements?.length));
watch([showAchievements, overviewStatus], ([shown, status]) => {
  if ((!shown || (status && status !== 200)) && awards.value?.contains(document.activeElement)) {
    void nextTick(() => profileHeading.value?.focus({ preventScroll: true }));
  }
});
const loadingProfile = computed(() => identity.pending.value || summary.pending.value || visit.pending.value);
const visible = computed(() => publicError.value ? null : identity.value.value);
const title = computed(() => visible.value?.display_name ?? t('catalog.profileUnavailable'));
useSeoMeta({
  title: () => t('pageTitle', { title: title.value }),
  description: () => visible.value?.bio ?? undefined,
  robots: () => visible.value ? 'index,follow' : 'noindex,nofollow',
  ogTitle: () => visible.value?.display_name,
  ogUrl: () => visible.value ? canonical : undefined,
  ogDescription: () => visible.value?.bio ?? undefined,
});
useHead(() => ({ link: visible.value ? [{ rel: 'canonical', href: canonical }] : [] }));
if (import.meta.server) {
  await Promise.all([identity.ready, summary.ready]);
  if (publicError.value) {
    setResponseStatus(publicError.value);
  }
}
</script>

<template>
  <CatalogFrame :session-confirmed="sessionConfirmed">
    <article class="public-profile-panel workspace-page-panel" data-scroll-region="organizer-panel">
      <TravelerProfileLayout :details-pending="loadingProfile" :single="!!profileError">
        <template #personal>
          <SystemErrorState
            v-if="profileError"
            class="public-profile-issue"
            compact
            heading="h1"
            :status-code="profileError"
            :title="profileError === 404 || profileError === 410 ? t('catalog.profileUnavailable') : t('profileOverview.profileError')"
          >
            <button
              v-if="canRetryRead(profileError)"
              class="tk-button"
              :disabled="identity.pending.value || visit.pending.value"
              type="button"
              @click="retry"
            >{{ t('catalog.retry') }}</button>
          </SystemErrorState>
          <div v-else class="public-profile-details">
            <header v-if="profile" class="public-profile-header">
              <UiAvatar
                :name="profile.display_name"
                :presence="presence"
                :src="profile.avatar?.url"
              />
              <div>
                <h1 ref="profileHeading" tabindex="-1">{{ profile.display_name }}</h1>
                <TravelerRating v-if="overview" :rating="overview.rating" />
                <UiSkeleton v-else-if="!overviewStatus" class="public-rating-placeholder" />
              </div>
            </header>
            <div
              v-else
              :aria-label="t('catalog.loadingProfile')"
              class="public-profile-header"
              role="status"
            >
              <UiSkeleton class="public-avatar-placeholder" />
              <UiSkeleton class="public-name-placeholder" />
            </div>
            <p v-if="profile?.bio" class="public-profile-bio">{{ profile.bio }}</p>
            <PoiAuthorSubscriptionAction
              v-if="profile"
              :author-id="profile.id"
              :return-path="'/organizers/' + profile.id"
            />
            <ProfileTripStats v-if="overview?.trips || !overviewStatus" :trips="overview?.trips ?? undefined" visitor />
            <div v-if="overviewStatus && overviewStatus !== 200" class="public-profile-issue">
              <SystemErrorState compact :status-code="overviewStatus" :title="t('profileOverview.overviewError')">
                <button
                  v-if="canRetryRead(overviewStatus)"
                  class="tk-button"
                  :disabled="summary.pending.value || visit.pending.value"
                  type="button"
                  @click="retry"
                >{{ t('catalog.retry') }}</button>
              </SystemErrorState>
            </div>
            <div v-else-if="showAchievements" ref="awards">
              <ProfileAchievements :overview="overview ?? undefined" :poi-expert="poiExpert" visitor />
            </div>
            <PublicOrganizerPois v-if="profile" :author-id="profile.id" @unavailable="refreshUnavailablePlacesProfile" />
          </div>
        </template>
        <template #activity>
          <slot v-if="profile && viewer" :author-id="profile.id" name="publications" />
          <div v-else-if="profile && sessionConfirmed === false" class="public-profile-sign-in">
            <p>{{ t('workspace.feed.signInAuthor') }}</p>
            <NuxtLink
              class="tk-button"
              :to="{ path: '/login', query: { returnTo: '/organizers/' + profile.id } }"
            >{{ t('identity.login.submit') }}</NuxtLink>
          </div>
          <UiSkeleton v-else class="public-publications-placeholder" />
        </template>
        <template #footer>
          <footer class="public-profile-footer">
            <UiBackLink class="tk-button" :to="fromSubscriptions ?? fromPlace ?? fromRoster ?? fromTrips ?? fromProfile ?? fromFeed ?? fromChats ?? previousCatalog ?? '/catalog'">
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m10 5-7 7 7 7M3 12h18" /></svg>
              {{ fromSubscriptions ? 'К подпискам' : fromPlace ? 'К месту' : t(fromRoster ? 'tripRoster.backToProgram' : fromTrips ? 'workspace.trips' : fromProfile ? 'profileOverview.backToProfile' : fromFeed ? 'workspace.feed.title' : fromChats ? chatReturnLabel : 'catalog.title') }}
            </UiBackLink>
            <div v-if="!profileError && profile && viewer && viewer !== profile.id" class="public-profile-actions">
              <OpenConversationButton kind="direct" :target-id="profile.id" :viewer-id="viewer" />
              <FriendRequestControl class="public-profile-friendship" :user-id="profile.id" :viewer-id="viewer" />
            </div>
          </footer>
        </template>
      </TravelerProfileLayout>
    </article>
  </CatalogFrame>
</template>

<style scoped>
.public-profile-panel { min-inline-size: 0; background: var(--tk-surface); }
.catalog-frame .public-profile-panel { margin: var(--catalog-frame-margin); block-size: calc(100dvh - 64px - 2 * var(--catalog-frame-margin)); }
.public-profile-details { display: grid; gap: var(--tk-space-5); min-inline-size: 0; }
.public-profile-sign-in { display: grid; justify-items: start; gap: var(--tk-space-3); }
.public-profile-sign-in p { margin: 0; color: var(--tk-muted); }
.public-profile-sign-in a { text-decoration: none; }
.public-publications-placeholder { min-block-size: 12rem; }
.public-profile-header { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: var(--tk-space-4); }
.public-profile-header > div { display: grid; gap: var(--tk-space-2); }
.public-profile-header h1 { margin: 0; color: var(--tk-ink); font-size: clamp(1.35rem, 2.1vw, 1.9rem); font-weight: 700; line-height: 1.18; overflow-wrap: anywhere; }
.public-profile-header :deep(.tk-avatar), .public-avatar-placeholder { inline-size: clamp(4.25rem, 7.5vw, 6rem); block-size: auto; aspect-ratio: 1; border-radius: 50%; }
.public-profile-header :deep(.tk-avatar) { --tk-avatar-presence-size: 15px; }
.public-name-placeholder { inline-size: min(85%, 16rem); block-size: 1.75rem; }
.public-rating-placeholder { inline-size: min(100%, 11rem); }
.public-profile-bio { margin: 0; color: var(--tk-muted); line-height: 1.5; white-space: pre-line; overflow-wrap: anywhere; }
.public-profile-issue { flex: 1; display: grid; align-content: safe center; justify-items: center; min-inline-size: 0; }
.public-profile-footer { display: flex; flex: none; flex-wrap: wrap; align-items: center; gap: var(--tk-space-2); padding: var(--tk-space-3) var(--profile-pad); border-block-start: 1px solid var(--tk-line); }
.public-profile-actions { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: flex-end; gap: var(--tk-space-2); min-inline-size: 0; margin-inline-start: auto; }
.public-profile-friendship { justify-items: end; min-inline-size: 0; text-align: end; }
.public-profile-friendship :deep(.friend-request-actions) { justify-content: flex-end; }
.public-profile-footer svg { inline-size: 1rem; fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.75; }
@media (max-width: 800px) {
  .public-profile-footer { border-block-start: 0; padding-block-start: 0; }
}
@media (max-width: 699px) {
  .catalog-frame .public-profile-panel { margin: 0; block-size: calc(100dvh - 56px); }
}
</style>
