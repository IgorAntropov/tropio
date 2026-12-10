<script setup lang="ts">
const props = withDefaults(defineProps<{
  alt: string;
  compact?: boolean;
  height?: number;
  src?: string;
}>(), {
  height: 52,
  src: '',
});

const { baseURL } = useRuntimeConfig().app;
const width = computed(() => props.compact ? props.height : Math.round(props.height * 1672 / 941));
</script>

<template>
  <img
    :alt="alt"
    class="tk-brand-logo"
    :height="height"
    :src="src || `${baseURL}${compact ? 'trulala-icon.svg' : 'trulala-logo.svg'}`"
    :width="width"
  >
</template>

<style scoped>
[data-theme="dark"] .tk-brand-logo {
  box-sizing: content-box;
  max-inline-size: calc(100% - 2 * var(--tk-space-2));
  max-block-size: var(--tk-brand-logo-max-block-size, none);
  padding: var(--tk-space-2);
  border-radius: var(--tk-radius);
  background: #fff;
  object-fit: contain;
}
</style>
