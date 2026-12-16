<script setup lang="ts">
import { PoiReportStatusPage } from '@fsd/pages/poi';

definePageMeta({
  key: route => route.path,
  layout: 'workspace',
  middleware: 'workspace',
  publicWorkspace: true,
});

const route = useRoute();
useHead({
  title: 'Статус жалобы на место',
  meta: [
    { name: 'robots', content: 'noindex, nofollow' },
    { name: 'referrer', content: 'no-referrer' },
  ],
});
</script>

<template>
  <PoiReportStatusPage :report-id="String(route.params.reportId).toLowerCase()" />
</template>
