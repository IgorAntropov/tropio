<script setup lang="ts">
import { FeedPeoplePage } from '@fsd/pages/workspace-feed';

definePageMeta({ layout: 'workspace', middleware: 'workspace' });
const { t } = useI18n();
useHead(() => ({
  title: t('pageTitle', { title: t('feedPeople.title') }),
  meta: [{ name: 'robots', content: 'noindex' }],
}));
</script>

<template><FeedPeoplePage /></template>
