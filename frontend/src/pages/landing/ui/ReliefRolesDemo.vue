<script setup lang="ts">
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiAvatar,
  UiButton,
  UiDialog,
  UiSegmented,
  UiSelect,
  UiStatus,
} from '@fsd/shared/ui/kit';
import type { WeekendInterest } from '../model/landing-weekend';
import {
  weekendFirstVisit,
  weekendSchedule,
} from '../model/landing-weekend';
import type {
  DemoApplication,
  DemoPlan,
} from '../model/relief-demo-plan';
import travelerAvatar from './assets/feed-anya.webp';

type DepartureDate = '19' | '26';
defineProps<{ assistantPlan: DemoPlan | null }>();
const { t } = useI18n();
const roles = ['traveler', 'organizer', 'company'] as const;
const role = defineModel<string>('role', { required: true });
const application = defineModel<DemoApplication>('application', { required: true });
const activityInterest = defineModel<WeekendInterest>('activity', { required: true });
const occupied = computed(() => application.value === 'accepted' ? 4 : 3);
const editing = ref(false);
const editButton = useTemplateRef('editButton');
const travelerTitle = useTemplateRef('travelerTitle');
const organizerTitle = useTemplateRef('organizerTitle');
const editActivity = ref<readonly string[]>([]);
const departure = ref<string>('19');
const departures = ref<Partial<Record<DepartureDate, WeekendInterest>>>({});
const draftAnnouncement = ref('');
const ready = ref(false);

onMounted(() => {
  ready.value = true;
});

const roleOptions = computed(() => roles.map(value => ({
  value,
  label: t(`reliefRoles.role.${value}`),
})));
const interests = ['nature', 'museums'] as const;
const saturday = weekendSchedule.saturday;
const activityNames = computed(() => Object.fromEntries(interests.map(value => [
  value,
  t(`landing.assistant.places.${weekendFirstVisit[value].place}.name`),
])));
const pendingActivity = computed(() => interests.find(interest => interest === editActivity.value[0]));
const activityOptions = computed(() => interests.map(value => ({
  value,
  label: activityNames.value[value]!,
})));
const itinerary = computed(() => saturday
  .filter(event => event.kind === 'departure' || event === weekendFirstVisit || event.kind === 'checkin')
  .map(event => ({
    time: event.time,
    label: event === weekendFirstVisit
      ? activityNames.value[activityInterest.value]!
      : t(`landing.assistant.actions.${event[activityInterest.value].action}`),
  })));
const dateOptions = computed(() => [
  { value: '19', label: t('reliefRoles.dateOne') },
  { value: '26', label: t('reliefRoles.dateTwo') },
]);
const activeDate = computed<DepartureDate>(() => departure.value === '26' ? '26' : '19');
const drafts = computed(() => (['19', '26'] as const).flatMap((date) => {
  const interest = departures.value[date];
  return interest ? [{ date, label: dateLabel(date), activity: activityNames.value[interest] }] : [];
}));
const applicationTone = computed(() => application.value === 'accepted' ? 'success' : 'muted');

function dateLabel(date: DepartureDate) {
  return t(date === '19' ? 'reliefRoles.dateSpanOne' : 'reliefRoles.dateSpanTwo');
}

function apply() {
  if (application.value === 'idle') {
    application.value = 'pending';
    void nextTick(() => travelerTitle.value?.focus({ preventScroll: true }));
  }
}

function accept() {
  if (application.value === 'pending') {
    application.value = 'accepted';
    void nextTick(() => organizerTitle.value?.focus({ preventScroll: true }));
  }
}

function edit() {
  editActivity.value = [activityInterest.value];
  editing.value = true;
}

function saveActivity() {
  if (pendingActivity.value) {
    activityInterest.value = pendingActivity.value;
    editing.value = false;
  }
}

function createDeparture() {
  const date = activeDate.value;
  if (!departures.value[date]) {
    departures.value[date] = activityInterest.value;
    draftAnnouncement.value = t('reliefRoles.draftCreated', { date: dateLabel(date) });
  }
}
</script>

