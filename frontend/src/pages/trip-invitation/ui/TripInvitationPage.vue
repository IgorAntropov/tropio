<script setup lang="ts">
import {
  OrganizerLink,
  publicTripCover,
  TripMeeting,
} from '@fsd/entities/public-trip';
import {
  browserSession,
  canRetryRead,
  editorApi,
  identityApi,
  IdentityResponseError,
  isResourceId,
  readFailureStatus,
} from '@fsd/shared/api';
import type { TripInvitation } from '@fsd/shared/api';
import { formatCalendarPeriod } from '@fsd/shared/i18n/format-calendar-period';
import { invitationFocusKey } from '@fsd/shared/session';
import {
  UiBackLink,
  UiBrandLogo,
  UiButton,
  UiImage,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import '@fsd/shared/ui/kit/kit.css';

const props = defineProps<{ id: string; sessionConfirmed: boolean | null }>();
const { locale, n, t } = useI18n();
const invitation = shallowRef<TripInvitation>();
const status = ref<number>();
const issue = ref('');
const loading = ref(true);
const sending = ref(false);
const resultHeading = useTemplateRef<HTMLElement>('resultHeading');
const acceptanceButton = useTemplateRef<InstanceType<typeof UiButton>>('acceptanceButton');
const focusInvitation = useState<string | undefined>(invitationFocusKey, () => undefined);
let request: AbortController | undefined;

const loginQuery = computed(() => ({ returnTo: '/invite/' + props.id }));
const dates = computed(() => {
  const first = invitation.value?.start_date;
  const last = invitation.value?.end_date;
  if (!first && !last) {
    return t('accountTrips.noDates');
  }
  const start = new Date((first ?? last) + 'T00:00:00Z');
  const end = last ? new Date(last + 'T00:00:00Z') : undefined;
  const period = formatCalendarPeriod(t, start, end);
  return first ? period : t('dateRange.through', { date: period });
});
const seatsLabel = computed(() => {
  const seats = invitation.value?.available_seats;
  if (seats === undefined || seats === null) {
    return t('tripInvitation.openSeats');
  }
  return t(`tripInvitation.seats.${new Intl.PluralRules(locale.value).select(seats)}`, { n: n(seats) });
});
const participation = computed(() => invitation.value?.participation_status);
const full = computed(() => invitation.value?.available_seats === 0);
const owner = computed(() => participation.value === 'owner');
const joined = computed(() => participation.value === 'joined');
const requested = computed(() => participation.value === 'pending');
const requestMode = computed(() => invitation.value?.admission_mode === 'request');
const guest = computed(() => invitation.value?.viewer_id === null);
const canAct = computed(() => !!invitation.value && !owner.value && !joined.value && !full.value
  && (!requested.value || (!guest.value && !requestMode.value)));
const heading = computed(() => {
  if (owner.value) {
    return t('participation.owner');
  }
  if (joined.value) {
    return t('participation.joined');
  }
  if (requested.value) {
    return t('tripInvitation.requested');
  }
  return full.value ? t('tripInvitation.full') : seatsLabel.value;
});
const explanation = computed(() => {
  if (owner.value) {
    return t('tripInvitation.ownerHint');
  }
  if (joined.value) {
    return t('tripInvitation.joinedHint');
  }
  if (requested.value) {
    return t(canAct.value ? 'tripInvitation.acceptHint' : 'tripInvitation.requestedHint');
  }
  if (full.value) {
    return t('tripInvitation.fullHint');
  }
  if (guest.value) {
    return t('tripInvitation.returnHint');
  }
  return t(requestMode.value ? 'tripInvitation.applyHint' : 'tripInvitation.acceptHint');
});

async function viewer(signal: AbortSignal) {
  try {
    return await identityApi.me(signal);
  }
  catch (error) {
    if (error instanceof IdentityResponseError && error.code === 'SESSION_REQUIRED') {
      return null;
    }
    throw error;
  }
}

async function load(keepCard = false) {
  request?.abort();
  const { signal } = request = new AbortController();
  loading.value = true;
  sending.value = false;
  issue.value = '';
  status.value = undefined;
  if (!keepCard) {
    invitation.value = undefined;
  }
  try {
    if (!isResourceId(props.id)) {
      status.value = 404;
      return;
    }
    const [value, profile] = await Promise.all([editorApi.getTripInvitation(props.id, signal), viewer(signal)]);
    signal.throwIfAborted();
    if ((profile?.id ?? null) !== value.viewer_id || (browserSession?.profile.value?.id ?? null) !== value.viewer_id) {
      invitation.value = undefined;
      window.location.reload();
      return;
    }
    invitation.value = value;
  }
  catch (error) {
    if (!signal.aborted) {
      invitation.value = undefined;
      status.value = readFailureStatus(error);
    }
  }
  finally {
    if (!signal.aborted) {
      loading.value = false;
    }
  }
}

async function submit() {
  const captured = invitation.value;
  if (!canAct.value || loading.value || sending.value || !captured?.viewer_id) {
    return;
  }
  const { signal } = request = new AbortController();
  sending.value = true;
  issue.value = '';
  try {
    const profile = await viewer(signal);
    signal.throwIfAborted();
    if (profile?.id !== captured.viewer_id) {
      await load();
      return;
    }
    const result = await editorApi.acceptTripInvitation(props.id, { admission_mode: captured.admission_mode }, { csrf: profile.csrf_token, signal });
    signal.throwIfAborted();
    if (captured.viewer_id === browserSession?.profile.value?.id) {
      invitation.value = { ...captured, participation_status: result.status };
      await nextTick();
      resultHeading.value?.focus();
    }
  }
  catch (error) {
    if (!signal.aborted) {
      const failure = readFailureStatus(error);
      if (failure === 401 || failure === 404 || failure === 409) {
        await load(true);
        if (failure === 409 && canAct.value) {
          issue.value = 'participation.changed';
        }
        await nextTick();
        resultHeading.value?.focus();
      }
      else {
        issue.value = 'tripInvitation.submitError';
      }
    }
  }
  finally {
    if (!signal.aborted) {
      sending.value = false;
    }
  }
}

function refreshVisible() {
  if (!document.hidden && !sending.value) {
    void load(true);
  }
}

onMounted(async () => {
  document.addEventListener('visibilitychange', refreshVisible);
  const restoreFocus = focusInvitation.value === loginQuery.value.returnTo;
  if (restoreFocus) {
    focusInvitation.value = undefined;
  }
  await load();
  if (restoreFocus) {
    await nextTick();
    const button = acceptanceButton.value?.$el as HTMLButtonElement | undefined;
    if (document.activeElement === document.body && button && !button.disabled) {
      button.focus();
    }
  }
});
watch(() => browserSession?.profile.value?.id, (id) => {
  if (invitation.value && invitation.value.viewer_id !== (id ?? null)) {
    void load();
  }
}, { flush: 'sync' });
onBeforeUnmount(() => {
  request?.abort();
  if (import.meta.client) {
    document.removeEventListener('visibilitychange', refreshVisible);
  }
});
</script>

<template>
  <header v-if="!sessionConfirmed" class="invitation-brand">
    <NuxtLink :aria-label="t('catalog.short')" :prefetch="false" to="/catalog"><UiBrandLogo alt="" :height="48" /></NuxtLink>
  </header>
  <main class="invitation-stage">
    <article v-if="invitation" aria-labelledby="invited-trip" class="invitation-card">
      <UiImage
        alt=""
        class="invitation-cover"
        loading="eager"
        :src="publicTripCover(invitation)"
      >
        <template #error><img alt="" class="invitation-cover-fallback" src="/default-trip-cover.webp"></template>
      </UiImage>
      <div class="invitation-main">
        <p class="invitation-label">{{ t('tripInvitation.title') }}</p>
        <h1 id="invited-trip">{{ invitation.title }}</h1>
        <p class="tk-muted">{{ dates }}<template v-if="invitation.trip_type"> · {{ t('catalog.types.' + invitation.trip_type) }}</template></p>
        <OrganizerLink v-if="invitation.organizer" :organizer="invitation.organizer" :self="owner" />
        <TripMeeting v-if="invitation.meeting" :meeting="invitation.meeting" />
        <div :aria-busy="loading || sending" class="invitation-decision">
          <div aria-live="polite">
            <h2 ref="resultHeading" tabindex="-1">{{ heading }}</h2>
            <p class="tk-muted">{{ explanation }}</p>
          </div>
          <p v-if="issue" class="tk-field-error" role="alert">{{ t(issue) }}</p>
          <div v-if="canAct || joined || owner" class="invitation-actions">
            <template v-if="canAct && guest">
              <NuxtLink class="tk-button tk-button-primary" :prefetch="false" :to="{ path: '/login', query: loginQuery }">{{ t('identity.login.submit') }}</NuxtLink>
              <NuxtLink class="tk-button" :prefetch="false" :to="{ path: '/register', query: loginQuery }">{{ t('identity.register.submit') }}</NuxtLink>
            </template>
            <UiButton
              v-else-if="canAct"
              ref="acceptanceButton"
              :disabled="loading || sending"
              variant="primary"
              @click="submit"
            >
              {{ t(sending ? requestMode ? 'participation.sending' : 'participation.joining' : requestMode ? 'tripInvitation.apply' : 'tripInvitation.accept') }}
            </UiButton>
            <NuxtLink
              v-else
              class="tk-button"
              :prefetch="false"
              :to="(owner ? '/trips/' : '/catalog/') + invitation.trip_id"
            >{{ t('tripInvitation.openTrip') }}</NuxtLink>
          </div>
        </div>
      </div>
    </article>
    <div
      v-else-if="loading"
      :aria-label="t('tripInvitation.loading')"
      class="invitation-card"
      role="status"
    >
      <UiSkeleton class="invitation-cover" />
      <div class="invitation-main invitation-skeleton"><UiSkeleton v-for="index in 5" :key="index" /></div>
    </div>
    <section v-else-if="status === 404 || status === 410" class="invitation-unavailable">
      <h1 ref="resultHeading" tabindex="-1">{{ t('tripInvitation.notFound') }}</h1>
      <p class="tk-muted">{{ t('tripInvitation.notFoundHint') }}</p>
      <UiBackLink
        class="tk-button tk-ui-button invitation-catalog-link"
        data-size="md"
        data-variant="primary"
        :prefetch="false"
        to="/catalog"
      >{{ t('catalog.open') }}</UiBackLink>
    </section>
    <SystemErrorState
      v-else
      compact
      heading="h1"
      :status-code="status"
      :title="t('tripInvitation.readError')"
    >
      <UiButton v-if="status && canRetryRead(status)" @click="load()">{{ t('catalog.retry') }}</UiButton>
    </SystemErrorState>
  </main>
</template>

<style scoped>
.invitation-brand { display: flex; align-items: center; min-block-size: 3.875rem; padding: var(--tk-space-1) clamp(.875rem, 2vw, 1.5rem); border-block-end: 1px solid var(--tk-line); background: var(--tk-surface); }
.invitation-stage { max-inline-size: 58.75rem; margin-inline: auto; padding: clamp(.875rem, 3vw, 2rem) clamp(.875rem, 2vw, 1.375rem); }
.invitation-card { display: grid; grid-template-columns: minmax(0, .78fr) minmax(0, 1fr); overflow: hidden; border: 1px solid var(--tk-line); border-radius: var(--tk-radius-panel); background: var(--tk-surface); }
.invitation-cover { min-block-size: 21.5rem; background: var(--tk-raised); }
.invitation-cover-fallback { inline-size: 100%; block-size: 100%; object-fit: cover; }
.invitation-main { padding: clamp(1rem, 3vw, 1.75rem); }
.invitation-main h1, .invitation-unavailable h1 { margin: var(--tk-space-1) 0 var(--tk-space-2); font-size: clamp(1.5rem, 4vw, 2.375rem); line-height: 1.15; letter-spacing: -.025em; overflow-wrap: anywhere; }
.invitation-label { color: var(--tk-accent); font-size: var(--tk-text-sm); font-weight: 650; }
.invitation-stage p { margin: 0; }
.invitation-decision { margin-block-start: var(--tk-space-4); padding-block-start: var(--tk-space-4); border-block-start: 1px solid var(--tk-line); }
.invitation-decision h2 { margin: 0 0 var(--tk-space-1); font-size: var(--tk-text-lg); }
.invitation-actions { display: flex; flex-wrap: wrap; gap: var(--tk-space-2); margin-block-start: var(--tk-space-3); }
.invitation-stage a.tk-button { text-decoration: none; }
.invitation-stage .tk-field-error { margin-block-start: var(--tk-space-2); }
.invitation-skeleton { display: grid; align-content: center; gap: var(--tk-space-3); }
.invitation-skeleton > span { block-size: var(--tk-target); }
.invitation-skeleton > span:nth-child(odd) { inline-size: 70%; }
.invitation-unavailable { max-inline-size: 36rem; margin-inline: auto; padding: clamp(1rem, 3vw, 1.75rem); border: 1px solid var(--tk-line); border-radius: var(--tk-radius-panel); background: var(--tk-surface); }
.invitation-catalog-link { margin-block-start: var(--tk-space-4); }
@media (max-width: 37.5rem) {
  .invitation-card { grid-template-columns: minmax(0, 1fr); }
  .invitation-cover { min-block-size: 8.875rem; }
  .invitation-cover-fallback { position: absolute; inset: 0; }
  .invitation-actions > * { flex: 1 1 auto; }
}
</style>
