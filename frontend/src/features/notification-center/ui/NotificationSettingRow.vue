<script setup lang="ts">
import { UiButton } from '@fsd/shared/ui/kit';

defineProps<{
  title: string;
  status: string;
  enabled: boolean;
  retryLabel?: string;
  description?: string;
  disabled?: boolean;
  loading?: boolean;
  error?: string;
}>();
const emit = defineEmits<{ change: [] }>();
const titleId = useId();
const statusId = useId();
const descriptionId = useId();
const actionId = useId();
</script>

<template>
  <div :aria-labelledby="titleId" class="notification-setting" role="group">
    <div>
      <strong :id="titleId">{{ title }}</strong>
      <p :id="statusId" aria-live="polite" class="notification-setting-status">{{ status }}</p>
      <p v-if="description" :id="descriptionId" class="notification-setting-status">{{ description }}</p>
    </div>
    <UiButton
      v-if="retryLabel"
      :aria-describedby="description ? `${statusId} ${descriptionId}` : statusId"
      :aria-labelledby="`${actionId} ${titleId}`"
      :disabled="disabled"
      :loading="loading"
      variant="secondary"
      @click="emit('change')"
    ><span :id="actionId">{{ retryLabel }}</span></UiButton>
    <button
      v-else
      :aria-busy="loading || undefined"
      :aria-checked="enabled"
      :aria-describedby="description ? `${statusId} ${descriptionId}` : statusId"
      :aria-disabled="disabled || loading || undefined"
      :aria-labelledby="titleId"
      class="notification-setting-switch"
      :disabled="disabled && !loading"
      role="switch"
      :tabindex="loading ? -1 : undefined"
      type="button"
      @click="!disabled && !loading && emit('change')"
    >
      <span aria-hidden="true" class="notification-setting-track">
        <span :class="loading ? 'tk-spinner' : 'notification-setting-thumb'" />
      </span>
    </button>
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

.notification-setting:focus-visible {
  outline: 2px solid var(--tk-focus);
  outline-offset: -2px;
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

.notification-setting-switch {
  display: grid;
  place-items: center;
  inline-size: 48px;
  min-block-size: var(--tk-target);
  padding: 0;
  border: 0;
  border-radius: var(--tk-radius);
  background: transparent;
  cursor: pointer;
}

.notification-setting-switch:focus-visible {
  outline: 2px solid var(--tk-focus);
  outline-offset: 2px;
}

.notification-setting-switch[aria-disabled="true"] { cursor: default; }
.notification-setting-switch:disabled { opacity: .6; }

.notification-setting-track {
  display: flex;
  align-items: center;
  inline-size: 44px;
  block-size: 26px;
  box-sizing: border-box;
  padding-inline: 3px;
  border: 1px solid var(--tk-field-line);
  border-radius: 999px;
  background: var(--tk-raised);
  color: var(--tk-muted);
}

.notification-setting-thumb {
  inline-size: 18px;
  block-size: 18px;
  border-radius: 50%;
  background: currentColor;
}

.notification-setting-switch[aria-checked="true"] .notification-setting-track {
  justify-content: flex-end;
  border-color: var(--tk-accent);
  background: var(--tk-accent);
  color: var(--tk-on-accent);
}

.notification-setting-track .tk-spinner { margin-inline: auto; }
</style>
