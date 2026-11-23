<script setup lang="ts">
import type { LandingPlace } from '../model/landing-places';

defineProps<{
  place: LandingPlace;
  prefix: 'photo' | 'thumbnail';
}>();
const { t } = useI18n();
</script>

<template>
  <span>{{ t('landing.places.photoCredit') }}
    <a
      :id="prefix + '-credit'"
      :href="place.source"
      rel="noopener noreferrer"
      target="_blank"
    >{{ place.author }}</a> · <a
      :id="prefix + '-license'"
      :href="'https://creativecommons.org/licenses/by-sa/' + place.licenseVersion + '/'"
      rel="noopener noreferrer"
      target="_blank"
      :title="t('landing.places.adaptation')"
    >CC BY-SA {{ place.licenseVersion }}</a>
  </span>
</template>

<style scoped>
a { color: inherit; text-underline-offset: 2px; }
</style>
