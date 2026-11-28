<script setup lang="ts">
import { UiButton } from '@fsd/shared/ui/kit';
import { useMeetingPush } from '../model/meeting-push';

const { t } = useI18n();
const { state, pending, refreshing, writeError, change } = useMeetingPush();
const title = useId();
const description = useId();
const label = computed(() => ({
  enabled: 'turnOff',
  loadError: 'retry',
  loading: 'turnOn',
  disabled: 'turnOn',
  denied: 'turnOn',
  unsupported: 'turnOn',
  unavailable: 'turnOn',
} as const)[state.value]);
const canChange = computed(() => state.value === 'enabled' || state.value === 'disabled' || state.value === 'loadError');
</script>

<template>
  <div :aria-labelledby="title" class="meeting-push" role="group">
    <div>
      <strong :id="title">{{ t('notificationCenter.push.title') }}</strong>
      <p :id="description" aria-live="polite" class="meeting-push-status">{{ t(`notificationCenter.push.${state}`) }}</p>
    </div>
    <UiButton
      :aria-describedby="description"
      :disabled="!canChange"
      :loading="pending || refreshing"
      variant="secondary"
      @click="change"
    >{{ t(`notificationCenter.push.${label}`) }}</UiButton>
    <p v-if="writeError" class="meeting-push-error" role="alert">{{ t(`notificationCenter.push.${writeError}`) }}</p>
  </div>
</template>

<style scoped>
.meeting-push {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--tk-space-1) var(--tk-space-2);
  padding-block: var(--tk-space-2);
  border-block-end: 1px solid var(--tk-line);
  font-size: var(--tk-text-sm);
}

.meeting-push-status,
.meeting-push-error {
  margin: 0;
  line-height: 1.3;
}

.meeting-push-status {
  color: var(--tk-muted);
}

.meeting-push-error {
  grid-column: 1 / -1;
  color: var(--tk-danger);
}

.meeting-push :deep(.tk-button) {
  min-inline-size: 6.5rem;
}
</style>
