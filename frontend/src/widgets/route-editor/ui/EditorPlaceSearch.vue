<script setup lang="ts">
import {
  computed,
  nextTick,
  ref,
  useId,
  useTemplateRef,
  watch,
} from 'vue';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiScrollArea,
  UiSearchField,
  UiSelect,
  UiSkeleton,
} from '@fsd/shared/ui/kit';
import type {
  EditorPoiMatch,
  EditorPoiSearchCriteria,
  EditorPoiSearchModel,
} from '../types';
import EditorIssue from './EditorIssue.vue';
import { distanceLabel } from './presentation';

const props = withDefaults(defineProps<{ model?: EditorPoiSearchModel | null }>(), { model: null });
const emit = defineEmits<{
  attach: [match: EditorPoiMatch];
  change: [criteria: EditorPoiSearchCriteria];
  close: [];
  locate: [match: EditorPoiMatch];
  open: [];
  retry: [];
  submit: [];
}>();
const scopes = [
  { value: 'all', label: 'Все места' },
  { value: 'global', label: 'Глобальные' },
  { value: 'mine', label: 'Мои' },
  { value: 'trip', label: 'В этом путешествии' },
] as const;
const id = useId();
const launcher = useTemplateRef<InstanceType<typeof UiButton>>('launcher');
const search = useTemplateRef<InstanceType<typeof UiSearchField>>('search');
const results = useTemplateRef<InstanceType<typeof UiScrollArea>>('results');
const filtersOpen = ref(false);
const pendingAction = ref<'locate' | 'attach'>();
const externalIssue = computed(() => {
  if (props.model?.externalStatus === 'partial') {
    return 'Часть адресов и мест OpenStreetMap сейчас недоступна.';
  }
  if (props.model?.externalStatus === 'unavailable') {
    return 'Поиск по адресам и местам OpenStreetMap сейчас недоступен.';
  }
  return undefined;
});

function focusLauncher() {
  const element = launcher.value?.$el as HTMLElement | undefined;
  element?.focus({ preventScroll: true });
}

defineExpose({ focusLauncher });

function change(criteria: Partial<EditorPoiSearchCriteria>) {
  if (props.model) {
    const { query, scope, wholeMap } = props.model;
    emit('change', {
      query,
      scope,
      wholeMap,
      ...criteria,
    });
  }
}

function chooseScope(values: readonly string[]) {
  const scope = scopes.find(option => option.value === values[0])?.value;
  if (scope) {
    change({ scope });
  }
}

function details(match: EditorPoiMatch) {
  return [
    match.categoryLabel,
    match.locationLabel,
    match.distanceMeters === undefined ? undefined : distanceLabel(match.distanceMeters),
    match.inTrip ? 'В путешествии' : undefined,
  ].filter(Boolean).join(' · ');
}

function choose(match: EditorPoiMatch, action: 'locate' | 'attach') {
  pendingAction.value = action;
  if (action === 'attach') {
    emit('attach', match);
  }
  else {
    emit('locate', match);
  }
}

function navigateResults(event: KeyboardEvent, direction: -1 | 1) {
  if (event.isComposing || !(event.target instanceof HTMLElement)) {
    return;
  }
  const buttons = Array.from(results.value?.viewport?.querySelectorAll<HTMLButtonElement>('.editor-place-search-result:not(:disabled)') ?? []);
  const index = buttons.findIndex(button => button === event.target);
  if (index < 0 && !event.target.matches('input[type="search"]')) {
    return;
  }
  if (index === 0 && direction < 0) {
    event.preventDefault();
    search.value?.focus({ preventScroll: true });
    return;
  }
  const target = buttons[index < 0 && direction < 0 ? buttons.length - 1 : index + direction];
  if (target) {
    event.preventDefault();
    target.focus();
  }
}

watch(() => Boolean(props.model), async (open) => {
  filtersOpen.value = false;
  if (open) {
    await nextTick();
    search.value?.focus({ preventScroll: true });
  }
}, { immediate: true });

watch([() => props.model?.query, () => props.model?.scope, () => props.model?.wholeMap], () => {
  if (results.value?.viewport) {
    results.value.viewport.scrollTop = 0;
  }
});
</script>

