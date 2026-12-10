<script setup lang="ts">
import {
  UiDialog,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import type { EditorSelection } from '../types';
import { useEditorCopy } from './presentation';

defineProps<{ kind: EditorSelection['type'] }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useEditorCopy();
</script>

<template>
  <UiDialog
    class="editor-dialog editor-object-pending"
    layout="content"
    :model-value="true"
    :subtitle="kind === 'track' ? t('preparingEdit') : undefined"
    :title="t(kind === 'point' ? 'editPoint' : 'editTrack')"
    @update:model-value="!$event && emit('close')"
  >
    <div aria-busy="true" class="editor-form">
      <span v-if="kind === 'point'" class="tk-sr-only" role="status">{{ t('preparingEdit') }}</span>
      <UiSkeleton class="editor-field-skeleton" />
      <UiSkeleton class="editor-description-skeleton" />
      <template v-if="kind === 'track'">
        <div class="editor-coordinate-fields">
          <UiSkeleton class="editor-field-skeleton" />
          <UiSkeleton class="editor-field-skeleton" />
        </div>
        <div class="editor-coordinate-fields">
          <UiSkeleton class="editor-field-skeleton" />
          <UiSkeleton class="editor-field-skeleton" />
        </div>
      </template>
      <UiSkeleton v-else class="editor-field-skeleton" />
      <UiSkeleton class="editor-tool-skeleton" />
      <div class="editor-form-footer">
        <button
          autofocus
          class="tk-button"
          type="button"
          @click="emit('close')"
        >{{ t('cancel') }}</button>
        <button class="tk-button tk-button-primary" disabled type="button">{{ t('save') }}</button>
      </div>
    </div>
  </UiDialog>
</template>

<style scoped>
.editor-field-skeleton {
  block-size: var(--tk-text-input-height);
}

.editor-description-skeleton {
  block-size: calc(5.6rem + 2 * var(--tk-space-3));
}

.editor-tool-skeleton {
  inline-size: 10rem;
  max-inline-size: 100%;
  block-size: var(--tk-target);
}
</style>
