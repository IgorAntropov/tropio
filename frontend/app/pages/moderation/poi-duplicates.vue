<script setup lang="ts">
import { PoiDuplicateModerationPage } from '@fsd/pages/poi-duplicate-moderation';

definePageMeta({ layout: 'workspace', middleware: 'workspace' });
useHead({
  title: 'Модерация POI — Тру-ла-ла',
  meta: [{ name: 'robots', content: 'noindex' }],
});
</script>

<template>
  <PoiDuplicateModerationPage />
</template>
