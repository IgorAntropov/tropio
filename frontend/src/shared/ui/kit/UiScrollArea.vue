<script setup lang="ts">
import { ref } from 'vue';

const viewport = ref<HTMLElement>();
defineExpose({ viewport });
</script>

<template>
  <div ref="viewport" class="tk-scroll-area"><slot /></div>
</template>

<style scoped>
.tk-scroll-area {
  min-block-size: 0;
  min-inline-size: 0;
  overflow: auto;
  overscroll-behavior: contain;
}
</style>
