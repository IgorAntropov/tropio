<script setup lang="ts">
import { UiEmptyState } from '../empty-state/index';
import { WorkspacePage } from '../workspace-page/index';

defineProps<{ illustration: 'chats' | 'feed'; label: string }>();

const { t } = useI18n();
</script>

<template>
  <WorkspacePage :aria-label="label">
    <UiEmptyState class="workspace-placeholder-panel" :illustration="illustration" :title="t('workspace.comingSoon')" />
  </WorkspacePage>
</template>

<style scoped>
.workspace-placeholder-panel {
  min-block-size: 100%;
}
</style>
