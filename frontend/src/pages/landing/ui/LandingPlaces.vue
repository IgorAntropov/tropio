<script setup lang="ts">
import { landingDays } from '../model/landing-days';
import { landingPlaces } from '../model/landing-places';
import LandingPlaceCredit from './LandingPlaceCredit.vue';
import LandingPlaceMap from './LandingPlaceMap.vue';

const props = defineProps<{ dayIndex: number; dayHref: string }>();
const emit = defineEmits<{ 'return-to-day': [event: MouseEvent] }>();
const { t } = useI18n();
const { baseURL } = useRuntimeConfig().app;
const day = computed(() => landingDays[props.dayIndex]!);
const place = computed(() => landingPlaces[day.value.district]);
const title = computed(() => t(day.value.stopKeys[place.value.stopIndex]));
const photo = computed(() => baseURL + 'landing/places/' + place.value.photo);
const context = computed(() => t('landing.places.dayContext', { day: props.dayIndex + 1, title: t(day.value.titleKey) }));
const stop = computed(() => t('landing.places.stopCount', { stop: place.value.stopIndex + 1, total: day.value.stopKeys.length }));
const card = useTemplateRef('card');
const marker = useTemplateRef('marker');
const isOpen = ref(false);

function openCard() {
  const dialog = card.value;
  if (dialog && !dialog.open) {
    dialog.showModal();
    dialog.scrollTop = 0;
    isOpen.value = true;
  }
}

function closeCard() {
  card.value?.close();
}

function restoreMarker() {
  isOpen.value = false;
  marker.value?.focus({ preventScroll: true });
}

function dismissBackdrop(event: MouseEvent) {
  const bounds = card.value!.getBoundingClientRect();
  if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) {
    closeCard();
  }
}

onBeforeUnmount(() => {
  if (card.value?.open) {
    closeCard();
  }
});
</script>

<template>
  <section
    id="places"
    aria-labelledby="places-title"
    class="places-chapter"
    :data-day="props.dayIndex + 1"
  >
    <LandingPlaceMap :day="day" :stop-index="place.stopIndex">
      <template #marker>
        <button
          id="place-marker"
          ref="marker"
          aria-controls="place-card"
          :aria-expanded="isOpen"
          aria-haspopup="dialog"
          :aria-label="t('landing.places.openCard', { title })"
          class="place-marker"
          :data-portrait="place.portrait"
          :data-stop-index="place.stopIndex"
          type="button"
          @click="openCard"
        >
          <span class="place-label">
            <img
              id="place-thumbnail"
              alt=""
              height="68"
              loading="lazy"
              :src="photo"
              width="80"
            >
            <span class="place-label-text"><small id="place-position">{{ stop }}</small><strong id="place-label-title">{{ title }}</strong></span>
            <span aria-hidden="true" class="place-label-arrow">↗</span>
          </span>
          <span aria-hidden="true" class="place-stem" /><span aria-hidden="true" class="place-dot" />
        </button>
      </template>
      <template #credit><LandingPlaceCredit :place="place" prefix="thumbnail" /></template>
    </LandingPlaceMap>
    <slot />
    <div class="places-copy">
      <a
        id="place-day"
        :aria-label="t('landing.places.returnToDay', { context })"
        class="place-day"
        :href="props.dayHref"
        @click="emit('return-to-day', $event)"
      ><span aria-hidden="true">←</span><span id="place-context">{{ context }}</span></a>
      <h2 id="places-title">{{ t('landing.places.heading') }}</h2>
      <p>{{ t('landing.places.hint') }}</p>
    </div>
    <dialog
      id="place-card"
      ref="card"
      aria-describedby="place-description"
      aria-labelledby="place-card-title"
      :data-portrait="place.portrait"
      @click.self="dismissBackdrop"
      @close="restoreMarker"
    >
      <div class="place-card-content">
        <button
          id="place-close"
          :aria-label="t('landing.places.closeCard')"
          autofocus
          class="place-close"
          type="button"
          @click="closeCard"
        ><span aria-hidden="true" /></button>
        <figure class="place-image-frame">
          <img
            id="place-photo"
            :alt="t(place.altKey)"
            height="780"
            loading="lazy"
            :src="photo"
            width="960"
          >
          <figcaption><LandingPlaceCredit :place="place" prefix="photo" /></figcaption>
        </figure>
        <div class="place-card-copy">
          <p id="card-context" class="card-context">{{ t('landing.places.dayContext', { day: props.dayIndex + 1, title: stop }) }}</p>
          <h2 id="place-card-title">{{ title }}</h2>
          <p id="place-description">{{ t(place.descriptionKey) }}</p>
          <p class="card-route">
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z" /><circle cx="12" cy="10" r="2.2" /></svg>
            <span id="card-route">{{ t(day.titleKey) }} · {{ t('landing.days.city') }}</span>
          </p>
        </div>
      </div>
    </dialog>
  </section>
</template>

<style scoped src="./landing-places.css"></style>
