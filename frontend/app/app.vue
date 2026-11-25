<script setup lang="ts">
import {
  pwaIcon192,
  pwaScope,
  pwaThemeColor,
} from '#shared/pwa';

const { t, locale } = useI18n();
const { app, public: { siteMode } } = useRuntimeConfig();
const scope = pwaScope(app.baseURL);
const installLinks = [
  { rel: 'manifest' as const, href: `${scope}manifest.webmanifest` },
  { rel: 'apple-touch-icon' as const, sizes: '192x192', href: `${scope}${pwaIcon192}` },
];

useHead(() => ({
  title: t('productName'),
  htmlAttrs: { lang: locale.value },
  meta: [{ name: 'theme-color', content: pwaThemeColor }],
  link: siteMode === 'landing' ? [] : installLinks,
}));
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
