<script setup lang="ts">
import { offlineTripId } from '#shared/offline-trip';
import {
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
} from 'vue';
import { TripCompletionAction } from '@fsd/features/confirm-trip-completion';
import { DraftCopyDialog } from '@fsd/features/copy-travel';
import { OpenConversationButton } from '@fsd/features/open-conversation';
import { TripPublication } from '@fsd/features/publish-trip';
import { OfflineTripDownload } from '@fsd/features/save-offline-trip';
import { TripDraftDialog } from '@fsd/features/trip-draft-dialog';
import { TripReviews } from '@fsd/features/trip-reviews';
import { TripRoster } from '@fsd/features/trip-roster';
import {
  browserSession,
  canRetryRead,
  editorApi,
  identityApi,
  IdentityResponseError,
  readFailureStatus,
} from '@fsd/shared/api';
import {
  accountTripsReturnPath,
  organizationReturnPath,
} from '@fsd/shared/session';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiBackLink,
  UiButton,
  UiSkeleton,
  UiStatus,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import { WorkspacePage } from '@fsd/shared/ui/workspace-page/index';
import type {
  TravelDraft,
  TripDraftCopyResult,
} from '@fsd/shared/api';
import {
  describeEditorError,
  editorProblemCode,
} from '@fsd/features/edit-route';
import { useTripDraftCopy } from '../model/use-trip-draft-copy';
import type { TripDraftCopyAttempt } from '../model/use-trip-draft-copy';
import {
  dayRoutePath,
  tripDraftPath,
} from '../paths';
import '@fsd/shared/ui/kit/kit.css';

const props = defineProps<{ tripId: string }>();
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const programHeadingId = useId();
const draft = shallowRef<TravelDraft | null>(null);
const organizationRestricted = computed(() => Boolean(draft.value?.organization_id && !draft.value.organization_publication_available));
const returnToOrganization = computed(() => organizationReturnPath(route.query.returnTo));
const returnPath = computed(() => returnToOrganization.value ?? accountTripsReturnPath(route.query.returnTo)
  ?? (draft.value?.organization_id ? '/trips/organizations' : '/trips'));
const returnLabel = computed(() => t(returnToOrganization.value
  ? 'organizations.departures'
  : draft.value?.organization_id ? 'organizations.title' : 'workspace.trips'));
const draftSession = ref<number>();
const ownerId = computed(() => {
  const viewerId = browserSession?.profile.value?.id;
  return browserSession?.revision() === draftSession.value ? viewerId : undefined;
});
const chatTripId = computed(() => {
  const trip = draft.value;
  if (trip && ((trip.visibility === 'public' && trip.publication_id) || trip.lifecycle === 'completed' || trip.lifecycle === 'cancelled')) {
    return trip.trip_id;
  }
  return undefined;
});
const offlineTrip = computed(() => {
  const trip = draft.value;
  if (trip?.trip_id === offlineTripId && trip.visibility === 'public' && trip.publication_id && trip.lifecycle !== 'completed') {
    return { tripId: trip.trip_id, publicationId: trip.publication_id };
  }
  return null;
});
const issue = ref('');
const readStatus = ref<number>();
const signedOut = ref(false);
const loading = ref(true);
const editing = ref(false);
const publication = useTemplateRef<InstanceType<typeof TripPublication>>('publication');
const copyLauncher = useTemplateRef<InstanceType<typeof UiButton>>('copyLauncher');
const programTitle = useTemplateRef<HTMLHeadingElement>('programTitle');
const settingsRevision = ref('');
const request = new AbortController();
const copyAttempts = useState<Map<string, TripDraftCopyAttempt>>('trip-draft-copy-attempts', () => new Map());
const copiedTrip = useState<{ viewerId: string; result: TripDraftCopyResult } | null>('copied-trip-program', () => null);
const copy = useTripDraftCopy({
  source: () => draft.value?.trip_id === props.tripId && !draft.value.organization_id && ownerId.value && !signedOut.value
    ? { viewerId: ownerId.value, tripId: draft.value.trip_id, tripRevision: draft.value.trip_revision_id }
    : null,
  signal: () => request.signal,
  request: requestCopy,
  attempts: copyAttempts,
  finish: openTripCopy,
});
const copyResult = computed(() => copiedTrip.value?.viewerId === ownerId.value && copiedTrip.value?.result.trip_id === props.tripId
  ? copiedTrip.value.result
  : undefined);
