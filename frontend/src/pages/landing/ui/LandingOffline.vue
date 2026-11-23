<script setup lang="ts">
import { landingDays } from '../model/landing-days';
import { useLandingDownloads } from '../model/landing-downloads';
import LandingOfflineMap from './LandingOfflineMap.vue';

const props = defineProps<{ dayIndex: number }>();
const { t } = useI18n();
const { downloads, toggle } = useLandingDownloads();
const day = computed(() => landingDays[props.dayIndex]!);
const download = computed(() => downloads[props.dayIndex]!);
const state = computed(() => download.value.state === 'cancelled' ? 'idle' : download.value.state);
const actionKeys = {
  idle: 'landing.offline.download',
  preparing: 'identity.cancel',
  loading: 'identity.cancel',
  ready: 'landing.offline.repeat',
};
const megabytes = { 'university': 12, 'embankment': 10, 'lake-walk': 8 };
const interactive = ref(false);
onMounted(() => {
  interactive.value = true;
});
</script>

<template>
  <section id="offline" aria-labelledby="offline-title">
    <LandingOfflineMap :day-index="dayIndex" />
    <div class="offline-layout">
      <header class="offline-intro">
        <h2 id="offline-title">{{ t('landing.offline.heading') }} <span>{{ t('landing.offline.headingEnd') }}</span></h2>
        <p>{{ t('landing.offline.hint') }}</p>
      </header>
      <div id="offline-route-space" />
      <article
        id="offline-package"
        aria-labelledby="offline-name"
        class="offline-sheet"
        :data-day="dayIndex + 1"
        :data-state="state"
      >
        <header class="offline-package-head">
          <p id="offline-day">{{ t('landing.offline.day', { number: dayIndex + 1 }) }}</p>
          <h3 id="offline-name">{{ t(day.titleKey) }}</h3>
        </header>
        <dl class="offline-details">
          <div>
            <dt><i aria-hidden="true" />{{ t('landing.offline.coverage') }}</dt>
            <dd id="offline-coverage-text">{{ t('landing.offline.areas.' + day.district) }}</dd>
          </div>
          <div>
            <dt>{{ t('landing.offline.size') }}</dt>
            <dd id="offline-size">{{ t('landing.offline.megabytes', { value: megabytes[day.district] }) }}</dd>
          </div>
        </dl>
        <div class="offline-download">
          <div class="offline-feedback">
            <span id="offline-status" aria-atomic="true" role="status">{{ t('landing.offline.states.' + download.state) }}</span>
            <span id="offline-percent" aria-hidden="true" :hidden="state !== 'loading'">{{ download.progress }}%</span>
          </div>
          <progress
            id="offline-progress"
            :aria-label="t('landing.offline.progress')"
            max="100"
            :value="download.progress"
          />
          <button
            id="offline-action"
            :disabled="!interactive"
            type="button"
            @click="toggle(dayIndex)"
          >
            <svg
              aria-hidden="true"
              fill="none"
              height="19"
              stroke="currentColor"
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.7"
              viewBox="0 0 24 24"
              width="19"
            >
              <path v-if="state === 'idle'" d="M12 3.5v10m-4-4 4 4 4-4M4.5 15.5v4h15v-4" />
              <path v-else-if="state === 'ready'" d="M4 10a8 8 0 1 1 1.2 6M4 5v5h5" />
              <path v-else d="m7 7 10 10M17 7 7 17" />
            </svg>
            <span>{{ t(actionKeys[state]) }}</span>
          </button>
        </div>
      </article>
    </div>
  </section>
</template>

<style scoped src="./landing-offline.css"></style>
