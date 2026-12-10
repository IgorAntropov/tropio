<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  useId,
  watch,
} from 'vue';
import { UiEmptyState } from '../empty-state/index';
import { UiIcon } from '../icon';
import type { IconName } from '../icon';
import UiSearchField from './UiSearchField.vue';

type Option = {
  value: string;
  label: string;
  icon?: IconName;
  disabled?: boolean;
};

const props = withDefaults(defineProps<{
  label: string;
  labelHidden?: boolean;
  options: readonly Option[];
  placeholder?: string;
  multiple?: boolean;
  iconSummary?: boolean;
  searchable?: boolean;
  disabled?: boolean;
  pending?: boolean;
  error?: string;
}>(), { placeholder: 'Выбрать', error: undefined });

defineSlots<{ label?(): unknown }>();

const model = defineModel<readonly string[]>({ default: () => [] });
const { $i18n } = useNuxtApp();
const noResults = computed(() => $i18n?.t('select.empty') ?? 'Ничего не найдено');
const id = useId();
const root = ref<HTMLElement>();
const trigger = ref<HTMLButtonElement>();
const panel = ref<HTMLElement>();
const search = ref<InstanceType<typeof UiSearchField>>();
const dialog = computed(() => trigger.value?.closest('dialog'));
const open = ref(false);
const opensAbove = ref(false);
const availableHeight = ref<number>();
const query = ref('');
let navigatingRadios = false;
let internalPointer = false;
const selected = computed(() => props.options.filter(option => model.value.includes(option.value)));
const visible = computed(() => {
  const needle = query.value.trim().toLocaleLowerCase('ru');
  return props.options.filter(option => option.label.toLocaleLowerCase('ru').includes(needle));
});
const summary = computed(() => selected.value.map(option => option.label).join(', ') || props.placeholder);
const showIcons = computed(() => props.iconSummary && !props.pending && selected.value.length > 0 && selected.value.every(option => option.icon));

function close(returnFocus = false) {
  if (!open.value) {
    return;
  }
  open.value = false;
  query.value = '';
  navigatingRadios = false;
  if (returnFocus) {
    trigger.value?.focus({ preventScroll: !!dialog.value });
  }
}

async function toggle() {
  if (props.pending) {
    return;
  }
  if (open.value) {
    close(true);
    return;
  }
  open.value = true;
  await nextTick();
  const option = panel.value?.querySelector<HTMLInputElement>('.tk-select-option input:checked:not(:disabled)')
    ?? panel.value?.querySelector<HTMLInputElement>('.tk-select-option input:not(:disabled)');
  const target = search.value ?? option ?? panel.value;
  target?.focus({ preventScroll: !!dialog.value });
  const label = option?.closest('label');
  const popup = panel.value;
  if (dialog.value && !search.value && label && popup) {
    const offset = label.getBoundingClientRect().top - popup.getBoundingClientRect().top;
    if (offset < 0 || offset + label.offsetHeight > popup.clientHeight) {
      popup.scrollTop += offset;
    }
  }
}

watch([open, dialog], ([active, modal], _previous, onCleanup) => {
  const button = trigger.value;
  const popup = panel.value;
  if (!active || !modal || !button || !popup) {
    opensAbove.value = false;
    availableHeight.value = undefined;
    return;
  }
  const boundaries: HTMLElement[] = [];
  let layer: HTMLElement = modal;
  for (let parent = button.parentElement; parent && parent !== modal; parent = parent.parentElement) {
    if ('showPopover' in parent && parent.matches(':popover-open')) {
      layer = parent;
      break;
    }
    if (getComputedStyle(parent).overflowY !== 'visible') {
      boundaries.push(parent);
    }
  }
  boundaries.push(layer);
  const viewport = window.visualViewport;
  const place = () => {
    let top = viewport?.offsetTop ?? 0;
    let bottom = top + (viewport?.height ?? document.documentElement.clientHeight);
    for (const boundary of boundaries) {
      const start = boundary.getBoundingClientRect().top + boundary.clientTop;
      top = Math.max(top, start);
      bottom = Math.min(bottom, start + boundary.clientHeight);
    }
    const rect = button.getBoundingClientRect();
    if (rect.bottom <= top || rect.top >= bottom) {
      close();
      return;
    }
    const styles = getComputedStyle(popup);
    const gap = parseFloat(styles.paddingBlockStart);
    const below = bottom - rect.bottom - 2 * gap;
    const above = rect.top - top - 2 * gap;
    const height = Math.min(popup.scrollHeight + popup.offsetHeight - popup.clientHeight, parseFloat(styles.getPropertyValue('--tk-select-max-height')));
    opensAbove.value = below < height && above > below;
    availableHeight.value = Math.max(0, Math.floor(opensAbove.value ? above : below));
  };
  place();
  const resize = new ResizeObserver(place);
  for (const boundary of boundaries) {
    resize.observe(boundary);
  }
  resize.observe(button);
  resize.observe(popup);
  const content = new MutationObserver(place);
  content.observe(layer, { childList: true, subtree: true, characterData: true });
  const events = new AbortController();
  const options = { capture: true, signal: events.signal };
  window.addEventListener('resize', place, options);
  window.addEventListener('scroll', place, options);
  viewport?.addEventListener('scroll', place, options);
  viewport?.addEventListener('resize', place, options);
  onCleanup(() => {
    events.abort();
    content.disconnect();
    resize.disconnect();
  });
}, { flush: 'post' });

function change(value: string, checked: boolean) {
  if (props.multiple) {
    model.value = checked ? [...model.value, value] : model.value.filter(item => item !== value);
    return;
  }
  model.value = [value];
}

