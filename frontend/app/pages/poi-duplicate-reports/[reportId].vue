<script setup lang="ts">
import { PoiDuplicateReportStatusPage } from '@fsd/pages/poi';

definePageMeta({
  key: route => route.path,
  layout: 'workspace',
  middleware: 'workspace',
  publicWorkspace: true,
});

const route = useRoute();
useHead({
  title: 'Статус жалобы на дубль',
  meta: [
    { name: 'robots', content: 'noindex' },
    { name: 'referrer', content: 'no-referrer' },
  ],
});
</script>

<template>
  <PoiDuplicateReportStatusPage :report-id="String(route.params.reportId).toLowerCase()" />
</template>
