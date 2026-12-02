<script setup lang="ts">
import {
  nextTick,
  useId,
  useTemplateRef,
} from 'vue';
import { UiIcon } from '../icon';
import UiButton from './UiButton.vue';

const props = defineProps<{
  label: string;
  submitLabel?: string;
  name?: string;
  maxlength?: number;
  disabled?: boolean;
}>();
const model = defineModel<string>({ required: true });
const emit = defineEmits<{ confirm: [] }>();
const id = useId();
const input = useTemplateRef<HTMLInputElement>('input');

function onEnter(event: KeyboardEvent) {
  if (!event.isComposing && !props.submitLabel) {
    event.preventDefault();
    emit('confirm');
  }
}

async function clear() {
  model.value = '';
  input.value?.focus({ preventScroll: true });
  if (props.submitLabel) {
    await nextTick();
    input.value?.form?.requestSubmit();
  }
}

defineExpose({ focus: (options?: FocusOptions) => input.value?.focus(options) });
</script>

<template>
  <div class="tk-text-control tk-search-field" :class="{ 'tk-search-field-clearable': model && !disabled }">
    <input
      :id="id"
      ref="input"
      v-model="model"
      autocomplete="off"
      class="tk-input tk-text-input"
      :disabled="disabled"
      :maxlength="maxlength"
      :name="name"
      placeholder=" "
      type="search"
      @keydown.enter="onEnter"
    >
    <label class="tk-label tk-text-label" :for="id">{{ label }}</label>
    <component
      :is="submitLabel ? 'button' : 'span'"
      :aria-hidden="submitLabel ? undefined : true"
      :aria-label="submitLabel"
      class="tk-search-icon"
      :class="{ 'tk-button tk-icon-button': submitLabel }"
      :disabled="submitLabel ? disabled : undefined"
      :title="submitLabel"
      :type="submitLabel ? 'submit' : undefined"
    >
      <UiIcon height="19" name="search" width="19" />
    </component>
    <UiButton
      v-if="model && !disabled"
      aria-label="Очистить поиск"
      class="tk-search-clear"
      icon-only
      variant="ghost"
      @click="clear"
    ><UiIcon height="16" name="close" width="16" /></UiButton>
  </div>
</template>

<style scoped>
.tk-search-field { --tk-text-start: var(--tk-target); --tk-text-color: var(--tk-line); }
.tk-search-field-clearable { --tk-text-end: var(--tk-target); }
.tk-search-field .tk-text-input { min-block-size: var(--tk-target); padding-block: calc(9px - var(--tk-text-border)); }
.tk-search-field .tk-text-input::-webkit-search-cancel-button { display: none; }
.tk-search-icon { display: grid; position: absolute; inset-inline-start: 0; inset-block-start: 50%; place-items: center; inline-size: var(--tk-target); transform: translateY(-50%); color: var(--tk-muted); pointer-events: none; }
button.tk-search-icon { border-color: transparent; background: transparent; color: var(--tk-accent); pointer-events: auto; }
button.tk-search-icon:hover:not(:disabled) { background: var(--tk-raised); }
button.tk-search-icon:focus-visible { outline-offset: -3px; }
.tk-search-clear { position: absolute; inset-inline-end: 0; inset-block-start: 50%; inline-size: var(--tk-target); transform: translateY(-50%); }
.tk-search-clear.tk-ui-button[data-variant="ghost"]:hover:not(:disabled) { background: transparent; }
@media (hover: hover) {
  .tk-search-clear:hover :deep(.tk-icon) { scale: 1.15; }
}
.tk-search-clear:focus-visible { outline-offset: -3px; }
</style>
