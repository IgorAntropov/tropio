<script setup lang="ts">
import { useId } from 'vue';

const id = useId();
defineProps<{
  label: string;
  options: readonly { value: string; label: string }[];
  glass?: boolean;
  variant?: 'tabs';
}>();
const model = defineModel<string>({ required: true });
</script>

<template>
  <fieldset class="tk-segmented" :class="{ 'tk-segmented-glass': glass && !variant, 'tk-segmented-tabs': variant === 'tabs' }">
    <legend class="tk-sr-only">{{ label }}</legend>
    <label v-for="option in options" :key="option.value" class="tk-segment">
      <input
        v-model="model"
        class="tk-sr-only"
        :name="id"
        type="radio"
        :value="option.value"
      >
      <span>{{ option.label }}<slot name="suffix" :value="option.value" /></span>
    </label>
  </fieldset>
</template>
