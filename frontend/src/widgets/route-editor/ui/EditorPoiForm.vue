<script setup lang="ts">
import {
  computed,
  nextTick,
  ref,
  useTemplateRef,
  watch,
} from 'vue';
import {
  hasInvalidText,
  useFormValidation,
} from '@fsd/shared/ui/form';
import {
  UiButton,
  UiDialog,
  UiScrollArea,
  UiSelect,
  UiTextField,
} from '@fsd/shared/ui/kit';
import type {
  EditorPoiChange,
  EditorPoiDuplicates,
  EditorPoiInput,
  EditorPoiMatch as PoiMatch,
} from '../types';
import EditorIssue from './EditorIssue.vue';
import EditorPoiMatch from './EditorPoiMatch.vue';
import {
  coordinateLabel,
  useEditorCopy,
} from './presentation';

const props = defineProps<{
  data: EditorPoiInput;
  disabled?: boolean;
  busy?: boolean;
  duplicates?: EditorPoiDuplicates | null;
  onMap?: boolean;
  issue?: string | null;
  signInRequired?: boolean;
}>();
const emit = defineEmits<{
  save: [change: EditorPoiChange];
  close: [];
  edit: [];
  locate: [match: PoiMatch];
  accept: [match: PoiMatch];
  distinct: [reason: string];
}>();
const { t } = useEditorCopy();
const name = ref('');
const description = ref('');
const category = ref<readonly string[]>([]);
const distinct = ref(false);
const reason = ref('');
const formBody = useTemplateRef<InstanceType<typeof UiScrollArea>>('formBody');
const reasonField = useTemplateRef<InstanceType<typeof UiTextField>>('reasonField');
const createDistinctButton = useTemplateRef<InstanceType<typeof UiButton>>('createDistinctButton');
const reviewHeading = useTemplateRef<HTMLElement>('reviewHeading');
const nameField = useTemplateRef<InstanceType<typeof UiTextField>>('nameField');
let locateInvoker: HTMLElement | undefined;
const options = computed(() => props.data.categories.map(item => ({ value: item.category_id, label: item.label })));
const selectedCategory = computed(() => options.value.find(option => option.value === category.value[0])?.value);
const hasLikely = computed(() => props.duplicates?.items.some(match => match.kind === 'likely') ?? false);
const trimmedReason = computed(() => reason.value.trim());
const reasonError = computed(() => {
  if (!distinct.value || !hasLikely.value) {
    return undefined;
  }
  if (!trimmedReason.value) {
    return 'Укажи отличие нового места.';
  }
  if (hasInvalidText(trimmedReason.value)) {
    return t('invalidText');
  }
  if ([...trimmedReason.value].length > 240) {
    return 'Уложись в 240 символов.';
  }
  return undefined;
});
const canCreateDistinct = computed(() => distinct.value && !props.disabled && !reasonError.value);
const { valid, errors, touch } = useFormValidation({
  name: () => {
    const value = name.value.trim();
    if (!value) {
      return t('poiNameError');
    }
    if (hasInvalidText(value)) {
      return t('invalidText');
    }
    if ([...value].length > 120) {
      return t('nameTooLong');
    }
  },
  category: () => !selectedCategory.value ? t('poiCategoryError') : undefined,
  description: () => {
    if (hasInvalidText(description.value)) {
      return t('invalidText');
    }
    if ([...description.value.trim()].length > 4000) {
      return t('descriptionTooLong');
    }
  },
  reason: () => reasonError.value,
});

watch(() => props.duplicates, async (reviewing) => {
  distinct.value = false;
  reason.value = '';
  await nextTick();
  if (formBody.value?.viewport) {
    formBody.value.viewport.scrollTop = 0;
  }
  if (reviewing) {
    reviewHeading.value?.focus({ preventScroll: true });
  }
  else {
    nameField.value?.$el.querySelector('input')?.focus({ preventScroll: true });
  }
});

watch(() => props.onMap, async (showing) => {
  if (!showing && locateInvoker) {
    await nextTick();
    locateInvoker.focus({ preventScroll: true });
    locateInvoker = undefined;
  }
});

function touchCategory(event: FocusEvent) {
  const { currentTarget, relatedTarget } = event;
  if (currentTarget instanceof HTMLElement && (!(relatedTarget instanceof Node) || !currentTarget.contains(relatedTarget))) {
    touch('category');
  }
}

function submit() {
  if (props.duplicates) {
    if (canCreateDistinct.value) {
      emit('distinct', trimmedReason.value);
    }
    return;
  }
  if (props.disabled || !valid.value || !selectedCategory.value) {
    return;
  }
  emit('save', { name: name.value.trim(), description: description.value.trim(), category_id: selectedCategory.value });
}

