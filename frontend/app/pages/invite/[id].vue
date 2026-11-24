<script setup lang="ts">
import { TripInvitationPage } from '@fsd/pages/trip-invitation';
import { workspaceConfirmedKey } from '@fsd/shared/session';

definePageMeta({
  key: route => route.path,
  layout: 'workspace',
  middleware: 'workspace',
  publicWorkspace: true,
});

const { t } = useI18n();
const route = useRoute();
const confirmed = useState<boolean | null>(workspaceConfirmedKey, () => null);
useHead(() => ({
  title: t('pageTitle', { title: t('tripInvitation.title') }),
  meta: [
    { name: 'robots', content: 'noindex' },
    { name: 'referrer', content: 'no-referrer' },
  ],
}));
</script>

<template><TripInvitationPage :id="String(route.params.id)" :session-confirmed="confirmed" /></template>
