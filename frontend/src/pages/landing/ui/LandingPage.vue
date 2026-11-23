<script setup lang="ts">
import { MaterialSymbol } from '@fsd/shared/ui/material-symbol';
import brand from './assets/brand-light.svg';

const { t } = useI18n();
const { baseURL } = useRuntimeConfig().app;
const mountainImage = `${baseURL}landing/mountains.webp`;
const journey = useTemplateRef('journey');
const hero = useTemplateRef('hero');
const track = useTemplateRef('track');
const atEnd = ref(false);
const initialDistance = 0.57;
let frame = 0;
let trackLength = 0;
let scrollRange = 0;
let sceneTop = 0;
let reducedMotion: MediaQueryList | undefined;

function drawScene() {
  frame = 0;
  if (!hero.value || !track.value) {
    return;
  }
  const progress = scrollRange ? Math.min(1, Math.max(0, (window.scrollY - sceneTop) / scrollRange)) : 0;
  const distance = initialDistance + progress * (1 - initialDistance);
  const marker = track.value.getPointAtLength(trackLength * distance);
  const style = hero.value.style;
  style.setProperty('--progress', String(progress));
  style.setProperty('--displacement', `${progress * hero.value.clientHeight}px`);
  style.setProperty('--untraced', String(1 - distance));
  style.setProperty('--pin-x', `${marker.x / 840 * 100}%`);
  style.setProperty('--pin-y', `${marker.y / 473 * 100}%`);
  atEnd.value = progress > 0.985;
}

function scheduleDraw() {
  if (!frame) {
    frame = window.requestAnimationFrame(drawScene);
  }
}

function measure() {
  if (journey.value && hero.value) {
    sceneTop = journey.value.getBoundingClientRect().top + window.scrollY;
    scrollRange = Math.max(0, journey.value.offsetHeight - hero.value.offsetHeight);
    scheduleDraw();
  }
}

function scrollScene() {
  window.scrollTo({ top: sceneTop + (atEnd.value ? 0 : scrollRange), behavior: 'smooth' });
}

onMounted(() => {
  trackLength = track.value!.getTotalLength();
  reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  reducedMotion.addEventListener('change', measure);
  window.addEventListener('scroll', scheduleDraw, { passive: true });
  window.addEventListener('resize', measure);
  window.addEventListener('pageshow', measure);
  measure();
});

onBeforeUnmount(() => {
  reducedMotion?.removeEventListener('change', measure);
  window.removeEventListener('scroll', scheduleDraw);
  window.removeEventListener('resize', measure);
  window.removeEventListener('pageshow', measure);
  window.cancelAnimationFrame(frame);
});
</script>

<template>
  <main ref="journey" class="landing-journey">
    <section ref="hero" aria-labelledby="landing-title" class="hero">
      <div aria-hidden="true" class="scenery">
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
          <div class="trail-plane">
            <img alt="" class="plane plane-near" :src="mountainImage">
            <svg class="trail" preserveAspectRatio="none" viewBox="0 0 840 473">
              <defs>
                <path
                  id="landing-track"
                  ref="track"
                  d="M664 470 C660 458 661 449 664 439 S664 425 670 416 S678 403 686 397 C698 389 713 382 724 375 S738 361 739 355 C739 347 734 339 729 332 S720 321 720 316 C720 308 727 304 734 301 S753 298 763 294 S771 291 767 287 C764 283 756 278 750 274 S732 264 721 257"
                  pathLength="1"
                />
              </defs>
              <use class="track-casing" href="#landing-track" vector-effect="non-scaling-stroke" />
              <use class="track-line" href="#landing-track" vector-effect="non-scaling-stroke" />
            </svg>
            <div class="waypoint">
              <span class="waypoint-head"><MaterialSymbol class="walker" name="directions_walk" /></span>
              <span class="waypoint-dot" />
            </div>
          </div>
        </div>
      </div>
      <div aria-hidden="true" class="shade" />
      <header class="masthead">
        <img
          :alt="t('productName')"
          class="brand"
          height="753"
          :src="brand"
          width="1462"
        >
        <NuxtLink class="login" no-prefetch to="/login">
          {{ t('identity.login.submit') }}
          <span aria-hidden="true" class="arrow arrow-diagonal" />
        </NuxtLink>
      </header>
      <div class="intro">
        <h1 id="landing-title">{{ t('landing.headline') }}</h1>
        <p>{{ t('landing.description') }}</p>
        <NuxtLink class="catalog" no-prefetch to="/catalog">
          {{ t('catalog.search') }}
          <span aria-hidden="true" class="arrow" />
        </NuxtLink>
      </div>
      <div class="scroll-tools">
        <button
          class="scroll-button"
          :class="{ 'scroll-return': atEnd }"
          type="button"
          @click="scrollScene"
        >
          <span aria-hidden="true" class="scroll-circle">
            <svg viewBox="0 0 32 32">
              <circle
                cx="16"
                cy="16"
                pathLength="1"
                r="14.75"
              />
            </svg>
            <span class="arrow arrow-down" />
          </span>
          <span>{{ t(atEnd ? 'landing.backToStart' : 'landing.scroll') }}</span>
        </button>
      </div>
    </section>
  </main>
</template>

<style scoped src="./landing.css"></style>
