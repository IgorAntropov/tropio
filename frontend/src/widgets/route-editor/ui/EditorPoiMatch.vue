<script setup lang="ts">
import { computed } from 'vue';
import type { EditorPoiMatch } from '../types';
import { distanceLabel } from './presentation';

const props = defineProps<{ match: EditorPoiMatch }>();
const details = computed(() => [
  props.match.categoryLabel,
  props.match.locationLabel,
  props.match.distanceMeters === undefined ? undefined : distanceLabel(props.match.distanceMeters),
].filter(Boolean).join(' · '));
</script>

<template>
  <div class="editor-poi-match">
    <div class="editor-poi-match-copy">
      <strong>{{ match.name }}</strong>
      <span>{{ details }}</span>
      <span v-if="match.inTrip" class="editor-poi-match-membership">Уже в путешествии</span>
    </div>
    <div v-if="$slots.actions" class="editor-poi-match-actions"><slot name="actions" /></div>
  </div>
</template>

<style scoped>
.editor-poi-match {
  display: grid;
  min-inline-size: 0;
  gap: var(--tk-space-2);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
  padding: var(--tk-space-3);
}

.editor-poi-match-copy {
  display: grid;
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

.editor-poi-match-copy span {
  color: var(--tk-muted);
  font-size: var(--tk-text-sm);
}

.editor-poi-match-copy .editor-poi-match-membership {
  color: var(--tk-success);
}

.editor-poi-match-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--tk-space-2);
}

.editor-poi-match-actions :deep(.tk-button) {
  inline-size: auto;
  max-inline-size: 100%;
}

@media (max-width: 380px) {
  .editor-poi-match-actions :deep(.tk-button) {
    inline-size: 100%;
  }
}
</style>
