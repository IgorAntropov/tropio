<script setup lang="ts">
import { NotificationsPage } from '@fsd/pages/notifications';

definePageMeta({ layout: 'workspace', middleware: 'workspace', workspaceImmersive: true });
const { t } = useI18n();
useHead(() => ({
  title: t('pageTitle', { title: t('notificationCenter.title') }),
  meta: [{ name: 'robots', content: 'noindex' }],
}));
</script>

<template>
  <NotificationsPage />
</template>
