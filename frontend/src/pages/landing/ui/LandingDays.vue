<script setup lang="ts">
import { MaterialSymbol } from '@fsd/shared/ui/material-symbol';
import { landingDays } from '../model/landing-days';
import LandingDayMap from './LandingDayMap.vue';

const { t } = useI18n();
const selected = defineModel<number>({ required: true });
const day = computed(() => landingDays[selected.value]!);
const tablist = useTemplateRef('tablist');

function onTabKeydown(event: KeyboardEvent, index: number) {
  const destinations: Record<string, number> = {
    ArrowLeft: (index + landingDays.length - 1) % landingDays.length,
    ArrowRight: (index + 1) % landingDays.length,
    Home: 0,
    End: landingDays.length - 1,
  };
  const next = destinations[event.key];
  if (next === undefined || event.altKey || event.ctrlKey || event.metaKey) {
    return;
  }
  event.preventDefault();
  selected.value = next;
  tablist.value?.querySelectorAll('button')[next]?.focus();
}
</script>

<template>
  <section
    id="days"
    aria-labelledby="section-title"
    class="landing-days"
    tabindex="-1"
  >
    <slot />
    <div class="itinerary">
      <div class="rail">
        <header class="heading">
          <span id="days-pin" aria-hidden="true" />
          <h2 id="section-title">{{ t('landing.days.heading') }} <span>{{ t('landing.days.headingEnd') }}</span></h2>
          <p class="trip-title">
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M19.25 10c0 5.4-7.25 11-7.25 11S4.75 15.4 4.75 10a7.25 7.25 0 1 1 14.5 0Z" /><circle cx="12" cy="10" r="2.45" /></svg>
            <span>{{ t('landing.days.trip') }}</span>
          </p>
        </header>
        <div
          ref="tablist"
          :aria-label="t('landing.days.tabs')"
          class="day-tabs"
          role="tablist"
        >
          <button
            v-for="(entry, index) in landingDays"
            :id="'day-' + (index + 1)"
            :key="entry.titleKey"
            aria-controls="day-panel"
            :aria-selected="selected === index"
            class="day-tab"
            role="tab"
            :tabindex="selected === index ? 0 : -1"
            type="button"
            @click="selected = index"
            @keydown="onTabKeydown($event, index)"
          >{{ t('landing.days.tab', { number: index + 1 }) }}</button>
        </div>
        <div
          id="day-panel"
          :aria-labelledby="'day-' + (selected + 1)"
          class="day-panel"
          role="tabpanel"
          tabindex="0"
        >
          <div class="day-summary">
            <h3 id="day-title">{{ t(day.titleKey) }}</h3>
            <p class="route-meta">
              <MaterialSymbol class="walk-icon" name="directions_walk" />{{ t('landing.days.walking') }}
              <span aria-hidden="true" class="meta-separator" /><span id="day-distance">{{ t('landing.days.metres', { value: day.distanceMetres }) }}</span>
            </p>
          </div>
          <ol id="day-stops" :aria-label="t('landing.days.stops')" class="stop-list">
            <li v-for="(key, index) in day.stopKeys" :key="key"><span aria-hidden="true" class="stop-marker">{{ index + 1 }}</span>{{ t(key) }}</li>
          </ol>
        </div>
      </div>
      <LandingDayMap :day="day" />
    </div>
  </section>
</template>

<style scoped src="./landing-days.css"></style>
