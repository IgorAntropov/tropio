<script setup lang="ts">
import LandingEntry from '../components/LandingEntry.vue';

definePageMeta({
  layout: false,
  middleware(to) {
    const { app, public: { landingUrl, siteMode, siteUrl } } = useRuntimeConfig();
    if (siteMode === 'combined') {
      return;
    }
    const source = new URL(to.fullPath, siteUrl);
    const destination = new URL(app.baseURL, landingUrl || siteUrl);
    destination.search = source.search;
    destination.hash = source.hash;
    return navigateTo(destination.href, { external: true, redirectCode: 308 });
  },
});
</script>

<template><LandingEntry /></template>
