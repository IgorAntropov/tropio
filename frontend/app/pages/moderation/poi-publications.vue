<script setup lang="ts">
import { PoiPublicationModerationPage } from '@fsd/pages/poi-publication-moderation';

definePageMeta({ layout: 'workspace', middleware: 'workspace' });
useHead({
  title: 'Публикации POI — Тру-ла-ла',
  meta: [{ name: 'robots', content: 'noindex' }],
});
</script>

<template>
  <PoiPublicationModerationPage />
</template>
