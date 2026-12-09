<script setup lang="ts">
import {
  nextTick,
  onMounted,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue';
import {
  UiButton,
  UiDialog,
  UiScrollArea,
  UiSearchField,
  UiSelect,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import type {
  EditorPoiScope,
  EditorPoiSearchCriteria,
  EditorPoiSearchModel,
  EditorPoiMatch as PoiMatch,
} from '../types';
import EditorIssue from './EditorIssue.vue';
import EditorPoiMatch from './EditorPoiMatch.vue';

const props = defineProps<{ model: EditorPoiSearchModel }>();
const emit = defineEmits<{
  change: [criteria: EditorPoiSearchCriteria];
  retry: [];
  close: [];
  locate: [match: PoiMatch];
  attach: [match: PoiMatch];
}>();
const search = useTemplateRef<InstanceType<typeof UiSearchField>>('search');
const results = useTemplateRef<InstanceType<typeof UiScrollArea>>('results');
const pendingAction = shallowRef<'locate' | 'attach'>();
const scopes = [
  { value: 'global', label: 'Глобальные' },
  { value: 'mine', label: 'Мои' },
  { value: 'trip', label: 'В этом путешествии' },
] as const;

function change(criteria: Partial<EditorPoiSearchCriteria>) {
  const { query, scope, wholeMap } = props.model;
  emit('change', {
    query,
    scope,
    wholeMap,
    ...criteria,
  });
}

function chooseScope(values: readonly string[]) {
  const scope: EditorPoiScope | undefined = scopes.find(option => option.value === values[0])?.value;
  if (scope) {
    change({ scope });
  }
}

function locate(match: PoiMatch) {
  pendingAction.value = 'locate';
  emit('locate', match);
}

function attach(match: PoiMatch) {
  pendingAction.value = 'attach';
  emit('attach', match);
}

onMounted(async () => {
  await nextTick();
  search.value?.focus({ preventScroll: true });
});

watch([() => props.model.query, () => props.model.scope, () => props.model.wholeMap], () => {
  if (results.value?.viewport) {
    results.value.viewport.scrollTop = 0;
  }
});
</script>

<template>
  <UiDialog
    class="editor-dialog editor-poi-search"
    :model-value="true"
    :persistent="Boolean(model.pendingId)"
    title="Поиск POI"
    @update:model-value="!$event && emit('close')"
  >
    <div class="editor-poi-search-controls">
      <UiSearchField
        ref="search"
        :disabled="Boolean(model.pendingId)"
        label="Название места"
        :maxlength="240"
        :model-value="model.query"
        @update:model-value="change({ query: [...$event].slice(0, 120).join('') })"
      />
      <UiSelect
        :disabled="Boolean(model.pendingId)"
        label="Показывать места"
        :model-value="[model.scope]"
        :options="scopes"
        @update:model-value="chooseScope"
      />
      <UiButton
        class="editor-poi-search-area"
        :disabled="Boolean(model.pendingId)"
        variant="ghost"
        @click="change({ wholeMap: !model.wholeMap })"
      >
        {{ model.wholeMap ? 'Искать в области карты' : 'Искать по всей карте' }}
      </UiButton>
    </div>
    <UiScrollArea
      ref="results"
      aria-label="Результаты поиска"
      class="editor-poi-search-results"
      role="region"
    >
      <div v-if="model.status === 'loading'" class="editor-poi-search-list">
        <p class="tk-sr-only" role="status">Ищем места…</p>
        <UiSkeleton v-for="index in 3" :key="index" class="editor-poi-search-skeleton" />
      </div>
      <div v-else-if="model.status === 'error'" class="editor-poi-search-list">
        <EditorIssue compact :issue="model.issue || 'Не удалось найти места.'" />
        <UiButton variant="secondary" @click="emit('retry')">Повторить поиск</UiButton>
      </div>
      <p v-else-if="model.status === 'idle'" class="editor-poi-search-message" role="status">
        Введи хотя бы два символа названия.
      </p>
      <EditorIssue v-else-if="!model.items.length && model.actionIssue" compact :issue="model.actionIssue" />
      <p v-else-if="!model.items.length" class="editor-poi-search-message" role="status">
        Места не найдены.
      </p>
      <div v-else class="editor-poi-search-list">
        <p class="tk-sr-only" role="status">Найдено мест — {{ model.items.length }}</p>
        <EditorIssue v-if="model.actionIssue" compact :issue="model.actionIssue" />
        <EditorPoiMatch v-for="match in model.items" :key="match.id" :match="match">
          <template #actions>
            <UiButton
              :aria-label="`На карте · ${match.name}`"
              :disabled="Boolean(model.pendingId)"
              :loading="model.pendingId === match.id && pendingAction === 'locate'"
              @click="locate(match)"
            >На карте</UiButton>
            <UiButton
              v-if="!match.inTrip"
              :aria-label="`Добавить в путешествие · ${match.name}`"
              :disabled="Boolean(model.pendingId)"
              :loading="model.pendingId === match.id && pendingAction === 'attach'"
              variant="primary"
              @click="attach(match)"
            >Добавить в путешествие</UiButton>
          </template>
        </EditorPoiMatch>
      </div>
    </UiScrollArea>
  </UiDialog>
</template>

<style scoped>
.editor-poi-search {
  block-size: min(40rem, var(--tk-dialog-max-height));
}

.editor-poi-search :deep(.tk-dialog-inner) {
  display: grid;
  block-size: 100%;
  grid-template-rows: auto auto minmax(0, 1fr);
  overflow: hidden;
}

.editor-poi-search-controls {
  display: grid;
  gap: var(--tk-space-2);
  padding-block-start: var(--tk-space-1);
}

.editor-poi-search-area {
  inline-size: auto;
  justify-self: start;
}

.editor-poi-search-results {
  scrollbar-gutter: stable;
}

.editor-poi-search-list {
  display: grid;
  gap: var(--tk-space-2);
}

.editor-poi-search-skeleton {
  block-size: 7rem;
  border-radius: var(--tk-radius);
}

.editor-poi-search-message {
  margin: 0;
  color: var(--tk-muted);
}

@media (max-width: 767px) {
  .editor-poi-search {
    block-size: 100dvh;
  }
}
</style>