function locate(match: PoiMatch, event: MouseEvent) {
  locateInvoker = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
  emit('locate', match);
}

async function chooseDistinct() {
  distinct.value = true;
  await nextTick();
  if (hasLikely.value) {
    reasonField.value?.$el.querySelector('textarea')?.focus();
  }
  else {
    createDistinctButton.value?.$el.focus();
  }
}
</script>

<template>
  <UiDialog
    class="editor-dialog editor-poi-entry"
    :model-value="!onMap"
    :persistent="busy"
    :subtitle="coordinateLabel(data.position)"
    :title="t('createPoi')"
    @update:model-value="!$event && !onMap && emit('close')"
  >
    <form class="editor-poi-entry-form" novalidate @submit.prevent="submit">
      <UiScrollArea ref="formBody" class="editor-poi-entry-body">
        <div class="editor-form">
          <EditorIssue
            v-if="issue"
            compact
            :issue="issue"
            :sign-in-required="signInRequired"
          />
          <template v-if="duplicates">
            <h3 ref="reviewHeading" class="editor-poi-review-heading" tabindex="-1">
              {{ hasLikely ? 'Похоже, это место уже есть' : 'Похожие места' }}
            </h3>
            <EditorPoiMatch v-for="match in duplicates.items" :key="match.id" :match="match">
              <template #actions>
                <UiButton
                  :aria-label="`На карте · ${match.name}`"
                  :disabled="disabled"
                  @click="locate(match, $event)"
                >На карте</UiButton>
                <UiButton
                  :aria-label="`Использовать существующее · ${match.name}`"
                  :disabled="disabled"
                  variant="primary"
                  @click="emit('accept', match)"
                >Использовать существующее</UiButton>
              </template>
            </EditorPoiMatch>
            <UiTextField
              v-if="distinct && hasLikely"
              ref="reasonField"
              v-model="reason"
              :disabled="disabled"
              :error="errors.reason"
              label="Чем отличается новое место?"
              :maxlength="240"
              required
              :rows="2"
              @blur="touch('reason')"
            />
          </template>
          <template v-else>
            <UiTextField
              ref="nameField"
              v-model="name"
              :disabled="disabled"
              :error="errors.name"
              :label="t('rename')"
              :maxlength="240"
              required
              @blur="touch('name')"
            />
            <UiSelect
              v-model="category"
              :disabled="disabled || !options.length"
              :error="errors.category"
              :label="t('poiCategory')"
              :options="options"
              :placeholder="t('poiCategoryPlaceholder')"
              @focusout="touchCategory"
            />
            <UiTextField
              v-model="description"
              :disabled="disabled"
              :error="errors.description"
              :label="t('description')"
              :maxlength="8000"
              :rows="3"
              @blur="touch('description')"
            />
            <p class="editor-support">{{ t('poiScope') }}</p>
          </template>
        </div>
      </UiScrollArea>
      <div class="editor-poi-entry-actions">
        <template v-if="duplicates">
          <UiButton :disabled="busy" variant="ghost" @click="emit('edit')">К полям</UiButton>
          <UiButton v-if="!distinct" :disabled="disabled" @click="chooseDistinct">Это другое место</UiButton>
          <UiButton
            v-else
            ref="createDistinctButton"
            :disabled="!canCreateDistinct"
            :loading="busy"
            type="submit"
            variant="primary"
          >Создать новое</UiButton>
        </template>
        <template v-else>
          <UiButton :disabled="busy" @click="emit('close')">{{ t('cancel') }}</UiButton>
          <UiButton
            :disabled="disabled || !valid"
            :loading="busy"
            type="submit"
            variant="primary"
          >{{ t('save') }}</UiButton>
        </template>
      </div>
    </form>
  </UiDialog>
</template>

<style scoped>
.editor-poi-entry {
  block-size: min(36rem, var(--tk-dialog-max-height));
}

.editor-poi-entry :deep(.tk-dialog-inner) {
  display: grid;
  block-size: 100%;
  grid-template-rows: auto minmax(0, 1fr);
  overflow: hidden;
}

.editor-poi-entry-form {
  display: grid;
  min-block-size: 0;
  grid-template-rows: minmax(0, 1fr) auto;
  gap: var(--tk-space-2);
}

.editor-poi-entry-body {
  padding: var(--tk-space-2) var(--tk-space-1);
}

.editor-poi-entry-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--tk-space-2);
}

.editor-poi-entry-actions .tk-button {
  inline-size: auto;
}

.editor-poi-review-heading {
  margin: 0;
  font-size: var(--tk-text-lg);
}

@media (max-width: 767px) {
  .editor-poi-entry {
    block-size: 100dvh;
  }
}
</style>
