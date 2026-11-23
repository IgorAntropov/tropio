<script setup lang="ts">
import {
  pwaIcon192,
  pwaScope,
  pwaThemeColor,
} from '#shared/pwa';

const { t, locale } = useI18n();
const scope = pwaScope(useRuntimeConfig().app.baseURL);

useHead(() => ({
  title: t('productName'),
  htmlAttrs: { lang: locale.value },
  meta: [{ name: 'theme-color', content: pwaThemeColor }],
  link: [
    { rel: 'manifest', href: `${scope}manifest.webmanifest` },
    { rel: 'apple-touch-icon', sizes: '192x192', href: `${scope}${pwaIcon192}` },
  ],
}));
</script>

<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>
