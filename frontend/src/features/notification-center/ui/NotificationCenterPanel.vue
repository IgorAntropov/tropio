<script setup lang="ts">
import { TripMeeting } from '@fsd/entities/public-trip';
import { browserSession } from '@fsd/shared/api';
import type { NotificationItem } from '@fsd/shared/api';
import { formatCalendarPeriod } from '@fsd/shared/i18n/format-calendar-period';
import { notificationInvitationOriginKey } from '@fsd/shared/session';
import type { NotificationInvitationOrigin } from '@fsd/shared/session';
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiBackLink,
  UiButton,
  UiScrollArea,
  UiScrollPagination,
  UiSegmented,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import { SystemErrorState } from '@fsd/shared/ui/page-error';
import {
  PhCalendarCheck,
  PhChatCircle,
  PhCheckCircle,
  PhEnvelopeSimple,
  PhHeart,
  PhMapPinPlus,
  PhUserMinus,
  PhUserPlus,
  PhXCircle,
} from '@phosphor-icons/vue';
import { useNotificationCenter } from '../model/notification-center';
import NotificationSettingsDialog from './NotificationSettingsDialog.vue';

const props = defineProps<{ backTo?: string; emailTarget?: 'email' | 'chat-email' }>();
const emit = defineEmits<{ close: [] }>();
const { t, locale } = useI18n();
const route = useRoute();
const heading = useTemplateRef<HTMLElement>('heading');
const invitationOrigin = useState<NotificationInvitationOrigin | null>(notificationInvitationOriginKey, () => null);
const {
  activate, deactivate, load, markRead, open, count, page, items, filter, loading, initialLoading, loadingMore, readError, writeError, writing,
} = useNotificationCenter();
const sectionId = useId();
const settingsId = useId();
const settingsTrigger = useTemplateRef<{ $el: HTMLButtonElement }>('settingsTrigger');
const settingsOpen = ref(false);
const settingsInitialized = ref(false);
const settingsTarget = ref<typeof props.emailTarget>();
const scroll = useTemplateRef<HTMLElement>('scroll');
const date = computed(() => new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'short' }));
const notificationPresentation = {
  trip_application_created: { title: 'notificationCenter.newApplication', icon: PhUserPlus },
  trip_participant_confirmed: { title: 'notificationCenter.participationConfirmed', icon: PhCheckCircle },
  trip_application_declined: { title: 'notificationCenter.applicationDeclined', icon: PhXCircle },
  trip_participant_removed: { title: 'notificationCenter.participationRemoved', icon: PhUserMinus },
  trip_departure_cancelled: { title: 'notificationCenter.departureCancelled', icon: PhXCircle },
  trip_departure_rescheduled: { title: 'notificationCenter.departureRescheduled', icon: PhCalendarCheck },
  trip_friend_invitation: { title: 'tripFriendInvitation.title', icon: PhEnvelopeSimple },
  poi_comment: { title: 'notificationCenter.poiActivity.comment', icon: PhChatCircle },
  poi_likes: { title: 'notificationCenter.poiActivity.likes', icon: PhHeart },
  poi_trip_additions: { title: 'notificationCenter.poiActivity.tripAdditions', icon: PhMapPinPlus },
  poi_author_first_publication: { title: 'notificationCenter.poiAuthorSubscriptions.publication', icon: PhMapPinPlus },
} as const;
const readAllDisabled = computed(() => !count.value || loading.value || writing.value);
const tabs = computed(() => [
  { value: 'all', label: t('notificationCenter.all') },
  { value: 'unread', label: t('notificationCenter.unread') },
]);

function dates(start: string, end: string) {
  return formatCalendarPeriod(t, new Date(`${start}T00:00:00Z`), new Date(`${end}T00:00:00Z`));
}

function showSettings(target?: typeof props.emailTarget) {
  settingsTarget.value = target;
  settingsInitialized.value = true;
  settingsOpen.value = true;
}

function restoreSettingsFocus() {
  settingsTrigger.value?.$el.focus({ preventScroll: true });
}

async function openNotification(item: NotificationItem) {
  if (await open(item)) {
    emit('close');
  }
}

