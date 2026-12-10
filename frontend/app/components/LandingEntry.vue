<script setup lang="ts">
import { ReliefLanding } from '@fsd/pages/landing';
import LandingWalkEntry from './LandingWalkEntry.vue';

const { t } = useI18n();
const { app, public: { siteMode, siteUrl } } = useRuntimeConfig();
const route = useRoute();
const canonicalPath = siteMode === 'landing' ? app.baseURL : app.baseURL + 'welcome';
const canonical = new URL(canonicalPath, siteUrl).href;
const walk = computed(() => route.query.story === 'tomsk' || route.query.day !== undefined);
const landscape = app.baseURL + 'landing/mountains.webp';
const relief = app.baseURL + 'landing/relief/terrain.webp';
const reliefMobile = app.baseURL + 'landing/relief/terrain-mobile.webp';
const title = computed(() => t('landing.title'));
const description = computed(() => t('landing.seoDescription'));
const siteName = computed(() => t('productName'));
const walkAnchors = new Set([
  '#trail',
  '#plan',
  '#transition',
  '#days',
  '#places',
  '#place-transition',
  '#together',
  '#together-transition',
  '#preparation',
  '#inventory',
  '#offline',
  '#offline-routes',
  '#feed',
  '#assistant',
  '#finale',
  '#finale-transition',
]);

onMounted(() => {
  const url = new URL(window.location.href);
  if (!walk.value && walkAnchors.has(url.hash)) {
    url.searchParams.set('story', 'tomsk');
    window.location.replace(url.href);
  }
});

useSeoMeta({
  title,
  description,
  ogTitle: title,
  ogDescription: description,
  ogSiteName: siteName,
  ogType: 'website',
  ogUrl: canonical,
  ogImage: () => new URL(walk.value ? landscape : relief, siteUrl).href,
  robots: () => Object.keys(route.query).length ? 'noindex,follow' : 'index,follow',
});

function coverPreload(href: string, media?: string) {
  return {
    rel: 'preload',
    as: 'image',
    type: 'image/webp',
    href,
    media,
    fetchpriority: 'high',
  } as const;
}

useHead(() => ({
  link: [
    { rel: 'canonical', href: canonical },
    ...(walk.value
      ? [coverPreload(landscape)]
      : [coverPreload(relief, '(min-width: 701px)'), coverPreload(reliefMobile, '(max-width: 700px)')]),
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

<template>
  <LandingWalkEntry v-if="walk" />
  <ReliefLanding v-else />
</template>
