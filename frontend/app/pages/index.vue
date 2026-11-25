<script setup lang="ts">
import { SessionSplash } from '@fsd/shared/ui/session-check';

definePageMeta({ layout: false, middleware: 'session-entry' });

const landing = useRuntimeConfig().public.siteMode === 'landing';
const LandingEntry = defineAsyncComponent(() => import('../components/LandingEntry.vue'));
if (!landing) {
  useSeoMeta({ robots: 'noindex' });
}
</script>

<template>
  <LandingEntry v-if="landing" />
  <main v-else>
    <SessionSplash />
  </main>
</template>
