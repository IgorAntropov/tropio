<script setup lang="ts">
import { OrganizationsPage } from '@fsd/pages/organization-departures';

definePageMeta({ layout: 'workspace', middleware: 'workspace' });

const { t } = useI18n();
useHead(() => ({
  title: t('pageTitle', { title: t('organizations.title') }),
  meta: [{ name: 'robots', content: 'noindex' }],
}));
</script>

<template>
  <OrganizationsPage />
</template>
