<script setup lang="ts">
import { UiAvatar } from '@fsd/shared/ui/kit';
import { landingDays } from '../model/landing-days';
import { landingPlaces } from '../model/landing-places';
import {
  weekendDays,
  weekendInterests,
  weekendSchedule,
} from '../model/landing-weekend';
import type {
  WeekendDay,
  WeekendInterest,
} from '../model/landing-weekend';
import brand from './assets/brand-light.svg';
import annaAvatar from './assets/feed-anya.webp';
import ilyaAvatar from './assets/feed-ilya.webp';
import LandingPlaceCredit from './LandingPlaceCredit.vue';

const { t } = useI18n();
const { app: { baseURL }, public: { appUrl } } = useRuntimeConfig();
const asset = (path: string) => baseURL + path;
const application = (path: string) => appUrl ? new URL(path, appUrl).href : path;
const login = application('/login');
const catalog = application('/catalog');
const trips = application('/trips');
const walk = landingDays[0];
const photo = landingPlaces[walk.district];
const map = asset('landing/tomsk-walk.webp');

const gear = ['water', 'raincoat', 'snack', 'charger'] as const;
const inventoryView = ref<'packing' | 'personal'>('packing');
const packed = ref<(typeof gear[number])[]>([]);
const personalGear = [
  { category: 'landing.mobile.clothing', item: 'landing.preparation.items.raincoat' },
  { category: 'landing.mobile.electronics', item: 'landing.preparation.items.charger' },
  { category: 'landing.mobile.kitchen', item: 'landing.mobile.thermos' },
];

const participants = [
  {
    name: 'landing.feed.hostName',
    image: ilyaAvatar,
    message: 'landing.chat.congratulations',
    presence: undefined,
  },
  {
    name: 'landing.together.applicant',
    image: annaAvatar,
    message: 'landing.chat.invitation',
    presence: 'online',
  },
] as const;
const interactive = ref(false);
const draft = ref('');
const draftTouched = ref(false);
const replies = ref<string[]>([]);
const canReply = computed(() => interactive.value && !!draft.value.trim());
const invalidReply = computed(() => draftTouched.value && !draft.value.trim());
const log = useTemplateRef('log');
const field = useTemplateRef('reply');
let editedReply = false;

function validateReply() {
  draftTouched.value = editedReply;
}

async function send() {
  if (!canReply.value) {
    return;
  }
  replies.value.push(draft.value.trim());
  draft.value = '';
  editedReply = false;
  draftTouched.value = false;
  await nextTick();
  log.value?.scrollTo({ top: log.value.scrollHeight, behavior: 'instant' });
  field.value?.focus({ preventScroll: true });
}

const day = ref<WeekendDay>('saturday');
const interest = ref<WeekendInterest>('nature');
const planTimes = { saturday: ['06:00', '11:00', '14:30', '17:00'], sunday: ['08:30', '10:00', '14:45', '17:30'] };
const planLabels: Record<string, string> = {
  outbound: 'landing.mobile.departure',
  embankment: 'landing.mobile.embankment',
  hotel: 'landing.mobile.checkin',
  hotelBreakfast: 'landing.assistant.actions.hotelBreakfast',
  forest: 'landing.mobile.forest',
  back: 'landing.mobile.return',
};
const itinerary = computed(() => weekendSchedule[day.value]
  .filter(({ time }) => planTimes[day.value].includes(time))
  .map(({ time, [interest.value]: { place } }) => ({ time, label: planLabels[place] ?? `landing.assistant.places.${place}.name` })));

const copyrightStartYear = 2026;
const copyrightYear = useState('landing-copyright-year', () => new Date().getFullYear());
const copyrightYears = computed(() => copyrightYear.value > copyrightStartYear
  ? `${copyrightStartYear}–${copyrightYear.value}`
  : String(copyrightStartYear));

onMounted(() => {
  copyrightYear.value = new Date().getFullYear();
  interactive.value = true;
});
</script>