watch([() => route.fullPath, items, loading, scroll], ([path, , pending, element]) => {
  const origin = invitationOrigin.value;
  if (!origin?.focusPending || origin.path !== path || origin.viewerId !== browserSession?.profile.value?.id || pending || !element) {
    return;
  }
  const button = element.querySelector<HTMLElement>(`[data-scroll-anchor="${CSS.escape(origin.notificationId)}"] button`);
  (button ?? heading.value)?.focus({ preventScroll: true });
  invitationOrigin.value = null;
}, { flush: 'post' });

onMounted(() => {
  activate();
  watch(() => props.emailTarget, (target) => {
    if (target) {
      showSettings(target);
    }
  }, { immediate: true });
});
onBeforeUnmount(deactivate);
</script>

<template>
  <section :aria-labelledby="sectionId" class="notifications-panel" :data-page="!!backTo">
    <header class="notifications-header">
      <component
        :is="backTo ? 'h1' : 'h2'"
        :id="sectionId"
        ref="heading"
        tabindex="-1"
      >{{ t('notificationCenter.title') }}</component>
      <div class="notifications-header-actions">
        <UiButton
          ref="settingsTrigger"
          :aria-controls="settingsInitialized ? settingsId : undefined"
          aria-haspopup="dialog"
          :aria-label="t('notificationCenter.settings')"
          class="notifications-settings-trigger"
          icon-only
          variant="info"
          @click="showSettings()"
        >
          <UiIcon name="settings" />
        </UiButton>
        <UiBackLink
          v-if="backTo"
          :aria-label="t('notificationCenter.close')"
          class="tk-button tk-icon-button notifications-page-close"
          :to="backTo"
        >
          <UiIcon name="close" />
        </UiBackLink>
        <UiButton
          v-else
          :aria-label="t('notificationCenter.close')"
          class="notifications-close"
          icon-only
          variant="info"
          @click="emit('close')"
        >
          <UiIcon name="close" />
        </UiButton>
      </div>
    </header>
    <div class="notifications-controls">
      <UiScrollArea class="notifications-filters">
        <UiSegmented
          v-model="filter"
          :disabled="writing"
          :label="t('notificationCenter.filter')"
          :options="tabs"
          variant="tabs"
        />
      </UiScrollArea>
      <UiButton
        :aria-disabled="readAllDisabled || undefined"
        class="notifications-read-all"
        variant="ghost"
        @click="!readAllDisabled && markRead()"
      >{{ t('notificationCenter.readAll') }}</UiButton>
    </div>
    <div
      ref="scroll"
      class="notifications-content"
      :data-scroll-pending="initialLoading || undefined"
      data-scroll-region="notification-center"
    >
      <p v-if="writeError" class="notifications-feedback" role="alert">{{ t(`notificationCenter.${writeError}`) }}</p>
      <div v-if="initialLoading" class="notifications-skeleton" role="status">
        <span class="tk-sr-only">{{ t('notificationCenter.loading') }}</span>
        <div
          v-for="row in 3"
          :key="row"
          aria-hidden="true"
          class="notifications-skeleton-row"
        >
          <UiSkeleton />
          <div>
            <UiSkeleton />
            <UiSkeleton />
            <UiSkeleton />
          </div>
        </div>
      </div>
      <template v-else>
        <ul v-if="items.length" :aria-busy="loading || loadingMore || writing" class="notifications-list">
          <li
            v-for="item in items"
            :key="item.id"
            class="notifications-item"
            :data-scroll-anchor="item.id"
          >
            <span class="notifications-item-icon">
              <UiIcon v-if="item.kind === 'trip_meeting_reminder'" name="mapPin" />
              <component
                :is="notificationPresentation[item.kind].icon"
                v-else
                aria-hidden="true"
                focusable="false"
                size="1em"
                weight="regular"
              />
            </span>
            <div class="notifications-item-copy">
              <strong :id="item.id + '-title'">
                <template v-if="item.kind === 'trip_meeting_reminder'">{{ item.trip_title }}</template>
                <template v-else-if="'poi_name' in item">{{ t(notificationPresentation[item.kind].title, { place: item.poi_name }) }}</template>
                <template v-else>{{ t(notificationPresentation[item.kind].title) }}</template>
              </strong>
              <span v-if="'trip_title' in item" :id="item.id + '-kind'" class="notifications-item-kind">
                <template v-if="item.kind === 'trip_meeting_reminder'">{{ t(`notificationCenter.lead${item.lead_hours}`) }}</template>
                <template v-else-if="item.kind === 'trip_application_created' && item.applicant_name">{{ t('notificationCenter.applicationDescription', { name: item.applicant_name, trip: item.trip_title }) }}</template>
                <template v-else-if="item.kind === 'trip_friend_invitation' && item.organizer_name">{{ t('notificationCenter.friendInvitationDescription', { name: item.organizer_name, trip: item.trip_title }) }}</template>
                <template v-else>{{ item.trip_title }}</template>
              </span>
              <span v-else-if="item.kind === 'poi_author_first_publication'" :id="item.id + '-kind'" class="notifications-item-kind">
                {{ item.author_name || t('notificationCenter.poiAuthorSubscriptions.unknownAuthor') }}
              </span>
              <TripMeeting v-if="item.kind === 'trip_meeting_reminder'" :meeting="item.meeting" />
              <div v-if="item.kind === 'trip_departure_cancelled' || item.kind === 'trip_departure_rescheduled'" :id="item.id + '-change'" class="notifications-departure-change">
                <span v-if="item.kind === 'trip_departure_rescheduled'">
                  {{ t('notificationCenter.departureRescheduledDates', { previous: dates(item.start_date, item.end_date), next: dates(item.new_start_date, item.new_end_date) }) }}
                </span>
                <span v-else>{{ dates(item.start_date, item.end_date) }}</span>
                <span v-if="item.explanation" class="notifications-departure-explanation">{{ item.explanation }}</span>
              </div>
              <time class="notifications-item-date" :datetime="item.created_at">{{ date.format(new Date(item.created_at)) }}</time>
            </div>
            <span v-show="!item.read_at" aria-hidden="true" class="notifications-item-unread" />
            <span v-if="!item.read_at" :id="item.id + '-unread'" class="tk-sr-only">{{ t('notificationCenter.unreadItem') }}</span>
            <button
              :aria-describedby="item.kind === 'trip_departure_cancelled' || item.kind === 'trip_departure_rescheduled' ? item.id + '-change' : undefined"
              :aria-disabled="writing || undefined"
              :aria-labelledby="item.id + '-title' + ('trip_title' in item || item.kind === 'poi_author_first_publication' ? ` ${item.id}-kind` : '') + (item.read_at ? '' : ` ${item.id}-unread`)"
              class="notifications-item-open"
              type="button"
              @click="openNotification(item)"
            />
          </li>
        </ul>
        <SystemErrorState
          v-if="readError"
          compact
          :status-code="503"
          :title="t('notificationCenter.listError')"
        >
          <UiButton variant="primary" @click="load(!!page?.next_cursor)">{{ t('notificationCenter.retry') }}</UiButton>
        </SystemErrorState>
        <UiEmptyState
          v-else-if="!items.length && (!loading || page || (filter === 'unread' && count === 0))"
          class="notifications-empty"
          :description="t(filter === 'unread' ? 'notificationCenter.emptyUnread' : 'notificationCenter.empty')"
          illustration="chats"
          role="status"
          size="compact"
        />
        <UiScrollPagination
          v-if="page?.next_cursor && !readError"
          :cursor="page.next_cursor"
          :loading="loadingMore"
          :paused="loading || writing"
          :root="scroll"
          @more="load(true)"
        />
      </template>
    </div>
    <NotificationSettingsDialog
      v-if="settingsInitialized"
      :id="settingsId"
      v-model="settingsOpen"
      :email-target="settingsTarget"
      @closed="restoreSettingsFocus"
    />
  </section>
