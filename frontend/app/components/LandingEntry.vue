<script setup lang="ts">
import {
  compactLandingViewport,
  isLandingPhone,
  LandingMobilePage,
  LandingPage,
} from '@fsd/pages/landing';

const { t } = useI18n();
const { app, public: { siteMode, siteUrl } } = useRuntimeConfig();
const route = useRoute();
const canonicalPath = siteMode === 'landing' ? app.baseURL : app.baseURL + 'welcome';
const canonical = new URL(canonicalPath, siteUrl).href;
const landscape = app.baseURL + 'landing/mountains.webp';
const title = computed(() => t('landing.title'));
const description = computed(() => t('landing.seoDescription'));
const siteName = computed(() => t('productName'));
const serverMobile = useState('landing-phone', () => {
  const headers = useRequestHeaders(['user-agent', 'sec-ch-ua-mobile']);
  return isLandingPhone(headers['user-agent'], headers['sec-ch-ua-mobile']);
});
const viewport = import.meta.client ? window.matchMedia(compactLandingViewport) : undefined;
const mobile = ref(useNuxtApp().isHydrating ? serverMobile.value : (viewport?.matches ?? serverMobile.value));

if (import.meta.server) {
  const vary = useResponseHeader('Vary');
  vary.value = [vary.value, 'User-Agent', 'Sec-CH-UA-Mobile'].filter(Boolean).join(', ');
}

function updateViewport() {
  mobile.value = viewport?.matches ?? serverMobile.value;
}

onMounted(() => {
  updateViewport();
  viewport?.addEventListener('change', updateViewport);
});
onBeforeUnmount(() => viewport?.removeEventListener('change', updateViewport));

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

<template>
  <LandingMobilePage v-if="mobile" />
  <LandingPage v-else />
</template>