const copyWarnings = computed(() => {
  const result = copyResult.value;
  if (!result) {
    return [];
  }
  const warnings: string[] = [];
  if (result.omitted_poi_count) {
    warnings.push('Некоторые места не перенеслись в черновик.');
  }
  if (result.omitted_photo_count) {
    warnings.push('Некоторые фотографии не перенеслись в черновик.');
  }
  if (result.cover_omitted) {
    warnings.push('Обложка не перенеслась в черновик.');
  }
  if (result.ferry_day_numbers.length) {
    const days = result.ferry_day_numbers;
    warnings.push(`Проверь расписание переправ на новых датах. ${days.length === 1 ? 'День' : 'Дни'} ${days.join(', ')}.`);
  }
  return warnings;
});
let movedCopyFocus = false;

function denied(error: unknown) {
  draft.value = null;
  failure(error);
}

function acceptSettings(saved: TravelDraft) {
  if (draft.value?.trip_revision_id !== saved.trip_revision_id) {
    settingsRevision.value = saved.trip_revision_id;
  }
  draft.value = saved;
}

function failure(error: unknown) {
  if (request.signal.aborted) {
    return;
  }
  signedOut.value = editorProblemCode(error) === 'SESSION_REQUIRED';
  readStatus.value = signedOut.value ? undefined : readFailureStatus(error);
  issue.value = describeEditorError(error);
}

async function requestCopy<T>(viewerId: string, send: (csrf: string) => Promise<T>, signal: AbortSignal) {
  async function sendWithSession() {
    const profile = await identityApi.me(signal);
    signal.throwIfAborted();
    if (profile.id !== viewerId || ownerId.value !== viewerId) {
      throw new IdentityResponseError(401, 'SESSION_REQUIRED');
    }
    return send(profile.csrf_token);
  }
  try {
    return await sendWithSession();
  }
  catch (error) {
    if (signal.aborted || editorProblemCode(error) !== 'CSRF_REJECTED') {
      throw error;
    }
    browserSession?.invalidateProfile();
    return sendWithSession();
  }
}

function openTripCopy(result: TripDraftCopyResult | undefined) {
  const viewerId = ownerId.value;
  if (result && viewerId) {
    copiedTrip.value = { viewerId, result };
    void router.push({ path: tripDraftPath(result.trip_id), query: { returnTo: '/trips?collection=created' } }).catch(() => undefined);
  }
}

async function closeTripCopy() {
  copy.close();
  await nextTick();
  copyLauncher.value?.$el.focus({ preventScroll: true });
}

async function refreshTripCopy() {
  copy.close();
  await load();
  copyLauncher.value?.$el.focus({ preventScroll: true });
}

async function load() {
  loading.value = true;
  issue.value = '';
  readStatus.value = undefined;
  signedOut.value = false;
  const revision = browserSession?.revision();
  draftSession.value = undefined;
  try {
    draft.value = await editorApi.getTrip(props.tripId, request.signal);
    draftSession.value = revision;
  }
  catch (error) {
    if (draft.value?.organization_id) {
      draft.value = null;
    }
    failure(error);
  }
  finally {
    loading.value = false;
  }
  if (!request.signal.aborted && draft.value && copyResult.value && !movedCopyFocus) {
    movedCopyFocus = true;
    await nextTick();
    programTitle.value?.focus({ preventScroll: true });
  }
}

function leaveTripCopy() {
  if (copy.state.value?.status !== 'done') {
    copy.close();
  }
}

onBeforeRouteLeave(leaveTripCopy);
onBeforeRouteUpdate((to, from) => {
  if (to.path !== from.path) {
    leaveTripCopy();
  }
});
onMounted(() => {
  void load();
});
onBeforeUnmount(() => request.abort());
</script>

