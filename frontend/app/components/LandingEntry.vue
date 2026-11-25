<script setup lang="ts">
import { LandingPage } from '@fsd/pages/landing';

const { t } = useI18n();
const { app, public: { siteMode, siteUrl } } = useRuntimeConfig();
const route = useRoute();
const canonicalPath = siteMode === 'landing' ? app.baseURL : app.baseURL + 'welcome';
const canonical = new URL(canonicalPath, siteUrl).href;
const landscape = app.baseURL + 'landing/mountains.webp';
const title = computed(() => t('landing.title'));
const description = computed(() => t('landing.seoDescription'));
const siteName = computed(() => t('productName'));

useSeoMeta({
  title,
  description,
  ogTitle: title,
  ogDescription: description,
  ogSiteName: siteName,
  ogType: 'website',
  ogUrl: canonical,
  ogImage: new URL(landscape, siteUrl).href,
  robots: () => Object.keys(route.query).length ? 'noindex,follow' : 'index,follow',
});
useHead(() => ({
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
  script: siteMode === 'landing'
    ? [{
        key: 'landing-website',
        type: 'application/ld+json',
        textContent: JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'WebSite',
          'name': siteName.value,
          'alternateName': t('landing.alternateName'),
          'url': canonical,
        }).replace(/</g, '\\u003c'),
      }]
    : [],
}));
</script>

<template><LandingPage /></template>
