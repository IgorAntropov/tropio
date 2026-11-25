<script setup lang="ts">
import { UiEmptyState } from '@fsd/shared/ui/empty-state';
import {
  UiSearchField,
  UiSegmented,
} from '@fsd/shared/ui/kit';
import { computed } from 'vue';
import { adminImage } from '../model/assets';
import type {
  AdminData,
  AdminRecord,
  AdminSection,
} from '../model/demo';
import {
  dictionaries,
  reviewIcons,
  statusText,
} from '../model/demo';
import AdminIcon from './AdminIcon.vue';

const props = defineProps<{ base: string; section: AdminSection; tab: number; data: AdminData }>();
const query = defineModel<string>('query', { required: true });
const filter = defineModel<string>('filter', { required: true });
const dictionary = defineModel<string>('dictionary', { required: true });
const emit = defineEmits<{ inspect: [row: AdminRecord, button: HTMLElement] }>();
const { t } = useI18n();

type ListView = {
  rows: AdminRecord[];
  search: string;
  filters: [string, string][];
  columns?: [string, string, string];
  widths?: [number, number, number, number];
  button: string;
};

const bannerCards = computed(() => props.section === 'content' && props.tab === 0);
const dictionaryTable = computed(() => props.section === 'content' && props.tab === 1);

const views = computed<Partial<Record<AdminSection, ListView>>>(() => ({
  moderation: {
    rows: props.data.reviews.filter(row => row.kind === props.tab),
    search: 'Поиск по названию или автору',
    filters: [['pending', 'На проверке'], ['approved', 'Одобрено'], ['rejected', 'Отклонено']],
    columns: ['Объект', 'Автор и дата', 'Статус'],
    widths: [45, 25, 15, 15],
    button: 'Открыть',
  },
  people: {
    rows: props.tab ? props.data.organizations : props.data.people,
    search: props.tab ? 'Название или почта' : 'Имя или почта',
    filters: [['active', 'Активные'], ['blocked', 'Заблокированные'], ['unverified', 'Ждут проверки']],
    columns: [props.tab ? 'Организация' : 'Пользователь', 'Дата регистрации', 'Статус'],
    widths: [43, 23, 19, 15],
    button: 'Карточка',
  },
  content: props.tab
    ? {
        rows: props.data.dictionaries.filter(row => String(row.kind) === dictionary.value),
        search: 'Поиск по названию или коду',
        filters: [],
        columns: ['Название', 'Код', 'Статус'],
        widths: [39, 25, 18, 18],
        button: 'Изменить',
      }
    : {
        rows: props.data.assets,
        search: 'Название материала',
        filters: [['published', 'Опубликовано'], ['draft', 'Черновик'], ['hidden', 'Скрыто']],
        button: 'Открыть',
      },
  system: {
    rows: props.tab ? props.data.integrations : props.data.tasks,
    search: props.tab ? 'Название интеграции' : 'Название задачи',
    filters: props.tab
      ? [['connected', 'Доступно'], ['degraded', 'Требует внимания'], ['unverified', 'Ждёт проверки']]
      : [['complete', 'Завершено'], ['running', 'В процессе'], ['failed', 'Ошибка']],
    columns: [props.tab ? 'Интеграция' : 'Задача', 'Последний запуск', 'Статус'],
    widths: [40, 23, 21, 16],
    button: 'Подробнее',
  },
  audit: {
    rows: props.data.audit,
    search: 'Действие, объект или исполнитель',
    filters: [['shield', 'Модерация'], ['people', 'Пользователи'], ['content', 'Контент'], ['system', 'Система']],
    columns: ['Действие', 'Кто выполнил', 'Когда'],
    widths: [40, 23, 20, 17],
    button: 'Подробнее',
  },
}));
const current = computed(() => views.value[props.section]);
const filtered = computed(() => Boolean(query.value.trim() || filter.value));
const emptyTitle = computed(() => {
  if (filtered.value) {
    return t(bannerCards.value ? 'admin.empty.materials' : 'admin.empty.records');
  }
  return t(bannerCards.value ? 'admin.empty.noMaterials' : 'admin.empty.noRecords');
});
const matching = computed(() => {
  const text = query.value.trim().toLocaleLowerCase('ru');
  return current.value?.rows.filter((row) => {
    if (filter.value && (props.section === 'audit' ? row.type : row.status) !== filter.value) {
      return false;
    }
    return !text || [row.name, row.author, row.email, row.code, row.actor, row.object].some(value =>
      value?.toLocaleLowerCase('ru').includes(text));
  }) ?? [];
});

