<script setup lang="ts">
import { TripFriendInvitationPage } from '@fsd/pages/trip-friend-invitation';

definePageMeta({
  key: route => route.path,
  layout: 'workspace',
  middleware: 'workspace',
});

const { t } = useI18n();
const route = useRoute();
useHead(() => ({
  title: t('pageTitle', { title: t('tripFriendInvitation.title') }),
  meta: [
    { name: 'robots', content: 'noindex' },
    { name: 'referrer', content: 'no-referrer' },
  ],
}));
</script>

<template><TripFriendInvitationPage :id="String(route.params.id)" /></template>
