<script setup lang="ts">
withDefaults(defineProps<{
  size?: '2xs' | 'xs' | 'sm' | 'md' | 'lg';
  variant?: 'primary' | 'danger' | 'info' | 'ghost' | 'secondary';
  iconOnly?: boolean;
  expandHitArea?: boolean;
  type?: 'button' | 'submit' | 'reset';
  disabled?: boolean;
  loading?: boolean;
}>(), {
  expandHitArea: true,
  size: 'md',
  variant: 'secondary',
  type: 'button',
});
const emit = defineEmits<{ click: [event: MouseEvent] }>();
</script>

<template>
  <button
    :aria-busy="loading || undefined"
    :aria-disabled="disabled || loading || undefined"
    class="tk-button tk-ui-button"
    :data-expanded-hit-area="iconOnly && expandHitArea || undefined"
    :data-icon-only="iconOnly || undefined"
    :data-loading="loading || undefined"
    :data-size="size"
    :data-variant="variant"
    :disabled="disabled || loading"
    :type="type"
    @click="emit('click', $event)"
  >
    <span class="tk-ui-button-content">
      <slot name="leading" />
      <slot />
      <slot name="trailing" />
    </span>
    <span v-if="loading" aria-hidden="true" class="tk-spinner tk-ui-button-spinner" />
  </button>
</template>
