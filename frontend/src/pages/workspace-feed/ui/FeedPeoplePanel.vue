<script setup lang="ts">
import { PhArrowRight } from '@phosphor-icons/vue';
import FeedPeopleDirectory from './FeedPeopleDirectory.vue';

const route = useRoute();
const { t } = useI18n();
</script>

<template>
  <aside :aria-label="t('feedPeople.title')" class="feed-people-panel">
    <FeedPeopleDirectory compact />
    <NuxtLink class="tk-button" :to="{ path: '/feed/people', query: { audience: route.query.audience } }">
      <PhArrowRight aria-hidden="true" />{{ t('feedPeople.everyone') }}
    </NuxtLink>
  </aside>
</template>

<style scoped>
.feed-people-panel > a { text-decoration: none; }
.feed-people-panel { display: grid; gap: var(--tk-space-3); padding: var(--tk-space-4); border: 1px solid var(--tk-line); border-radius: var(--tk-radius-panel); background: var(--tk-surface); }
</style>
