<script setup lang="ts">
import { iconPaths } from './icon-paths';
import type { IconName } from './icon-paths';

defineProps<{ name: IconName }>();

const scale = 'scale(0.09375)';
const centering: Partial<Record<IconName, string>> = {
  route: 'translate(0 -1.125)',
  routeCombined: 'translate(-1.125 0)',
};
</script>

<template>
  <svg
    aria-hidden="true"
    class="tk-icon"
    fill="currentColor"
    focusable="false"
    height="1em"
    viewBox="0 0 24 24"
    width="1em"
  >
    <path :d="iconPaths[name]" :transform="centering[name] ? `${centering[name]} ${scale}` : scale" />
  </svg>
</template>
