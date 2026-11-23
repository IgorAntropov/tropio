<script setup lang="ts">
import { UiAvatar } from '@fsd/shared/ui/kit';
import { landingDays } from '../model/landing-days';
import { landingPlaces } from '../model/landing-places';
import LandingTogetherMap from './LandingTogetherMap.vue';
import { useLandingMapTransition } from './landing-map-transition';

const props = defineProps<{ dayIndex: number }>();
const emit = defineEmits<{ 'photo-credit-visible': [visible: boolean] }>();
const { locale, t } = useI18n();
const { preparationView } = useLandingMapTransition();
const { baseURL } = useRuntimeConfig().app;
const day = computed(() => landingDays[props.dayIndex]!);
const place = computed(() => landingPlaces[day.value.district]);
const dayLabelOpacity = ref(1);
const duration = computed(() => {
  const count = landingDays.length;
  const form = new Intl.PluralRules(locale.value).select(count);
  return t('catalog.daysCount.' + form, { count });
});
const occupied = 3;
const capacity = 8;
const roles = ['tourist', 'organizer'] as const;
type Role = typeof roles[number];
const selectedRole = ref<Role>('tourist');
const tablist = useTemplateRef('tablist');
const applied = ref(false);
const card = useTemplateRef('card');
const hasFocus = ref(false);
const photoCreditVisible = computed(() => {
  const view = preparationView.value;
  if (!card.value || !view || view.progress === 0) {
    return true;
  }
  return (view.departureOpacity > 0 || hasFocus.value) && card.value.getBoundingClientRect().bottom > 0;
});
watch(photoCreditVisible, visible => emit('photo-credit-visible', visible), { flush: 'post' });

function focusRole(role: Role) {
  selectedRole.value = role;
  tablist.value?.querySelector<HTMLButtonElement>('#together-' + role)?.focus({ preventScroll: true });
}

function onTabKeydown(event: KeyboardEvent) {
  const otherRole = selectedRole.value === 'tourist' ? 'organizer' : 'tourist';
  const destinations: Partial<Record<string, Role>> = {
    ArrowLeft: otherRole,
    ArrowRight: otherRole,
    Home: 'tourist',
    End: 'organizer',
  };
  const next = destinations[event.key];
  if (next && !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    focusRole(next);
  }
}
</script>

<template>
  <section id="together" aria-labelledby="together-title" :data-applied="applied || undefined">
    <span id="preparation-transition" aria-hidden="true" />
    <LandingTogetherMap :day-index="props.dayIndex" @day-label-opacity="dayLabelOpacity = $event" />
    <div class="together-layout" @focusin="hasFocus = true" @focusout="hasFocus = false">
      <header class="together-intro">
        <h2 id="together-title">{{ t('landing.together.heading') }} <span>{{ t('landing.together.headingEnd') }}</span></h2>
        <p>{{ t('landing.together.hint') }}</p>
      </header>
      <div id="together-route-space">
        <p id="together-day-label" :style="{opacity: dayLabelOpacity}">{{ t('landing.places.dayContext', { day: props.dayIndex + 1, title: t(day.titleKey) }) }}</p>
        <p id="group-walk-summary" class="together-sr">{{ t('landing.together.walkSummary', {
          origin: t(day.stopKeys[place.stopIndex]!),
          destination: t(day.stopKeys[place.stopIndex + 1]!),
        }) }}</p>
        <p aria-hidden="true" class="together-static-meeting">{{ t('landing.together.meeting') }} · {{ t(day.stopKeys[place.stopIndex + 1]!) }}</p>
      </div>
      <div class="together-sheet">
        <article ref="card" aria-labelledby="together-trip" class="together-card">
          <div class="together-trip">
            <img
              id="together-cover"
              alt=""
              class="together-cover"
              :data-portrait="place.portrait"
              decoding="async"
              height="86"
              loading="lazy"
              :src="baseURL + 'landing/places/' + place.photo"
              width="86"
            >
            <div class="together-trip-info">
              <p class="together-location">{{ t('landing.days.city') }} <span aria-hidden="true">·</span> {{ duration }}</p>
              <h3 id="together-trip">{{ t('landing.days.trip') }}</h3>
              <p class="together-host">{{ t('landing.together.host') }}</p>
            </div>
          </div>
          <div class="together-capacity-row">
            <i18n-t
              id="together-capacity"
              keypath="landing.together.capacity"
              scope="global"
              tag="span"
            >
              <template #seats><strong>{{ t('accountTrips.people', { count: occupied, total: capacity }) }}</strong></template>
            </i18n-t>
            <span aria-hidden="true" class="together-seats"><i v-for="seat in capacity" :key="seat" :class="{ occupied: seat <= occupied }" /></span>
          </div>
          <div
            ref="tablist"
            :aria-label="t('landing.together.roles')"
            class="together-role-tabs"
            role="tablist"
            @keydown="onTabKeydown"
          >
            <button
              v-for="role in roles"
              :id="'together-' + role"
              :key="role"
              :aria-controls="'together-' + role + '-panel'"
              :aria-label="role === 'organizer' && applied ? t('landing.together.organizerWithRequest') : undefined"
              :aria-selected="selectedRole === role"
              role="tab"
              :tabindex="selectedRole === role ? 0 : -1"
              type="button"
              @click="selectedRole = role"
            >
              {{ t(role === 'tourist' ? 'landing.together.tourist' : 'participation.owner') }}
              <span v-if="role === 'organizer' && applied" id="together-badge" aria-hidden="true">+1</span>
            </button>
          </div>
          <div
            id="together-tourist-panel"
            aria-labelledby="together-tourist"
            class="together-panel"
            :hidden="selectedRole !== 'tourist'"
            role="tabpanel"
          >
            <button
              id="together-apply"
              :aria-disabled="applied || undefined"
              class="together-apply"
              type="button"
              @click="applied = true"
            >
              <span>{{ t(applied ? 'participation.sent' : 'participation.apply') }}</span>
              <span aria-hidden="true" class="together-action-mark" />
            </button>
            <p v-if="!applied" id="together-terms">{{ t('landing.together.terms') }}</p>
            <button
              v-else
              id="together-inbox"
              class="together-inbox"
              type="button"
              @click="focusRole('organizer')"
            >
              {{ t('landing.together.viewRequest') }} <span aria-hidden="true">→</span>
            </button>
          </div>
          <div
            id="together-organizer-panel"
            aria-labelledby="together-organizer"
            class="together-panel"
            :hidden="selectedRole !== 'organizer'"
            role="tabpanel"
            tabindex="0"
          >
            <div class="together-inbox-heading">
              <h4>{{ t('landing.together.requests') }}</h4>
              <span id="together-count">{{ applied ? 1 : 0 }}</span>
            </div>
            <p v-if="!applied" id="together-empty">{{ t('landing.together.empty') }}</p>
            <div v-else id="together-applicant" class="together-applicant">
              <UiAvatar class="together-avatar" :name="t('landing.together.applicant')" presence="online" />
              <div><strong>{{ t('landing.together.applicant') }}</strong><span>{{ t('landing.together.pending') }}</span></div>
            </div>
          </div>
          <div id="together-announcement" class="together-sr" role="status">{{ applied ? t('landing.together.announcement') : '' }}</div>
        </article>
      </div>
    </div>
  </section>
</template>

<style scoped src="./landing-together.css"></style>