function choose(event: KeyboardEvent, value: string) {
  if (props.multiple) {
    if (props.iconSummary && event.key === 'Enter') {
      event.preventDefault();
      change(value, !model.value.includes(value));
    }
    return;
  }
  event.preventDefault();
  change(value, true);
  close(true);
}

function selectOption(event: MouseEvent, option: Option) {
  if (props.multiple || option.disabled || navigatingRadios) {
    return;
  }
  event.preventDefault();
  change(option.value, true);
  close(true);
}

function searchEnter() {
  const available = visible.value.filter(option => !option.disabled);
  const only = available.length === 1 ? available[0] : undefined;
  if (only && !props.multiple) {
    change(only.value, true);
    close(true);
    return;
  }
  panel.value?.querySelector<HTMLInputElement>('.tk-select-option input:not(:disabled)')?.focus();
}

function clear() {
  model.value = [];
  const target = search.value ?? panel.value;
  target?.focus();
}

function onPointer(event: PointerEvent) {
  internalPointer = event.target instanceof Node && Boolean(root.value?.contains(event.target));
  if (!internalPointer) {
    close();
  }
}

function onFocusOut(event: FocusEvent) {
  if (!internalPointer && event.relatedTarget instanceof Node && !root.value?.contains(event.relatedTarget)) {
    close();
  }
}

function onEscape(event: KeyboardEvent) {
  if (!open.value) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  close(true);
}

onMounted(() => document.addEventListener('pointerdown', onPointer));
onUnmounted(() => document.removeEventListener('pointerdown', onPointer));
watch(() => props.disabled || props.pending, (blocked) => {
  if (blocked) {
    close(props.pending && !props.disabled && Boolean(panel.value?.contains(document.activeElement)));
  }
});
</script>

<template>
  <div
    ref="root"
    class="tk-field tk-select"
    :class="{ 'tk-select-icon-summary': iconSummary }"
    @click.capture="internalPointer = false"
    @focusout="onFocusOut"
    @keydown.capture="internalPointer = false"
    @keydown.esc="onEscape"
    @pointercancel="internalPointer = false"
  >
    <span :id="`${id}-label`" :class="labelHidden ? 'tk-sr-only' : 'tk-label'">
      <slot name="label">{{ label }}</slot>
    </span>
    <div class="tk-select-anchor">
      <button
        ref="trigger"
        :aria-busy="pending"
        :aria-controls="id"
        :aria-describedby="error ? `${id}-error` : undefined"
        :aria-disabled="pending || undefined"
        :aria-expanded="open"
        :aria-invalid="error ? 'true' : undefined"
        :aria-label="iconSummary ? label + ' — ' + summary : undefined"
        :aria-labelledby="iconSummary ? undefined : `${id}-label ${id}-value`"
        class="tk-select-trigger"
        :disabled="disabled"
        type="button"
        @click="toggle"
        @mousedown.left="dialog && $event.preventDefault()"
      >
        <span v-if="showIcons" aria-hidden="true" class="tk-select-icons">
          <span v-for="option in selected" :key="option.value" :title="option.label"><UiIcon v-if="option.icon" :name="option.icon" /></span>
        </span>
        <template v-else>
          <UiIcon v-if="selected.length === 1 && selected[0]?.icon" :name="selected[0].icon" />
          <span :id="`${id}-value`" class="tk-select-value">{{ pending ? 'Загружаем…' : summary }}</span>
        </template>
        <span v-if="multiple && selected.length && !iconSummary" aria-hidden="true" class="tk-select-count">{{ selected.length }}</span>
        <i v-if="pending" aria-hidden="true" class="tk-spinner" />
        <i v-else aria-hidden="true" class="tk-chevron" />
      </button>
      <div
        v-show="open && !disabled && !pending"
        :id="id"
        ref="panel"
        class="tk-select-panel"
        :data-placement="availableHeight === undefined ? undefined : opensAbove ? 'above' : 'below'"
        :style="availableHeight === undefined ? undefined : { '--tk-select-available': `${availableHeight}px` }"
        tabindex="-1"
      >
        <UiSearchField
          v-if="searchable"
          ref="search"
          v-model="query"
          :label="`Поиск · ${label}`"
          @confirm="searchEnter"
        />
        <fieldset
          class="tk-select-options"
          :data-multiple="multiple"
          @keydown="navigatingRadios = $event.key.startsWith('Arrow')"
          @keyup="navigatingRadios = false"
          @pointerdown="navigatingRadios = false"
        >
          <legend class="tk-sr-only">{{ label }}</legend>
          <UiEmptyState
            v-if="open && !visible.length"
            :description="noResults"
            illustration="search"
            role="status"
            size="inline"
          />
          <label
            v-for="option in visible"
            :key="option.value"
            class="tk-select-option"
            @click="selectOption($event, option)"
          >
            <input
              :checked="model.includes(option.value)"
              :class="{ 'tk-sr-only': !multiple }"
              :disabled="option.disabled"
              :name="id"
              :type="multiple ? 'checkbox' : 'radio'"
              @change="change(option.value, ($event.target as HTMLInputElement).checked)"
              @keydown.enter="choose($event, option.value)"
              @keydown.space="choose($event, option.value)"
            >
            <UiIcon v-if="option.icon" :name="option.icon" />
            <span class="tk-select-option-label">{{ option.label }}</span>
            <UiIcon v-if="!multiple && model.includes(option.value)" class="tk-checkmark" name="check" />
          </label>
        </fieldset>
        <button
          v-if="multiple"
          class="tk-button tk-button-text"
          :disabled="!model.length"
          type="button"
          @click="clear"
        >Сбросить</button>
      </div>
    </div>
    <p v-if="error" :id="`${id}-error`" class="tk-field-error">{{ error }}</p>
  </div>
</template>