<template>
  <div class="role-demo">
    <header class="roles-heading">
      <div>
        <h2 id="relief-roles-title">{{ t('reliefRoles.heading') }}</h2>
        <p>{{ t('reliefRoles.intro') }}</p>
      </div>
      <UiSegmented
        v-model="role"
        class="roles-switch"
        :disabled="!ready"
        :label="t('reliefRoles.selector')"
        :options="roleOptions"
      />
    </header>

    <div class="roles-workspace">
      <aside :aria-label="t('landing.assistant.trip')" class="roles-trip">
        <div class="roles-trip-head">
          <div class="roles-route-icon"><UiIcon name="route" /></div>
          <div>
            <p>{{ t(assistantPlan ? 'reliefRoles.planSource' : 'reliefRoles.stage') }}</p>
            <h3>{{ t('landing.assistant.trip') }}</h3>
            <p>{{ t('reliefRoles.route') }} <span aria-hidden="true">·</span> {{ t('reliefRoles.duration') }}</p>
          </div>
        </div>
        <div class="roles-trip-program">
          <h4>{{ t('reliefRoles.weekendProgram') }}</h4>
          <ol aria-live="polite" class="roles-timeline">
            <li v-for="stop in itinerary" :key="stop.time">
              <time :datetime="stop.time">{{ stop.time }}</time>
              <span>{{ stop.label }}</span>
            </li>
          </ol>
        </div>
      </aside>

      <div class="roles-pane" :data-role="role">
        <template v-if="role === 'traveler'">
          <div class="roles-copy">
            <h3 ref="travelerTitle" tabindex="-1">{{ t('reliefRoles.travelerTitle') }}</h3>
            <p>{{ t('reliefRoles.travelerText') }}</p>
          </div>
          <div class="roles-section">
            <div class="roles-section-heading">
              <h4>{{ t('reliefRoles.application') }}</h4>
              <span>{{ t('tripRoster.capacity', { n: occupied, limit: 6 }) }}</span>
            </div>
            <UiButton
              v-if="application === 'idle'"
              :disabled="!ready"
              variant="primary"
              @click="apply()"
            >
              {{ t('reliefRoles.apply') }}
            </UiButton>
            <template v-else>
              <UiStatus :tone="applicationTone">{{ t(application === 'accepted' ? 'reliefRoles.participating' : 'reliefRoles.applied') }}</UiStatus>
              <p>{{ t(application === 'accepted' ? 'reliefRoles.participatingHint' : 'reliefRoles.appliedHint') }}</p>
            </template>
          </div>
        </template>

        <template v-else-if="role === 'organizer'">
          <div class="roles-copy">
            <h3 ref="organizerTitle" tabindex="-1">{{ t('reliefRoles.organizerTitle') }}</h3>
            <p>{{ t('reliefRoles.organizerText') }}</p>
          </div>
          <div class="roles-section">
            <div class="roles-section-heading">
              <h4>{{ t('tripRoster.title') }}</h4>
              <span>{{ t('tripRoster.capacity', { n: occupied, limit: 6 }) }}</span>
            </div>
            <p v-if="application === 'idle'">{{ t('tripRoster.noRequests') }}</p>
            <div v-else class="roles-person">
              <UiAvatar :name="t('landing.together.applicant')" presence="online" :src="travelerAvatar" />
              <div>
                <strong aria-hidden="true">{{ t('landing.together.applicant') }}</strong>
                <UiStatus :tone="applicationTone">{{ t(application === 'pending' ? 'reliefRoles.requestLabel' : 'reliefRoles.memberLabel') }}</UiStatus>
              </div>
              <UiButton v-if="application === 'pending'" variant="primary" @click="accept()">{{ t('reliefRoles.accept') }}</UiButton>
            </div>
          </div>
          <div class="roles-section">
            <h4>{{ t('reliefRoles.program') }}</h4>
            <div class="roles-program-action">
              <p>{{ activityNames[activityInterest] }}</p>
              <div ref="editButton">
                <UiButton variant="secondary" @click="edit()">
                  <template #leading><UiIcon name="edit" /></template>{{ t('reliefRoles.change') }}
                </UiButton>
              </div>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="roles-copy">
            <h3>{{ t('reliefRoles.companyTitle') }}</h3>
            <p>{{ t('reliefRoles.companyText') }}</p>
          </div>
          <div class="roles-section">
            <h4>{{ t('reliefRoles.departureDate') }}</h4>
            <div class="roles-program-action">
              <UiSegmented
                v-model="departure"
                class="roles-date"
                :label="t('reliefRoles.departureDate')"
                :options="dateOptions"
              />
              <UiButton :disabled="!!departures[activeDate]" variant="primary" @click="createDeparture()">
                {{ t(departures[activeDate] ? 'reliefRoles.draftExists' : 'reliefRoles.createDeparture') }}
              </UiButton>
            </div>
            <span class="tk-sr-only" role="status">{{ draftAnnouncement }}</span>
          </div>
          <div v-if="drafts.length" class="roles-section">
            <h4>{{ t('reliefRoles.drafts') }}</h4>
            <ul class="roles-drafts">
              <li v-for="draft in drafts" :key="draft.date">
                <div><strong>{{ draft.label }}</strong><p>{{ draft.activity }}</p></div>
                <UiStatus tone="muted">{{ t('reliefRoles.draft') }}</UiStatus>
              </li>
            </ul>
          </div>
        </template>
      </div>
    </div>

    <div class="roles-links">
      <a class="tk-text-link" href="#demo">{{ t('reliefRoles.back') }}</a>
      <a class="tk-text-link" href="#chat">{{ t('reliefChat.open') }}</a>
    </div>

    <UiDialog
      v-model="editing"
      :title="t('reliefRoles.changeTitle')"
      @closed="editButton?.querySelector('button')?.focus()"
    >
      <div class="roles-edit">
        <UiSelect v-model="editActivity" :label="t('reliefRoles.changeLabel')" :options="activityOptions" />
        <UiButton :disabled="!pendingActivity || pendingActivity === activityInterest" variant="primary" @click="saveActivity()">{{ t('reliefRoles.saveStop') }}</UiButton>
      </div>
    </UiDialog>
  </div>
</template>

<style scoped src="@fsd/pages/landing/ui/relief-roles.css"></style>