</template>

<style scoped>
.notifications-panel {
  display: flex;
  flex-direction: column;
  block-size: min(34rem, calc(100dvh - 6rem));
  padding: var(--tk-space-4);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius-panel);
  background: var(--tk-surface);
  color: var(--tk-ink);
  box-shadow: var(--tk-shadow);
}

.notifications-header,
.notifications-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--tk-space-2);
}

.notifications-header :is(h1, h2) {
  margin: 0;
  font-size: var(--tk-text-lg);
  line-height: 1.2;
}

.notifications-header-actions {
  display: flex;
  gap: var(--tk-space-1);
}

.notifications-settings-trigger,
.notifications-close,
.notifications-page-close {
  flex: 0 0 var(--tk-target);
  inline-size: var(--tk-target);
  block-size: var(--tk-target);
  color: var(--tk-accent);
}

.notifications-header .tk-icon {
  font-size: 1.125rem;
}

.notifications-controls {
  flex: none;
  align-items: end;
  padding-block-start: var(--tk-space-2);
  border-block-end: 1px solid var(--tk-line);
}

.notifications-controls > .notifications-filters.tk-scroll-area {
  overflow-y: hidden;
}

.notifications-read-all {
  --tk-control-padding: var(--tk-space-2);
  --tk-control-font: var(--tk-text-sm);
  flex: none;
  inline-size: auto;
  margin-inline-start: auto;
  white-space: nowrap;
}

