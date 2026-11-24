<script setup lang="ts">
import { FriendsRequestsPage } from '@fsd/pages/personal-profile';

definePageMeta({ layout: 'workspace', middleware: 'workspace' });
const { t } = useI18n();
useHead(() => ({
  title: t('pageTitle', { title: t('friendships.title') }),
  meta: [{ name: 'robots', content: 'noindex' }],
}));
</script>

<template>
  <FriendsRequestsPage />
</template>
