<script setup lang="ts">
import { PoiReportModerationPage } from '@fsd/pages/poi-report-moderation';

definePageMeta({ layout: 'workspace', middleware: 'workspace' });
useHead({
  title: 'Жалобы на места — Тру-ла-ла',
  meta: [
    { name: 'robots', content: 'noindex' },
    { name: 'referrer', content: 'no-referrer' },
  ],
});
</script>

<template>
  <PoiReportModerationPage />
</template>
