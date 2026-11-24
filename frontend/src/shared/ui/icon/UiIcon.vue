<script setup lang="ts">
import { icons } from './icons';
import type { IconName } from './icons';

defineProps<{ name: IconName }>();
</script>

<template>
  <component
    :is="icons[name]"
    aria-hidden="true"
    class="tk-icon"
    color="currentColor"
    :data-icon="name"
    focusable="false"
    size="1em"
    weight="regular"
  />
</template>

<style scoped>
.tk-icon:is([data-icon="route"], [data-icon="routeCombined"]) :deep(path) { transform-box: view-box; }
.tk-icon[data-icon="route"] :deep(path) { transform: translateY(-4.6875%); }
.tk-icon[data-icon="routeCombined"] :deep(path) { transform: translateX(-4.6875%); }
</style>
