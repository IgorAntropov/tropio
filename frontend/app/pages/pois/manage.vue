<script setup lang="ts">
import { AuthorPoiPublicationsPage } from '@fsd/pages/poi-publications';

definePageMeta({ layout: 'workspace', middleware: 'workspace' });
useHead({
  title: 'Места — Тру-ла-ла',
  meta: [{ name: 'robots', content: 'noindex' }],
});
</script>

<template>
  <AuthorPoiPublicationsPage />
</template>
