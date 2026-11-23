<script setup lang="ts">
import { computed } from 'vue';
import { adminImage } from '../model/assets';
import { photoSources } from '../model/demo';

const props = defineProps<{ base: string; image: string }>();
const credit = computed(() => photoSources[props.image]);
</script>

<template>
  <figure class="detail-photo">
    <img alt="" class="detail-image" :src="adminImage(base, image)">
    <figcaption v-if="credit">
      <a
        :href="`https://commons.wikimedia.org/wiki/File:${encodeURIComponent(credit[2])}`"
        rel="noopener"
        target="_blank"
      >{{ credit[0] }}</a>
      ·
      <a
        :href="`https://creativecommons.org/licenses/by-sa/${credit[1]}/`"
        rel="noopener"
        target="_blank"
      >CC BY-SA {{ credit[1] }}</a>
    </figcaption>
  </figure>
</template>
