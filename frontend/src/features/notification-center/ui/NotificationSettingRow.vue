<script setup lang="ts">
import { UiButton } from '@fsd/shared/ui/kit';

defineProps<{
  title: string;
  status: string;
  action: string;
  disabled?: boolean;
  loading?: boolean;
  error?: string;
}>();
const emit = defineEmits<{ change: [] }>();
const titleId = useId();
const descriptionId = useId();
</script>

<template>
  <div :aria-labelledby="titleId" class="notification-setting" role="group">
    <div>
      <strong :id="titleId">{{ title }}</strong>
      <p :id="descriptionId" aria-live="polite" class="notification-setting-status">{{ status }}</p>
    </div>
    <UiButton
      :aria-describedby="descriptionId"
      :disabled="disabled"
      :loading="loading"
      variant="secondary"
      @click="emit('change')"
    >{{ action }}</UiButton>
    <p v-if="error" class="notification-setting-error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.notification-setting {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--tk-space-1) var(--tk-space-2);
  padding-block: var(--tk-space-2);
  border-block-end: 1px solid var(--tk-line);
  font-size: var(--tk-text-sm);
}

.notification-setting-status,
.notification-setting-error {
  margin: 0;
  line-height: 1.3;
}

.notification-setting-status {
  color: var(--tk-muted);
}

.notification-setting-error {
  grid-column: 1 / -1;
  color: var(--tk-danger);
}

.notification-setting :deep(.tk-button) {
  min-inline-size: 6.5rem;
}
</style>