<template>
  <div class="editor-place-search" :data-open="Boolean(model) || undefined">
    <UiButton
      ref="launcher"
      :aria-controls="model ? id : undefined"
      :aria-expanded="Boolean(model)"
      aria-label="Поиск мест"
      class="editor-place-search-launcher tk-map-controls-surface"
      :disabled="Boolean(model?.pendingId)"
      icon-only
      title="Поиск мест"
      @click="model ? emit('close') : emit('open')"
    ><UiIcon :name="model ? 'close' : 'search'" /></UiButton>
    <div
      v-if="model"
      :id="id"
      aria-label="Поиск мест"
      class="editor-place-search-panel"
      role="search"
      @keydown.down="navigateResults($event, 1)"
      @keydown.up="navigateResults($event, -1)"
    >
      <div class="editor-place-search-input">
        <UiSearchField
          ref="search"
          :disabled="Boolean(model.pendingId)"
          :label="model.scope === 'all' ? 'Адрес или название' : 'Название места'"
          :maxlength="240"
          :model-value="model.query"
          @confirm="emit('submit')"
          @update:model-value="change({ query: [...$event].slice(0, 120).join('') })"
        />
        <UiButton
          :aria-controls="filtersOpen ? `${id}-filters` : undefined"
          :aria-expanded="filtersOpen"
          aria-label="Область поиска"
          class="editor-place-search-filter"
          :data-filtered="model.scope !== 'all' || undefined"
          :disabled="Boolean(model.pendingId)"
          icon-only
          title="Область поиска"
          variant="ghost"
          @click="filtersOpen = !filtersOpen"
        ><UiIcon name="filters" /></UiButton>
      </div>
      <div v-if="filtersOpen" :id="`${id}-filters`" class="editor-place-search-filters">
        <UiSelect
          :disabled="Boolean(model.pendingId)"
          label="Показывать места"
          :model-value="[model.scope]"
          :options="scopes"
          @update:model-value="chooseScope"
        />
        <UiButton
          v-if="model.scope !== 'all'"
          :disabled="Boolean(model.pendingId)"
          variant="ghost"
          @click="change({ wholeMap: !model.wholeMap })"
        >{{ model.wholeMap ? 'Искать в области карты' : 'Искать по всей карте' }}</UiButton>
      </div>
      <UiScrollArea
        v-if="model.status !== 'idle'"
        ref="results"
        aria-label="Подсказки поиска"
        class="editor-place-search-results"
        role="region"
      >
        <template v-if="model.status === 'loading'">
          <p class="tk-sr-only" role="status">Ищем места…</p>
          <UiSkeleton v-for="index in 3" :key="index" class="editor-place-search-skeleton" />
        </template>
        <template v-else>
          <div v-if="model.status === 'error' || externalIssue || model.actionIssue" class="editor-place-search-feedback">
            <EditorIssue v-if="model.actionIssue" compact :issue="model.actionIssue" />
            <EditorIssue v-if="model.status === 'error' || externalIssue" compact :issue="model.issue || externalIssue || 'Не удалось найти места.'" />
            <UiButton
              v-if="model.status === 'error' || externalIssue"
              :disabled="Boolean(model.pendingId)"
              size="sm"
              variant="ghost"
              @click="emit('retry')"
            >Повторить поиск</UiButton>
          </div>
          <p v-else-if="!model.items.length" class="editor-place-search-feedback" role="status">Места не найдены.</p>
          <p v-if="model.items.length" class="tk-sr-only" role="status">Найдено мест — {{ model.items.length }}</p>
          <ul v-if="model.items.length" class="editor-place-search-list">
            <li v-for="(match, index) in model.items" :key="match.id" class="editor-place-search-row">
              <UiButton
                :aria-describedby="`${id}-result-${index}`"
                :aria-label="`На карте · ${match.name}`"
                class="editor-place-search-result"
                :disabled="Boolean(model.pendingId)"
                :loading="model.pendingId === match.id && pendingAction === 'locate'"
                variant="ghost"
                @click="choose(match, 'locate')"
              >
                <span class="editor-place-search-copy">
                  <strong>{{ match.name }}</strong>
                  <span :id="`${id}-result-${index}`">{{ details(match) }}</span>
                </span>
              </UiButton>
              <UiButton
                v-if="!match.inTrip && !match.source"
                :aria-label="`Добавить в путешествие · ${match.name}`"
                :disabled="Boolean(model.pendingId)"
                icon-only
                :loading="model.pendingId === match.id && pendingAction === 'attach'"
                title="Добавить в путешествие"
                variant="ghost"
                @click="choose(match, 'attach')"
              ><UiIcon name="plus" /></UiButton>
            </li>
          </ul>
          <p v-if="model.items.some(match => match.source === 'osm')" class="editor-place-search-attribution">
            <a
              class="tk-text-link"
              href="https://www.openstreetmap.org/copyright"
              rel="noopener"
              target="_blank"
            >© OpenStreetMap contributors</a>
          </p>
        </template>
      </UiScrollArea>
    </div>
  </div>
