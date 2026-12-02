<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue';
import {
  UiButton,
  UiScrollArea,
  UiScrollPagination,
  UiSearchField,
  UiSegmented,
  UiSkeleton,
} from '../kit';
import {
  findEmojis,
  loadEmojiCatalog,
  parseRecentEmojis,
  recentStorageKey,
  rememberRecentEmoji,
} from './catalog';

const emit = defineEmits<{ select: [emoji: string] }>();
const pageSize = 96;
const categories = [
  { value: 'all', label: 'Все' },
  { value: 'recent', label: 'Недавние' },
  { value: 'smileys', label: 'Смайлы и эмоции' },
  { value: 'people', label: 'Люди и жесты' },
  { value: 'nature', label: 'Животные и природа' },
  { value: 'food', label: 'Еда и напитки' },
  { value: 'travel', label: 'Путешествия и места' },
  { value: 'activities', label: 'Занятия' },
  { value: 'objects', label: 'Предметы' },
  { value: 'symbols', label: 'Символы' },
  { value: 'flags', label: 'Флаги' },
];

const category = ref('smileys');
const previousCategory = ref(category.value);
const query = ref('');
const recent = ref<string[]>([]);
const catalog = shallowRef<Awaited<ReturnType<typeof loadEmojiCatalog>>>();
const failed = ref(false);
const limit = ref(pageSize);
const active = ref(0);
const input = ref<InstanceType<typeof UiSearchField>>();
const categoryScroll = ref<InstanceType<typeof UiScrollArea>>();
const results = ref<InstanceType<typeof UiScrollArea>>();
const grid = ref<HTMLElement>();
const entries = computed(() => {
  const data = catalog.value;
  if (!data) {
    return [];
  }
  if (category.value === 'all') {
    return data.items;
  }
  if (category.value === 'recent') {
    return recent.value.flatMap(emoji => data.byEmoji.get(emoji) ?? []);
  }
  return data.groups.find(group => group.id === category.value)?.items ?? [];
});
const found = computed(() => findEmojis(entries.value, query.value));
const visible = computed(() => found.value.slice(0, limit.value));
const hasNextPage = computed(() => visible.value.length < found.value.length);
const emptyMessage = computed(() => category.value === 'recent' && !query.value.trim()
  ? 'Пока нет недавних эмоджи'
  : 'Эмоджи не найдены');

async function load() {
  failed.value = false;
  try {
    const data = await loadEmojiCatalog();
    catalog.value = data;
    try {
      recent.value = parseRecentEmojis(localStorage.getItem(recentStorageKey), data.byEmoji);
    }
    catch {
      recent.value = [];
    }
  }
  catch {
    failed.value = true;
  }
}

function choose(emoji: string) {
  recent.value = rememberRecentEmoji(emoji, recent.value);
  emit('select', emoji);
  try {
    localStorage.setItem(recentStorageKey, JSON.stringify(recent.value));
  }
  catch {
    return;
  }
}

function more() {
  limit.value += pageSize;
}

async function focusEntry(index: number) {
  if (!found.value.length) {
    return;
  }
  active.value = Math.max(0, Math.min(index, found.value.length - 1));
  if (active.value >= limit.value) {
    limit.value = active.value + pageSize;
  }
  await nextTick();
  grid.value?.querySelector<HTMLButtonElement>(`button[data-emoji-index="${active.value}"]`)?.focus();
}

function moveFocus(event: KeyboardEvent) {
  const target = event.target;
  if (!grid.value || !(target instanceof HTMLButtonElement) || target.dataset.emojiIndex === undefined) {
    return;
  }
  const columns = getComputedStyle(grid.value).gridTemplateColumns.split(' ').length;
  const index = Number(target.dataset.emojiIndex);
  const rowStart = index - index % columns;
  const destinations = new Map([
    ['ArrowLeft', index - 1],
    ['ArrowRight', index + 1],
    ['ArrowUp', index - columns],
    ['ArrowDown', index + columns],
    ['Home', event.ctrlKey ? 0 : rowStart],
    ['End', event.ctrlKey ? found.value.length - 1 : rowStart + columns - 1],
  ]);
  const next = destinations.get(event.key);
  if (next === undefined) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  void focusEntry(next);
}

