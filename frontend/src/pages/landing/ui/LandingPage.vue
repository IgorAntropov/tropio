<script setup lang="ts">
import { UiIcon } from '@fsd/shared/ui/icon';
import { landingDays } from '../model/landing-days';
import { landingPlaces } from '../model/landing-places';
import brand from './assets/brand-light.svg';
import LandingAssistant from './LandingAssistant.vue';
import LandingChat from './LandingChat.vue';
import LandingDays from './LandingDays.vue';
import LandingFeed from './LandingFeed.vue';
import LandingFeedMap from './LandingFeedMap.vue';
import LandingFinale from './LandingFinale.vue';
import LandingOffline from './LandingOffline.vue';
import LandingPlaceCredit from './LandingPlaceCredit.vue';
import LandingPlaces from './LandingPlaces.vue';
import LandingPreparation from './LandingPreparation.vue';
import LandingRoutePin from './LandingRoutePin.vue';
import LandingRouteTicket from './LandingRouteTicket.vue';
import LandingTogether from './LandingTogether.vue';
import { provideLandingMapTransition } from './landing-map-transition';
import { observeLandingQuestion } from './observe-landing-question';
import { observeLandingRoute } from './observe-landing-route';
import { useLandingDayNavigation } from './use-landing-day-navigation';
import { useLandingFeedTransition } from './use-landing-feed-transition';

const { t } = useI18n();
const { app: { baseURL }, public: { appUrl } } = useRuntimeConfig();
const loginUrl = appUrl ? new URL('/login', appUrl).href : '/login';
const catalogUrl = appUrl ? new URL('/catalog', appUrl).href : '/catalog';
const mountainImage = `${baseURL}landing/mountains.webp`;
const story = useTemplateRef('story');
const { view, preparationView, offline, offlineView, scroll, reduced } = provideLandingMapTransition();
const walker = computed(() => offlineView.value?.walker ?? preparationView.value?.walker ?? view.value?.walker);
const photoCreditVisible = ref(true);
const { selectedDay, selectDay, dayHref, returnToDay } = useLandingDayNavigation();
const { feed, chat } = useLandingFeedTransition(story, offline, selectedDay, scroll, reduced);
const place = computed(() => landingPlaces[landingDays[selectedDay.value]!.district]);
let releaseQuestion: (() => void) | undefined;
let releaseScene: (() => void) | undefined;

onMounted(() => {
  if (story.value) {
    releaseScene = observeLandingRoute(story.value);
    releaseQuestion = observeLandingQuestion(story.value);
  }
});
onBeforeUnmount(() => {
  releaseScene?.();
  releaseQuestion?.();
});
</script>

