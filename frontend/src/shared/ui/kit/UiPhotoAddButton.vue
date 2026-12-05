<script setup lang="ts">
import { PhImage } from '@phosphor-icons/vue';
import UiButton from './UiButton.vue';

defineProps<{
  disabled?: boolean;
  label?: string;
}>();

const { t } = useI18n();
</script>

<template>
  <UiButton class="tk-photo-add-button" :disabled="disabled">
    <template #leading><PhImage aria-hidden="true" /></template>
    {{ label ?? t('imageFile.add') }}
  </UiButton>
</template>

<style scoped>
.tk-photo-add-button {
  inline-size: auto;
}
</style>