function revealCategory() {
  const viewport = categoryScroll.value?.viewport;
  const activeCategory = viewport?.querySelector('input:checked')?.parentElement;
  if (!viewport || !activeCategory) {
    return;
  }
  const tab = activeCategory.getBoundingClientRect();
  const bounds = viewport.getBoundingClientRect();
  if (tab.left < bounds.left) {
    viewport.scrollLeft += tab.left - bounds.left;
  }
  if (tab.right > bounds.right) {
    viewport.scrollLeft += tab.right - bounds.right;
  }
}

watch(() => Boolean(query.value.trim()), (searching) => {
  if (searching) {
    previousCategory.value = category.value;
    category.value = 'all';
  }
  else {
    category.value = previousCategory.value;
  }
});
watch([category, query], () => {
  limit.value = pageSize;
  active.value = 0;
  if (results.value?.viewport) {
    results.value.viewport.scrollTop = 0;
  }
}, { flush: 'post' });
watch(category, revealCategory, { flush: 'post' });
onMounted(() => void load());
defineExpose({ focus: (options?: FocusOptions) => input.value?.focus(options) });
</script>

<template>
  <div aria-label="Выбор эмоджи" class="emoji-picker" role="group">
    <UiSearchField
      ref="input"
      v-model="query"
      label="Поиск эмоджи"
      :maxlength="80"
      @confirm="focusEntry(0)"
    />
    <UiScrollArea ref="categoryScroll" class="emoji-picker-categories">
      <UiSegmented
        v-model="category"
        label="Категории эмоджи"
        :options="categories"
        variant="tabs"
      />
    </UiScrollArea>
    <UiScrollArea ref="results" :aria-busy="!catalog && !failed" class="emoji-picker-results">
      <div v-if="failed" class="emoji-picker-state" role="status">
        <p>Не удалось загрузить эмоджи</p>
        <UiButton variant="ghost" @click="load">Повторить</UiButton>
      </div>
      <div v-else-if="!catalog" class="emoji-picker-grid" role="status">
        <span class="tk-sr-only">Загружаем эмоджи</span>
        <span v-for="cell in 24" :key="cell" class="emoji-picker-loading"><UiSkeleton /></span>
      </div>
      <p v-else-if="!visible.length" class="emoji-picker-state" role="status">{{ emptyMessage }}</p>
      <template v-else>
        <div
          ref="grid"
          aria-label="Эмоджи"
          class="emoji-picker-grid"
          role="group"
          @keydown="moveFocus"
        >
          <UiButton
            v-for="(entry, index) in visible"
            :key="entry.emoji"
            :aria-label="entry.name"
            class="emoji-picker-cell"
            :data-emoji-index="index"
            icon-only
            :tabindex="active === index ? 0 : -1"
            :title="entry.name"
            variant="ghost"
            @click="choose(entry.emoji)"
            @focus="active = index"
          ><span aria-hidden="true">{{ entry.emoji }}</span></UiButton>
        </div>
        <UiScrollPagination
          v-if="hasNextPage"
          :cursor="String(limit)"
          :loading="false"
          :root="results?.viewport"
          @more="more"
        />
      </template>
    </UiScrollArea>
  </div>
</template>

<style scoped>
.emoji-picker { display: grid; inline-size: min(22rem, 100%); min-inline-size: 0; gap: var(--tk-space-1); padding-block-start: var(--tk-space-2); }
.emoji-picker-categories { overflow-y: hidden; border-block-end: 1px solid var(--tk-line); }
.emoji-picker-results { block-size: min(14rem, 40dvh); overflow-x: hidden; }
.emoji-picker-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--tk-target), 1fr)); }
.emoji-picker-grid .emoji-picker-cell { font: 1.4rem/1 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji', sans-serif; }
.emoji-picker-cell:focus-visible { outline-offset: -3px; }
.emoji-picker-loading { display: grid; place-items: center; block-size: var(--tk-target); }
.emoji-picker-loading > span { inline-size: 1.25rem; block-size: 1.25rem; border-radius: 50%; }
.emoji-picker-state { display: grid; place-items: center; gap: var(--tk-space-1); margin: var(--tk-space-5) 0; text-align: center; color: var(--tk-muted); font-size: var(--tk-text-sm); }
.emoji-picker-state > p { margin: 0; }
.emoji-picker-state > button { inline-size: auto; }
</style>
