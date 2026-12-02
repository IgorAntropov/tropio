<script setup lang="ts">
import { WorkspaceChatsPage } from '@fsd/pages/workspace-chats';
import { isResourceId } from '@fsd/shared/api';

definePageMeta({
  layout: 'workspace',
  middleware: 'workspace',
  key: 'workspace-chats',
  validate: route => !route.params.conversationId || isResourceId(route.params.conversationId),
});

const route = useRoute();
const conversationId = computed(() => {
  const value = route.params.conversationId;
  return typeof value === 'string' && value ? value.toLowerCase() : null;
});
const { t } = useI18n();
useHead(() => ({
  title: t('pageTitle', { title: t('workspace.chats') }),
  meta: [{ name: 'robots', content: 'noindex' }],
}));
</script>

<template>
  <WorkspaceChatsPage :conversation-id="conversationId" />
</template>
