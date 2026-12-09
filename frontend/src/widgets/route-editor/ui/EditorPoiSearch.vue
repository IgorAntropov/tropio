<script setup lang="ts">
import {
  computed,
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

const props = defineProps<{ model: EditorPoiSearchModel; replacementSourceId?: string }>();
const emit = defineEmits<{
  change: [criteria: EditorPoiSearchCriteria];
  retry: [];
  close: [];
  locate: [match: PoiMatch];
  attach: [match: PoiMatch];
  select: [match: PoiMatch];
}>();
const search = useTemplateRef<InstanceType<typeof UiSearchField>>('search');
const results = useTemplateRef<InstanceType<typeof UiScrollArea>>('results');
const pendingAction = shallowRef<'locate' | 'attach'>();
const items = computed(() => props.replacementSourceId
  ? props.model.items.filter(match => match.id !== props.replacementSourceId)
  : props.model.items);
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
    :title="replacementSourceId ? 'Выбрать место для замены' : 'Поиск POI'"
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
      :aria-label="model.suggested ? 'Похожие места' : 'Результаты поиска'"
      class="editor-poi-search-results"
      role="region"
    >
      <h3 v-if="model.suggested" class="editor-poi-search-heading">Похожие места</h3>
      <div v-if="model.status === 'loading'" class="editor-poi-search-list">
        <p class="tk-sr-only" role="status">{{ model.suggested ? 'Ищем похожие места…' : 'Ищем места…' }}</p>
        <UiSkeleton v-for="index in 3" :key="index" class="editor-poi-search-skeleton" />
      </div>
      <div v-else-if="model.status === 'error'" class="editor-poi-search-list">
        <EditorIssue compact :issue="model.issue || 'Не удалось найти места.'" />
        <UiButton variant="secondary" @click="emit('retry')">Повторить поиск</UiButton>
      </div>
      <p v-else-if="model.status === 'idle'" class="editor-poi-search-message" role="status">
        {{ model.suggested ? 'Совпадений рядом нет. Введи название места для поиска.' : 'Введи хотя бы два символа названия.' }}
      </p>
      <EditorIssue v-else-if="!items.length && model.actionIssue" compact :issue="model.actionIssue" />
      <p v-else-if="!items.length" class="editor-poi-search-message" role="status">
        {{ model.suggested ? 'Совпадений рядом нет. Введи название места для поиска.' : 'Места не найдены.' }}
      </p>
      <div v-else class="editor-poi-search-list">
        <p class="tk-sr-only" role="status">Найдено мест — {{ items.length }}</p>
        <EditorIssue v-if="model.actionIssue" compact :issue="model.actionIssue" />
        <EditorPoiMatch v-for="match in items" :key="match.id" :match="match">
          <template #actions>
            <UiButton
              v-if="replacementSourceId"
              :aria-label="`Выбрать для замены · ${match.name}`"
              :disabled="Boolean(model.pendingId)"
              :loading="model.pendingId === match.id"
              variant="primary"
              @click="emit('select', match)"
            >Выбрать для замены</UiButton>
            <UiButton
              v-else
              :aria-label="`На карте · ${match.name}`"
              :disabled="Boolean(model.pendingId)"
              :loading="model.pendingId === match.id && pendingAction === 'locate'"
              @click="locate(match)"
            >На карте</UiButton>
            <UiButton
              v-if="!replacementSourceId && !match.inTrip"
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

.editor-poi-search-heading {
  margin: 0 0 var(--tk-space-2);
  font-size: var(--tk-text-sm);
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