<template>
  <main ref="story" class="story">
    <a class="skip-scene" href="#days">{{ t('landing.skipToDays') }}</a>
    <div class="journey">
      <div aria-hidden="true" class="hero-backdrop">
        <div class="scenery">
          <div class="world">
            <img
              alt=""
              class="plane plane-far"
              fetchpriority="high"
              height="941"
              :src="mountainImage"
              width="1672"
            >
            <img alt="" class="plane plane-ridge" :src="mountainImage">
            <div class="foreground">
              <img alt="" class="plane plane-near" :src="mountainImage">
              <div class="shade" />
              <svg class="photo-route" preserveAspectRatio="none" viewBox="0 0 840 473">
                <defs>
                  <path
                    id="photo-track"
                    d="M723 257 C733 263 742 271 750 275 S770 283 769 289 S755 298 748 304 S726 313 724 320 S731 339 732 348 S731 368 725 375 S695 393 682 400 S669 417 672 431 S678 448 680 460 Q682 468 684 473"
                  />
                </defs>
                <use class="photo-casing" href="#photo-track" />
                <use class="photo-guide" href="#photo-track" />
                <use class="photo-ink" href="#photo-track" />
                <g class="photo-stations">
                  <circle
                    class="photo-start"
                    cx="723"
                    cy="257"
                    r="2.1"
                  />
                  <circle class="photo-stop" r="2.8" />
                </g>
              </svg>
              <LandingRoutePin class="photo-pin" />
            </div>
          </div>
        </div>
      </div>
      <div class="chapters">
        <section aria-labelledby="landing-title" class="hero">
          <span id="trail" aria-hidden="true" />
          <header class="masthead">
            <img
              :alt="t('productName')"
              class="brand"
              height="753"
              :src="brand"
              width="1462"
            >
            <NuxtLink
              class="login"
              :external="!!appUrl"
              no-prefetch
              :to="loginUrl"
            >
              {{ t('identity.login.submit') }}
              <span aria-hidden="true" class="arrow arrow-diagonal" />
            </NuxtLink>
          </header>
          <div class="intro">
            <h1 id="landing-title">{{ t('landing.headline') }}</h1>
            <p>{{ t('landing.description') }}</p>
            <NuxtLink
              class="catalog"
              :external="!!appUrl"
              no-prefetch
              :to="catalogUrl"
            >
              {{ t('catalog.search') }}
              <span aria-hidden="true" class="arrow" />
            </NuxtLink>
          </div>
        </section>
        <section id="plan" aria-labelledby="plan-title" class="chapter-plan">
          <div class="plan-copy">
            <h2 id="plan-title">{{ t('landing.planTitle') }}</h2>
            <p>{{ t('landing.planDescription') }}</p>
          </div>
          <LandingRouteTicket />
        </section>
      </div>
      <span id="transition" aria-hidden="true" />
    </div>
    <LandingDays :model-value="selectedDay" @update:model-value="selectDay">
      <span id="place-transition" aria-hidden="true" />
      <svg aria-hidden="true" class="story-route">
        <defs><path id="story-track" /></defs>
        <use class="story-guide" href="#story-track" />
        <use class="story-ink" href="#story-track" />
        <circle class="paper-stop" r="4" />
      </svg>
      <LandingRoutePin class="paper-pin" />
    </LandingDays>
    <div
      class="map-scene"
      :data-chat-departed="chat && chat.departureOpacity < 0.06 ? '' : undefined"
      :data-chat-hidden="chat && chat.panelOpacity < 0.06 ? '' : undefined"
      :data-chat-phase="chat?.phase"
      :data-feed-credit-in-card="feed?.creditInCard ? '' : undefined"
      :data-feed-hidden="feed && feed.postOpacity < 0.06 ? '' : undefined"
      :data-feed-phase="feed?.phase"
      :data-map-ready="preparationView ? '' : undefined"
      :data-offline-faded="offlineView?.contentOpacity === 0 || (feed && feed.offlineOpacity < 0.06) ? '' : undefined"
      :data-preparation-faded="preparationView?.contentOpacity === 0 || offlineView?.departureOpacity === 0 ? '' : undefined"
      :data-together-faded="preparationView?.departureOpacity === 0 ? '' : undefined"
      :style="{
        '--chat-depart-opacity': chat?.departureOpacity,
        '--chat-head-opacity': chat?.headingOpacity,
        '--chat-panel-opacity': chat?.panelOpacity,
        '--chat-shift-y': chat && chat.shiftY + 'px',
        '--feed-ground-alpha': feed?.groundOpacity,
        '--feed-ground-edge': feed && feed.groundEdge + '%',
        '--feed-head-opacity': feed?.headingOpacity,
        '--feed-post-opacity': feed?.postOpacity,
        '--feed-shift-x': feed && feed.shiftX + 'px',
        '--feed-shift-y': feed && feed.shiftY + 'px',
        '--offline-depart-content': offlineView?.departureOpacity,
        '--offline-enter-content': (offlineView?.contentOpacity ?? 1) * (feed?.offlineOpacity ?? 1),
        '--prep-depart-content': preparationView?.departureOpacity,
        '--prep-enter-content': preparationView?.contentOpacity,
        '--prep-intro-clear': preparationView?.introOpacity,
      }"
    >
      <div class="map-chapters">
        <LandingPlaces :day-href="dayHref" :day-index="selectedDay" @return-to-day="returnToDay">
          <span id="together-transition" aria-hidden="true" />
        </LandingPlaces>
        <LandingTogether :day-index="selectedDay" @photo-credit-visible="photoCreditVisible = $event" />
        <LandingPreparation :day-index="selectedDay" />
        <LandingOffline :day-index="selectedDay" />
        <LandingFeed :day-index="selectedDay">
          <LandingFeedMap v-if="feed?.phase !== 'moving'" :day-index="selectedDay" :view="feed" />
        </LandingFeed>
        <LandingChat :day-index="selectedDay">
          <LandingFeedMap
            v-if="chat?.phase !== 'moving'"
            chapter="chat"
            :day-index="selectedDay"
            :view="chat"
          />
        </LandingChat>
      </div>
      <svg
        v-if="view && walker"
        id="group-walk"
        aria-hidden="true"
        :data-destination="place.stopIndex + 2"
        :data-origin="place.stopIndex + 1"
        :data-progress="view.progress"
        :data-walked="view.walked"
      >
        <g id="group-walker" :transform="`translate(${walker[0]} ${walker[1]})`" :visibility="view.walkerVisible ? 'visible' : 'hidden'">
          <g id="landing-walker-mark">
            <g class="walking-badge">
              <path
                d="M0 -4 C-2 -6 -14 -13 -14 -23 A14 14 0 1 1 14 -23 C14 -13 2 -6 0 -4Z"
                fill="#ffe0ac"
                stroke="#fff2d3"
                stroke-width="1.6"
              />
              <UiIcon
                color="#18473e"
                height="19"
                name="walk"
                width="19"
                x="-9.5"
                y="-32.5"
              />
            </g>
            <circle
              fill="#da883d"
              r="3"
              stroke="#fff2d3"
              stroke-width="1.25"
            />
          </g>
        </g>
      </svg>
      <LandingFeedMap v-if="feed?.phase === 'moving'" :day-index="selectedDay" :view="feed" />
      <LandingFeedMap
        v-if="chat?.phase === 'moving'"
        chapter="chat"
        :day-index="selectedDay"
        :view="chat"
      />
      <div id="map-attribution">
        <LandingPlaceCredit :hidden="!photoCreditVisible" :place="place" prefix="thumbnail" />
        <a
          :aria-label="t('landing.days.credit')"
          href="https://www.openstreetmap.org/copyright"
          rel="noopener noreferrer"
          target="_blank"
        >© OpenStreetMap</a>
      </div>
    </div>
    <LandingAssistant />
    <LandingFinale />
    <p id="assistant-travelling-question" aria-hidden="true" hidden>{{ t('landing.chat.invitation') }}</p>
  </main>
</template>

<style scoped src="./landing.css"></style>