<template>
  <main class="mobile-landing">
    <section aria-labelledby="mobile-landing-title" class="hero">
      <img
        alt=""
        class="mountains"
        fetchpriority="high"
        height="941"
        :src="asset('landing/mountains.webp')"
        width="1672"
      >
      <header class="container masthead">
        <img
          :alt="t('productName')"
          height="46"
          :src="brand"
          width="90"
        >
        <NuxtLink
          class="login"
          :external="!!appUrl"
          no-prefetch
          :to="login"
        >
          {{ t('identity.login.submit') }} <span aria-hidden="true" class="arrow arrow-up" />
        </NuxtLink>
      </header>
      <div class="container intro">
        <h1 id="mobile-landing-title">{{ t('landing.headline') }}</h1>
        <p>{{ t('landing.mobile.description') }}</p>
        <NuxtLink
          class="button button-light"
          :external="!!appUrl"
          no-prefetch
          :to="catalog"
        >
          {{ t('catalog.search') }} <span aria-hidden="true" class="arrow" />
        </NuxtLink>
      </div>
    </section>

    <section id="days" aria-labelledby="mobile-route-title" class="container route">
      <h2 id="mobile-route-title">{{ t('landing.mobile.route') }}</h2>
      <p class="route-description">
        {{ t(walk.titleKey) }} <span class="route-distance"><span aria-hidden="true">· </span>{{ t('landing.mobile.walkingDistance', { distance: walk.distanceMetres }) }}</span>
      </p>
      <figure class="route-map">
        <img
          :alt="t('landing.mobile.map')"
          decoding="async"
          height="400"
          loading="lazy"
          :src="map"
          width="700"
        >
        <figcaption><a href="https://www.openstreetmap.org/copyright" rel="noopener noreferrer" target="_blank">© OpenStreetMap</a></figcaption>
      </figure>
      <ol :aria-label="t('landing.days.stops')" class="stops">
        <li v-for="(stop, index) in walk.stopKeys" :key="stop">
          <details v-if="index === photo.stopIndex" id="places" class="place">
            <summary><span aria-hidden="true" class="stop-number">{{ index + 1 }}</span> {{ t(stop) }}</summary>
            <figure class="place-photo">
              <img
                :alt="t(photo.altKey)"
                decoding="async"
                height="840"
                loading="lazy"
                :src="asset(`landing/places/${photo.photo}`)"
                width="1120"
              >
              <figcaption><LandingPlaceCredit :place="photo" prefix="thumbnail" /></figcaption>
            </figure>
          </details>
          <template v-else><span aria-hidden="true" class="stop-number">{{ index + 1 }}</span> {{ t(stop) }}</template>
        </li>
      </ol>
    </section>

    <section id="preparation" aria-labelledby="mobile-inventory-title" class="container chapter dark">
      <h2 id="mobile-inventory-title">{{ t('landing.preparation.heading') }} <span>{{ t('landing.preparation.headingEnd') }}</span></h2>
      <p class="chapter-note">{{ t('landing.mobile.inventoryHint') }}</p>
      <div id="inventory" class="sheet inventory-sheet">
        <fieldset :aria-label="t('landing.mobile.inventory')" class="segments" :disabled="!interactive">
          <label><input
            v-model="inventoryView"
            name="inventory-view"
            type="radio"
            value="packing"
          ><span>{{ t('landing.mobile.packing') }}</span></label>
          <label><input
            v-model="inventoryView"
            name="inventory-view"
            type="radio"
            value="personal"
          ><span>{{ t('tripDrafts.gear.personal') }}</span></label>
        </fieldset>
        <div v-show="inventoryView === 'packing'">
          <div class="sheet-heading">
            <h3 id="mobile-checklist-title">{{ t('tripDrafts.gear.title') }}</h3>
            <output id="mobile-packed-count">{{ t('landing.mobile.packed', { count: packed.length, total: gear.length }) }}</output>
          </div>
          <progress
            aria-labelledby="mobile-packed-count"
            class="packed-progress"
            :max="gear.length"
            :value="packed.length"
          />
          <fieldset aria-labelledby="mobile-checklist-title" class="checklist" :disabled="!interactive">
            <label v-for="item in gear" :key="item">
              <input v-model="packed" type="checkbox" :value="item">{{ t(`landing.preparation.items.${item}`) }}
            </label>
          </fieldset>
        </div>
        <div v-show="inventoryView === 'personal'" class="personal">
          <h3>{{ t('landing.mobile.personal') }}</h3>
          <ul class="personal-items">
            <li v-for="item in personalGear" :key="item.category"><strong>{{ t(item.category) }}</strong><span>{{ t(item.item) }}</span></li>
          </ul>
        </div>
      </div>
      <aside id="offline" aria-labelledby="mobile-offline-title" class="offline">
        <div><h3 id="mobile-offline-title">{{ t('landing.mobile.offlineTitle') }}</h3><p>{{ t('landing.mobile.offlineMap') }}</p></div>
        <a class="minor-button" download="tomsk-walk.webp" :href="map">{{ t('landing.mobile.download') }}</a>
      </aside>
    </section>

    <section id="chat" aria-labelledby="mobile-chat-title" class="container chapter social">
      <h2 id="mobile-chat-title">{{ t('landing.mobile.socialTitle') }}</h2>
      <p class="chapter-note">{{ t('landing.mobile.socialHint') }}</p>
      <article id="feed" :aria-label="t('landing.mobile.feed')" class="feed-summary">
        <UiAvatar
          class="feed-avatar"
          :name="t('landing.together.applicant')"
          presence="online"
          :src="annaAvatar"
        />
        <div><strong>{{ t('landing.together.applicant') }}</strong><p>{{ t('landing.mobile.achievement') }}</p></div>
      </article>
      <div class="sheet chat-sheet">
        <header class="chat-header">
          <span class="muted">{{ t('landing.mobile.chatTitle') }}</span>
          <h3>{{ t('landing.days.trip') }}</h3>
        </header>
        <div
          ref="log"
          :aria-label="t('landing.mobile.chatLog')"
          class="chat-log"
          role="log"
        >
          <div v-for="participant in participants" :key="participant.name" class="message">
            <UiAvatar
              class="chat-avatar"
              :name="t(participant.name)"
              :presence="participant.presence"
              :src="participant.image"
            />
            <div class="bubble"><strong>{{ t(participant.name) }}</strong><p>{{ t(participant.message) }}</p></div>
          </div>
          <div v-for="(message, index) in replies" :key="index" class="message outgoing">
            <div class="bubble"><p>{{ message }}</p><span class="muted">{{ t('landing.mobile.sent') }}</span></div>
          </div>
        </div>
        <form class="chat-form" @submit.prevent="send">
          <input
            ref="reply"
            v-model="draft"
            :aria-describedby="invalidReply ? 'mobile-reply-error' : undefined"
            :aria-invalid="invalidReply || undefined"
            :aria-label="t('landing.mobile.replyField')"
            autocomplete="off"
            :disabled="!interactive"
            maxlength="280"
            :placeholder="t('landing.mobile.replyPlaceholder')"
            required
            @blur="validateReply"
            @input="editedReply = true"
          >
          <button class="minor-button solid" :disabled="!canReply" type="submit">{{ t('landing.mobile.reply') }}</button>
          <p v-if="invalidReply" id="mobile-reply-error" class="reply-error">{{ t('landing.chat.empty') }}</p>
        </form>
      </div>
    </section>

    <section id="assistant" aria-labelledby="mobile-assistant-title" class="container chapter assistant">
      <h2 id="mobile-assistant-title">{{ t('landing.assistant.title') }}</h2>
      <p class="chapter-note">{{ t('landing.mobile.assistantHint') }}</p>
      <article aria-labelledby="mobile-plan-title" class="sheet plan">
        <header class="plan-header">
          <p>{{ t('landing.assistant.draft') }} · {{ t('landing.assistant.duration') }}</p>
          <h3 id="mobile-plan-title">{{ t('landing.assistant.trip') }}</h3>
        </header>
        <div class="plan-body">
          <fieldset :aria-label="t('landing.assistant.interest')" class="segments" :disabled="!interactive">
            <label v-for="option in weekendInterests" :key="option">
              <input
                v-model="interest"
                name="interest"
                type="radio"
                :value="option"
              ><span>{{ t(`landing.assistant.interests.${option}`) }}</span>
            </label>
          </fieldset>
          <fieldset :aria-label="t('landing.assistant.day')" class="segments days" :disabled="!interactive">
            <label v-for="option in weekendDays" :key="option">
              <input
                v-model="day"
                name="day"
                type="radio"
                :value="option"
              ><span>{{ t(`landing.assistant.days.${option}`) }}</span>
            </label>
          </fieldset>
          <ol :aria-label="t('landing.mobile.assistantPlan')" aria-live="polite" class="plan-stops">
            <li v-for="stop in itinerary" :key="stop.time"><time :datetime="stop.time">{{ stop.time }}</time><span>{{ t(stop.label) }}</span></li>
          </ol>
        </div>
      </article>
    </section>

    <section id="finale" aria-labelledby="mobile-finale-title" class="finale">
      <img
        alt=""
        class="finale-cover"
        decoding="async"
        height="788"
        loading="lazy"
        :src="asset('default-trip-cover.webp')"
        width="1400"
      >
      <div class="container finale-body">
        <h2 id="mobile-finale-title">{{ t('landing.finale.title') }}</h2>
        <div class="actions">
          <NuxtLink
            aria-describedby="mobile-final-links"
            class="button button-light"
            :external="!!appUrl"
            no-prefetch
            rel="noopener noreferrer"
            target="_blank"
            :to="catalog"
          >
            {{ t('catalog.search') }} <span aria-hidden="true" class="arrow" />
          </NuxtLink>
          <NuxtLink
            aria-describedby="mobile-final-links"
            class="button button-outline"
            :external="!!appUrl"
            no-prefetch
            rel="noopener noreferrer"
            target="_blank"
            :to="trips"
          >
            {{ t('landing.finale.organize') }} <span aria-hidden="true" class="arrow arrow-up" />
          </NuxtLink>
          <span id="mobile-final-links" class="tk-sr-only">{{ t('landing.finale.newTab') }}</span>
        </div>
      </div>
    </section>

    <footer class="container footer">
      <a href="mailto:help@tru-la-la.ru">{{ t('landing.finale.support') }}</a>
      <span>{{ t('landing.finale.copyright', { brand: t('productName'), years: copyrightYears }) }}</span>
    </footer>
  </main>
</template>

<style scoped src="./landing-mobile.css"></style>
