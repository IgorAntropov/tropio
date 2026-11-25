<script setup lang="ts">
import { LandingPage } from '@fsd/pages/landing';

const { t } = useI18n();
const { app, public: { siteMode, siteUrl } } = useRuntimeConfig();
const route = useRoute();
const canonicalPath = siteMode === 'landing' ? app.baseURL : app.baseURL + 'welcome';
const canonical = new URL(canonicalPath, siteUrl).href;
const landscape = app.baseURL + 'landing/mountains.webp';
const title = computed(() => t('landing.title'));
const description = computed(() => t('landing.description'));

useSeoMeta({
  title,
  description,
  ogTitle: title,
  ogDescription: description,
  ogType: 'website',
  ogUrl: canonical,
  ogImage: new URL(landscape, siteUrl).href,
  robots: () => Object.keys(route.query).length ? 'noindex,follow' : 'index,follow',
});
useHead({
  link: [
    { rel: 'canonical', href: canonical },
    {
      rel: 'preload',
      as: 'image',
      type: 'image/webp',
      href: landscape,
      fetchpriority: 'high',
    },
  ],
});
</script>

<template><LandingPage /></template>
