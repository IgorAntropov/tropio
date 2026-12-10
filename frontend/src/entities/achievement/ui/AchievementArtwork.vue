<script setup lang="ts">
const props = defineProps<{ code: string; eager?: boolean; sizes?: string; assetsDirectory?: string }>();
const { baseURL } = useRuntimeConfig().app;
const source = computed(() => `${baseURL}${props.assetsDirectory ?? 'achievement-art'}/${encodeURIComponent(props.code)}`);
</script>

<template>
  <img
    alt=""
    class="achievement-artwork"
    decoding="async"
    height="384"
    :loading="eager ? 'eager' : 'lazy'"
    :sizes="sizes ?? '96px'"
    :src="`${source}-384.webp`"
    :srcset="`${source}-384.webp 384w, ${source}-640.webp 640w`"
    width="384"
  >
</template>

<style scoped>
.achievement-artwork { display: block; block-size: auto; inline-size: 100%; object-fit: contain; }
</style>