<template>
  <WorkspacePage class="trip-workspace" :data-scroll-pending="loading || undefined">
    <SystemErrorState
      v-if="readStatus && !draft"
      class="trip-workspace__unavailable"
      heading="h1"
      :status-code="readStatus"
    >
      <button
        v-if="canRetryRead(readStatus)"
        class="tk-button tk-button-primary"
        type="button"
        @click="load()"
      >{{ t('catalog.retry') }}</button>
      <UiBackLink class="tk-button" :to="returnPath">{{ returnLabel }}</UiBackLink>
    </SystemErrorState>
    <div v-else class="workspace-page-body trip-workspace__content">
      <UiBackLink class="trip-workspace__back" :to="returnPath">
        ← {{ returnLabel }}
      </UiBackLink>
      <header v-if="loading && !draft" aria-hidden="true" class="trip-workspace__header">
        <UiSkeleton class="workspace-page-title trip-workspace__skeleton-title" />
        <UiSkeleton class="trip-workspace__skeleton-settings" />
      </header>
      <header v-else class="trip-workspace__header">
        <h1 ref="programTitle" class="workspace-page-title" tabindex="-1">{{ draft?.title || t('tripDrafts.programTitle') }}</h1>
        <div v-if="draft" class="trip-workspace__actions">
          <OpenConversationButton
            v-if="chatTripId && ownerId"
            class="trip-workspace__chat"
            kind="trip"
            :target-id="chatTripId"
            :viewer-id="ownerId"
          />
          <UiButton
            :aria-label="t('tripDrafts.settings')"
            class="trip-workspace__settings"
            :disabled="publication?.locked"
            @click="editing = true"
          >
            <span class="trip-workspace__settings-title">{{ t('tripDrafts.settings') }}</span>
            <span class="trip-workspace__settings-short">{{ t('tripDrafts.settingsShort') }}</span>
          </UiButton>
          <UiButton
            v-if="copy.canOpen.value"
            ref="copyLauncher"
            :disabled="loading || editing || publication?.locked"
            variant="ghost"
            @click="copy.open"
          >{{ copy.pending.value ? 'Проверить копию поездки' : 'Копировать поездку' }}</UiButton>
        </div>
      </header>
      <TripDraftDialog
        v-if="draft"
        v-model="editing"
        :draft="draft"
        @saved="acceptSettings"
      />
      <DraftCopyDialog
        v-if="copy.state.value"
        pending-label="Копируем поездку…"
        photo-label="Перенести мои фото и обложку"
        refresh-label="Обновить программу"
        :state="copy.state.value"
        title="Копировать поездку"
        @close="closeTripCopy"
        @confirm="copy.confirm"
        @open="openTripCopy(copy.state.value.result)"
        @photos="copy.changePhotos"
        @refresh="refreshTripCopy"
      >
        Все дни поездки попадут в новый приватный черновик. Даты нужно будет указать заново.
      </DraftCopyDialog>
      <div v-if="draft && copyResult" class="trip-workspace__copy-result">
        <UiStatus tone="success">Копия поездки создана</UiStatus>
        <UiStatus v-for="warning in copyWarnings" :key="warning" tone="warning">{{ warning }}</UiStatus>
      </div>
      <p v-if="issue" class="trip-workspace__message" role="alert">{{ issue }}</p>
      <NuxtLink v-if="signedOut" class="tk-button tk-button-primary" :to="{ path: '/login', query: { returnTo: route.fullPath } }">{{ t('identity.login.submit') }}</NuxtLink>
      <button
        v-else-if="issue"
        class="tk-button"
        :disabled="loading"
        type="button"
        @click="load()"
      >Повторить</button>
      <template v-if="loading && !draft">
        <span class="tk-sr-only" role="status">{{ t('tripDrafts.loading') }}</span>
        <div aria-hidden="true" class="trip-workspace__layout trip-workspace__loading">
          <div class="trip-workspace__placeholder">
            <UiSkeleton class="trip-workspace__skeleton-day" />
            <UiSkeleton />
            <UiSkeleton class="trip-workspace__skeleton-route" />
          </div>
          <div class="trip-workspace__column">
            <div v-for="panel in 3" :key="panel" class="trip-workspace__placeholder">
              <UiSkeleton class="trip-workspace__skeleton-section" />
              <UiSkeleton />
              <UiSkeleton class="trip-workspace__skeleton-control" />
            </div>
          </div>
        </div>
      </template>
      <div v-else-if="draft" class="trip-workspace__layout" :data-organization-draft="organizationRestricted || undefined">
        <div class="trip-workspace__column">
          <OfflineTripDownload v-if="offlineTrip" :key="offlineTrip.publicationId" v-bind="offlineTrip" />
          <section :aria-labelledby="programHeadingId" class="trip-workspace__program">
            <h2 :id="programHeadingId" class="tk-section-title">{{ t('catalog.program') }}</h2>
            <ul v-if="draft.days.length" class="trip-workspace__list">
              <li v-for="day in draft.days" :key="day.day_id">
                <div>
                  <strong>День {{ day.position }}</strong>
                  <p v-if="day.description">{{ day.description }}</p>
                </div>
                <NuxtLink class="tk-button" :to="dayRoutePath(draft.trip_id, day.day_id)">
                  {{ day.route_id ? 'Открыть маршрут' : 'Построить маршрут' }}
                </NuxtLink>
              </li>
            </ul>
            <UiEmptyState
              v-else
              :description="t('tripDrafts.noDays')"
              illustration="route"
              size="compact"
            />
          </section>
          <TripReviews
            v-if="!draft.organization_id && draft.lifecycle === 'completed' && draft.visibility === 'public' && draft.publication_id"
            :key="draft.trip_id"
            :title="draft.title"
            :trip-id="draft.trip_id"
          />
        </div>
        <div v-if="!organizationRestricted" class="trip-workspace__column">
          <TripRoster
            :invitations="!draft.organization_id"
            :published="draft.publication_id !== null && draft.visibility === 'public'"
            :revision="draft.trip_revision_id"
            :title="draft.title"
            :trip-id="draft.trip_id"
          />
          <TripCompletionAction v-if="!draft.organization_id && draft.lifecycle === 'completed'" :trip-id="draft.trip_id" />
          <TripPublication
            :key="settingsRevision || draft.trip_id"
            ref="publication"
            :draft="draft"
            @denied="denied"
            @refresh="draft = $event"
          />
        </div>
      </div>
    </div>
  </WorkspacePage>