</template>

<style scoped>
.editor-place-search {
  --place-search-inset: 16px;
  position: absolute;
  z-index: 6;
  inset: var(--place-search-inset) var(--place-search-inset) auto auto;
  pointer-events: none;
}

.editor-place-search[data-open] {
  inset-block-end: calc(var(--editor-tools-bottom) + var(--tk-target) + var(--tk-space-2));
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--tk-target);
  align-items: start;
  gap: var(--tk-space-2);
  inline-size: min(27rem, calc(100% - var(--place-search-inset) * 2));
}

.editor-place-search-launcher {
  grid-area: 1 / 2;
  inline-size: var(--tk-target);
  border-radius: 50%;
  pointer-events: auto;
}

.editor-place-search-panel {
  grid-area: 1 / 1;
  display: flex;
  flex-direction: column;
  gap: var(--tk-space-1);
  max-block-size: 100%;
  min-block-size: 0;
}

.editor-place-search-input, .editor-place-search-filters, .editor-place-search-results {
  min-inline-size: 0;
  box-sizing: border-box;
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
  box-shadow: var(--tk-shadow);
  pointer-events: auto;
}

.editor-place-search-input {
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--tk-target);
  align-items: center;
}

.editor-place-search-input :deep(.tk-search-field) {
  --tk-text-start: var(--tk-space-3);
  min-inline-size: 0;
}

.editor-place-search-input :deep(.tk-search-icon) {
  display: none;
}

.editor-place-search-input :deep(.tk-text-input) {
  border-color: transparent;
  background: transparent;
}

.editor-place-search-input :deep(.tk-text-input:focus) {
  border-color: var(--tk-accent);
}

.editor-place-search-filter[data-filtered] {
  color: var(--tk-accent);
}

.editor-place-search-filters, .editor-place-search-feedback {
  display: grid;
  gap: var(--tk-space-2);
  margin: 0;
  padding: var(--tk-space-2);
}

.editor-place-search-filters {
  position: relative;
  z-index: 1;
}

.editor-place-search-results {
  max-block-size: min(24rem, 50dvh);
  padding-block: var(--tk-space-1);
}

.editor-place-search-list {
  display: grid;
  margin: 0;
  padding: 0 var(--tk-space-1);
  list-style: none;
}

.editor-place-search-row {
  display: flex;
  align-items: center;
}

.editor-place-search-result {
  flex: 1 1 auto;
  justify-content: flex-start;
  min-inline-size: 0;
  block-size: auto;
  padding: var(--tk-space-2);
  text-align: start;
}

.editor-place-search-result :deep(.tk-ui-button-content), .editor-place-search-copy {
  min-inline-size: 0;
}

.editor-place-search-copy {
  display: grid;
  gap: .125rem;
  white-space: normal;
  overflow-wrap: anywhere;
}

.editor-place-search-copy > span, .editor-place-search-attribution {
  color: var(--tk-muted);
  font-size: var(--tk-text-sm);
  font-weight: normal;
}

.editor-place-search-attribution {
  margin: 0;
  padding: var(--tk-space-1) var(--tk-space-3);
}

.editor-place-search-attribution a {
  color: inherit;
}

.editor-place-search-skeleton {
  block-size: calc(var(--tk-target) + var(--tk-space-2));
  margin: var(--tk-space-1) var(--tk-space-2);
}

@media (max-width: 767px) {
  .editor-place-search {
    --place-search-inset: 12px;
  }
}
</style>