.notifications-read-all[aria-disabled="true"] {
  color: var(--tk-muted);
  cursor: default;
}

.notifications-content {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-block-size: 0;
  overflow: auto;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  overscroll-behavior: contain;
}

.notifications-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.notifications-list > li + li {
  border-block-start: 1px solid var(--tk-line);
}

.notifications-item,
.notifications-skeleton-row {
  display: grid;
  grid-template-columns: 2.25rem minmax(0, 1fr) .5rem;
  align-items: start;
  gap: var(--tk-space-2);
  inline-size: 100%;
  padding: var(--tk-space-3) var(--tk-space-1);
}

.notifications-item {
  position: relative;
}

.notifications-item-open {
  position: absolute;
  inset: 0;
  inline-size: 100%;
  border: 0;
  border-radius: 0;
  background: transparent;
  text-align: start;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.notifications-item:has(.notifications-item-open:hover:not(:disabled)) {
  background: color-mix(in srgb, var(--tk-raised) 55%, var(--tk-surface));
}

.notifications-item-open:focus-visible {
  outline: 2px solid var(--tk-focus);
  outline-offset: -2px;
}

.notifications-item-icon {
  display: grid;
  place-items: center;
  aspect-ratio: 1;
  border-radius: var(--tk-radius);
  background: var(--tk-raised);
  color: var(--tk-accent);
  font-size: 1.25rem;
}

.notifications-item-copy {
  display: grid;
  min-inline-size: 0;
  gap: var(--tk-space-1);
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.notifications-item-copy strong {
  font-size: var(--tk-text-md);
}

.notifications-item-copy .trip-meeting {
  margin-block-start: 0;
}

.notifications-departure-change {
  display: grid;
  gap: var(--tk-space-1);
  font-size: var(--tk-text-sm);
}

.notifications-departure-explanation {
  white-space: pre-line;
}

.notifications-item-kind,
.notifications-item-date,
.notifications-empty {
  color: var(--tk-muted);
  font-size: var(--tk-text-sm);
}

.notifications-item-date {
  margin-block-start: var(--tk-space-1);
  font-size: var(--tk-text-xs);
}

.notifications-item-unread {
  place-self: start center;
  inline-size: .5rem;
  aspect-ratio: 1;
  margin-block-start: .4rem;
  border-radius: 50%;
  background: var(--tk-accent);
}

.notifications-empty {
  flex: 1;
}

.notifications-feedback {
  margin: 0;
  padding: var(--tk-space-5) var(--tk-space-1);
  color: var(--tk-danger);
  font-size: var(--tk-text-sm);
}

.notifications-skeleton-row {
  min-block-size: 6rem;
}

.notifications-skeleton-row + .notifications-skeleton-row {
  border-block-start: 1px solid var(--tk-line);
}

.notifications-skeleton-row > .tk-skeleton {
  aspect-ratio: 1;
  border-radius: var(--tk-radius);
}

.notifications-skeleton-row > div:not(.tk-skeleton) {
  display: grid;
  gap: var(--tk-space-2);
}

.notifications-skeleton-row > div > .tk-skeleton {
  block-size: .75rem;
  max-inline-size: 88%;
}

.notifications-skeleton-row > div > .tk-skeleton:last-child {
  max-inline-size: 42%;
}

.notifications-panel[data-page="true"] {
  block-size: calc(var(--workspace-content-height, 100dvh) - 2 * var(--tk-space-3));
  box-shadow: none;
}

@media (max-width: 767px) {
  .notifications-panel {
    padding: var(--tk-space-3);
  }
}
</style>