function description(row: AdminRecord) {
  switch (props.section) {
    case 'moderation': return [row.subject, row.region].filter(Boolean).join(' · ');
    case 'people': return row.email;
    case 'system': return row.kind;
    case 'audit': return row.object;
  }
}

function symbol(row: AdminRecord) {
  switch (props.section) {
    case 'moderation': return reviewIcons[Number(row.kind)];
    case 'people': return 'people';
    case 'system': return props.tab ? 'settings' : 'system';
    case 'audit': return row.type;
  }
}

function changeDictionary(value: string) {
  dictionary.value = value;
  query.value = '';
  filter.value = '';
}
</script>

<template>
  <template v-if="current">
    <UiSegmented
      v-if="dictionaryTable"
      class="admin-segments"
      label="Справочники"
      :model-value="dictionary"
      :options="dictionaries.map((label, index) => ({ label, value: String(index) }))"
      @update:model-value="changeDictionary"
    />
    <div class="controls">
      <UiSearchField
        v-model="query"
        class="admin-search"
        :label="current.search"
        name="admin-search"
      />
      <select
        v-if="current.filters.length"
        id="record-filter"
        v-model="filter"
        aria-label="Фильтр"
        class="select"
      >
        <option value="">{{ section === 'audit' ? 'Все действия' : 'Все статусы' }}</option>
        <option v-for="[key, label] in current.filters" :key="key" :value="key">{{ label }}</option>
      </select>
      <output id="match-count" aria-live="polite" class="match-count">Найдено {{ matching.length }}</output>
    </div>
    <div id="records">
      <UiEmptyState
        v-if="!matching.length"
        class="panel"
        :description="filtered ? t('admin.empty.refine') : undefined"
        heading="h3"
        :illustration="filtered ? 'search' : 'records'"
        size="compact"
        :title="emptyTitle"
      />
      <div v-else-if="bannerCards" class="content-grid">
        <article v-for="row in matching" :key="row.id" class="panel asset-card">
          <img v-if="row.image" alt="" :src="adminImage(base, row.image)">
          <div class="asset-body">
            <h3>{{ row.name }}</h3>
            <p class="meta">{{ row.kind }}</p>
            <span v-if="row.status" class="badge" :class="statusText[row.status][1]">{{ statusText[row.status][0] }}</span>
            <br>
            <button
              class="button"
              data-action="detail"
              :data-id="row.id"
              type="button"
              @click="emit('inspect', row, $event.currentTarget as HTMLElement)"
            >{{ current.button }}</button>
          </div>
        </article>
      </div>
      <div v-else class="panel">
        <table class="records">
          <colgroup><col v-for="(width, index) in current.widths" :key="index" :style="{ width: `${width}%` }"></colgroup>
          <thead><tr>
            <th v-for="label in current.columns" :key="label" scope="col">{{ label }}</th>
            <th scope="col"><span class="visually-hidden">Действие</span></th>
          </tr></thead>
          <tbody>
            <tr v-for="row in matching" :key="row.id">
              <td>
                <span :class="section === 'people' ? 'person' : !dictionaryTable && 'item-lead'">
                  <img v-if="row.image" alt="" :src="adminImage(base, row.image)">
                  <span v-else-if="symbol(row)" class="item-icon"><AdminIcon :name="symbol(row)!" :size="18" /></span>
                  <span><span class="record-main">{{ row.name }}</span><span v-if="description(row)" class="meta">{{ description(row) }}</span></span>
                </span>
              </td>
              <td data-compact>
                <template v-if="section === 'moderation'">
                  <span class="record-main">{{ row.author }}</span><span class="meta">{{ row.date }}</span>
                </template>
                <template v-else>{{ section === 'audit' ? row.actor : row.code ?? row.date }}</template>
              </td>
              <td>
                <span v-if="row.status" class="badge" :class="statusText[row.status][1]">{{ statusText[row.status][0] }}</span>
                <span v-else class="meta">{{ row.date }}</span>
              </td>
              <td>
                <button
                  class="button"
                  data-action="detail"
                  :data-id="row.id"
                  type="button"
                  @click="emit('inspect', row, $event.currentTarget as HTMLElement)"
                >{{ current.button }}</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </template>
</template>