</template>

<style scoped>
.trip-workspace__unavailable { min-block-size: 100%; }
.trip-workspace__content { container-type: inline-size; max-inline-size: 84rem; margin-inline: auto; overflow-wrap: anywhere; }
.trip-workspace__header, .trip-workspace__layout, .trip-workspace__column { display: grid; align-content: start; min-inline-size: 0; gap: var(--tk-space-4); }
.trip-workspace__header { align-items: center; margin-block-end: var(--tk-space-5); }
.trip-workspace__actions { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: flex-start; gap: var(--tk-space-2); }
.trip-workspace__settings { inline-size: auto; max-inline-size: 100%; }
.trip-workspace__settings-short { display: none; }
.trip-workspace__placeholder { display: grid; align-content: start; gap: var(--tk-space-3); padding: var(--tk-space-4); border: 1px solid var(--tk-line); border-radius: var(--tk-radius); background: var(--tk-surface); }
.trip-workspace__loading { align-items: start; }
.trip-workspace__skeleton-title { inline-size: min(100%, 26rem); block-size: 1.16em; }
.trip-workspace__skeleton-settings { inline-size: min(100%, 14.5rem); block-size: var(--tk-target); }
.trip-workspace__skeleton-day { inline-size: 4rem; }
.trip-workspace__skeleton-route { inline-size: min(100%, 11rem); block-size: var(--tk-target); }
.trip-workspace__skeleton-section { inline-size: min(100%, 12rem); block-size: 1.25rem; }
.trip-workspace__skeleton-control { block-size: var(--tk-target); }
.trip-workspace__back { color: var(--tk-accent); font-weight: 650; text-decoration: none; }
.trip-workspace__back + .trip-workspace__header { margin-block-start: var(--tk-space-3); }
.trip-workspace__program { display: grid; gap: var(--tk-space-2); }
.trip-workspace__list { list-style: none; display: grid; gap: .75rem; margin: 0; padding: 0; }
.trip-workspace__list li { display: flex; justify-content: space-between; flex-wrap: wrap; align-items: center; gap: .75rem; padding: 1rem; border: 1px solid var(--tk-line); border-radius: var(--tk-radius); background: var(--tk-surface); }
.trip-workspace__list p { margin: .35rem 0 0; white-space: pre-wrap; color: var(--tk-muted); }
.trip-workspace :deep(a.tk-button) { text-decoration: none; }
.trip-workspace__message { color: var(--tk-danger); }
.trip-workspace__copy-result { display: grid; justify-items: start; gap: var(--tk-space-2); margin-block-end: var(--tk-space-4); }
@container (max-width: 35rem) or (min-width: 60rem) {
  .trip-workspace__chat:has(> button) :deep(.tk-field-error) {
    contain: inline-size;
    inline-size: 100%;
  }
}
@container (max-width: 35rem) {
  .trip-workspace__actions:has(> .trip-workspace__chat > button) > :is(.trip-workspace__chat, .trip-workspace__settings) {
    flex: 1 0 auto;
    max-inline-size: 100%;
  }
  .trip-workspace__actions:has(> .trip-workspace__chat > button) :deep(.tk-ui-button) {
    --tk-control-padding: var(--tk-space-2);
  }
  .trip-workspace__actions:has(> .trip-workspace__chat > button) .trip-workspace__settings-title { display: none; }
  .trip-workspace__actions:has(> .trip-workspace__chat > button) .trip-workspace__settings-short { display: inline; }
}
@container (min-width: 60rem) {
  .trip-workspace__header, .trip-workspace__layout { grid-template-columns: minmax(0, 1fr) minmax(23rem, 26rem); gap: var(--tk-space-5); }
  .trip-workspace__layout[data-organization-draft] { grid-template-columns: minmax(0, 1fr); }
  .trip-workspace__actions > :is(.trip-workspace__chat, .trip-workspace__settings) {
    flex: 1 0 auto;
    max-inline-size: 100%;
  }
  .trip-workspace__skeleton-settings { inline-size: 100%; }
}
</style>
