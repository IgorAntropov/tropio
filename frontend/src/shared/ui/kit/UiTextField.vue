<script setup lang="ts">
import {
  computed,
  ref,
  useId,
  watch,
} from 'vue';

const id = useId();
const model = defineModel<string>({ required: true });
const props = defineProps<{
  label: string;
  name?: string;
  placeholder?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  type?: 'text' | 'email' | 'password';
  autocomplete?: string;
  maxlength?: number;
  rows?: number;
  maxRows?: number;
}>();

defineSlots<{
  trailing?(props: { inputId: string; disabled: boolean }): unknown;
}>();

const emit = defineEmits<{ blur: [event: FocusEvent] }>();
const textarea = ref<HTMLTextAreaElement>();
const rowSizing = computed(() => props.rows && props.maxRows
  ? {
      '--tk-text-rows': props.rows,
      '--tk-text-max-rows': Math.max(props.rows, props.maxRows),
    }
  : undefined);

const control = computed(() => ({
  id,
  'name': props.name,
  'placeholder': props.placeholder || ' ',
  'autocomplete': props.autocomplete,
  'maxlength': props.maxlength,
  'required': props.required,
  'disabled': props.disabled,
  'aria-invalid': props.error ? true : undefined,
  'aria-describedby': props.error ? `${id}-error` : props.hint ? `${id}-hint` : undefined,
}));

function syncValue(event: Event) {
  const input = event.currentTarget as HTMLInputElement | HTMLTextAreaElement;
  if (model.value !== input.value) {
    model.value = input.value;
  }
}

function onAutofill(event: AnimationEvent) {
  if (event.animationName === 'tk-text-autofill') {
    syncValue(event);
  }
}

function onBlur(event: FocusEvent) {
  syncValue(event);
  emit('blur', event);
}

function resizeTextarea() {
  const field = textarea.value;
  if (!field || !rowSizing.value) {
    return;
  }
  field.style.overflowY = 'hidden';
  field.style.blockSize = 'auto';
  const style = getComputedStyle(field);
  const borders = parseFloat(style.borderBlockStartWidth) + parseFloat(style.borderBlockEndWidth);
  field.style.blockSize = `${field.scrollHeight + borders}px`;
  field.style.removeProperty('overflow-y');
}

watch(model, resizeTextarea, { flush: 'post' });
watch([textarea, rowSizing], ([field, sizing], _, cleanup) => {
  if (!field) {
    return;
  }
  if (!sizing) {
    field.style.removeProperty('block-size');
    return;
  }
  resizeTextarea();
  let width = field.offsetWidth;
  const observer = new ResizeObserver(() => {
    if (field.offsetWidth !== width) {
      width = field.offsetWidth;
      resizeTextarea();
    }
  });
  observer.observe(field);
  cleanup(() => observer.disconnect());
}, { flush: 'post' });
</script>

<template>
  <div class="tk-field">
    <div class="tk-text-control" :class="{ 'tk-text-control-with-action': $slots.trailing }">
      <textarea
        v-if="rows"
        ref="textarea"
        v-model="model"
        v-bind="control"
        class="tk-input tk-text-input tk-textarea"
        :class="{ 'tk-textarea-autogrow': rowSizing }"
        :rows="rows"
        :style="rowSizing"
        @blur="onBlur"
        @change="syncValue"
      />
      <input
        v-else
        v-model="model"
        v-bind="control"
        class="tk-input tk-text-input"
        :type="type"
        @animationstart="onAutofill"
        @blur="onBlur"
        @change="syncValue"
      >
      <label class="tk-label tk-text-label" :for="id">
        {{ label }} <span v-if="required" aria-hidden="true" class="tk-required">*</span>
      </label>
      <div v-if="$slots.trailing" class="tk-text-trailing">
        <slot :disabled="Boolean(disabled)" :input-id="id" name="trailing" />
      </div>
    </div>
    <p
      v-if="error"
      :id="`${id}-error`"
      class="tk-field-error"
      role="alert"
    >{{ error }}</p>
    <p v-else-if="hint" :id="`${id}-hint`" class="tk-field-hint">{{ hint }}</p>
  </div>
</template>
