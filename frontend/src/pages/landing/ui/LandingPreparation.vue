<script setup lang="ts">
import { preparationWalks } from '../model/landing-preparation';
import LandingPreparationMap from './LandingPreparationMap.vue';

const props = defineProps<{ dayIndex: number }>();
const { t } = useI18n();
const walk = computed(() => preparationWalks[props.dayIndex]!);
const items = ['water', 'raincoat', 'snack', 'charger'] as const;
const packed = ref<(typeof items[number])[]>([]);
const complete = computed(() => packed.value.length === items.length);
const interactive = ref(false);
onMounted(() => {
  interactive.value = true;
});
</script>

<template>
  <section id="preparation" aria-labelledby="preparation-title">
    <span id="offline-transition" aria-hidden="true" />
    <LandingPreparationMap :day-index="dayIndex" />
    <div class="preparation-layout">
      <header class="preparation-intro">
        <h2 id="preparation-title">{{ t('landing.preparation.heading') }} <span>{{ t('landing.preparation.headingEnd') }}</span></h2>
        <p>{{ t('landing.preparation.hint') }}</p>
      </header>
      <div id="preparation-route-space">
        <p class="preparation-sr">{{ t(walk.name) }}. {{ t('landing.preparation.distance', { value: Math.round(walk.leg.length) }) }}</p>
      </div>
      <article aria-labelledby="preparation-list-title" class="preparation-sheet">
        <div class="preparation-sheet-head">
          <h3 id="preparation-list-title">{{ t('tripDrafts.gear.title') }}</h3>
          <p
            id="preparation-count"
            aria-atomic="true"
            :data-complete="complete || undefined"
            role="status"
          >
            {{ t(complete ? 'landing.preparation.complete' : 'landing.preparation.packed', { count: packed.length, total: items.length }) }}
          </p>
          <div aria-hidden="true" class="preparation-progress">
            <i v-for="(_, index) in items" :key="index" :data-packed="index < packed.length || undefined" />
          </div>
        </div>
        <fieldset id="preparation-checklist" aria-labelledby="preparation-list-title" :disabled="!interactive">
          <label v-for="item in items" :key="item">
            <input
              :id="'pack-' + item"
              v-model="packed"
              autocomplete="off"
              type="checkbox"
              :value="item"
            >
            <span aria-hidden="true" class="preparation-check" />
            <span>{{ t('landing.preparation.items.' + item) }}</span>
          </label>
        </fieldset>
      </article>
    </div>
  </section>
</template>

<style scoped src="./landing-preparation.css"></style>
