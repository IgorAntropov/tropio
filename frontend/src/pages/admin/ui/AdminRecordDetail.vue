<script setup lang="ts">
import { UiTextField } from '@fsd/shared/ui/kit';
import {
  computed,
  nextTick,
  ref,
  watch,
} from 'vue';
import mapUrl from '../assets/tomsk.svg?url';
import { adminImage } from '../model/assets';
import type { AdminRecord } from '../model/demo';
import {
  dictionaries,
  statusText,
} from '../model/demo';
import AdminIcon from './AdminIcon.vue';
import AdminPhoto from './AdminPhoto.vue';

const props = defineProps<{ record: AdminRecord | null; base: string }>();
const emit = defineEmits<{ closed: []; change: [entry: Omit<AdminRecord, 'id' | 'actor' | 'date'>] }>();
const dialog = ref<HTMLDialogElement>();
const reasonMode = ref<'reject' | 'block'>();
const editValue = ref('');
const touched = ref(false);
const monitor = ref(true);

const row = computed(() => props.record);
const group = computed(() => row.value?.id[0] ?? '');
const review = computed(() => ['m', 't', 'i', 'r', 'c'].includes(group.value));
const person = computed(() => group.value === 'u' || group.value === 'o');
const title = computed(() => {
  if (reasonMode.value === 'block') {
    return 'Блокировка';
  }
  return reasonMode.value === 'reject' ? 'Отклонение' : row.value?.name;
});

const coordinates = computed(() => {
  if (!row.value?.coords) {
    return;
  }
  const [latitude = 0, longitude = 0] = row.value.coords.split(',').map(Number);
  const x = (longitude - 84.95) * 111320 * Math.cos(56.48 * Math.PI / 180);
  const y = (56.48 - latitude) * 111320;
  const district = row.value.id === 'm1' ? 'university' : row.value.id === 'm2' ? 'embankment' : 'lake-walk';
  return {
    viewBox: `${Math.round(x - 320)} ${Math.round(y - 130)} 640 260`,
    district,
  };
});

const details = computed(() => {
  const item = row.value;
  if (!item) {
    return [];
  }
  const status = item.status ? statusText[item.status][0] : '';
  let facts: [string, string | number | undefined][];
  if (review.value) {
    facts = [
      ['Тип', item.subject], ['Автор', item.author], ['Поступило', item.date], ['Статус', status],
      ['Координаты', item.coords], ['Причина', item.reason],
    ];
  }
  else if (person.value) {
    facts = [
      ['Почта', item.email], ['Регистрация', item.date], ['Статус', status], ['Сведения', item.detail], ['Причина блокировки', item.reason],
    ];
  }
  else {
    switch (group.value) {
      case 'a': facts = [['Материал', item.kind], ['Статус', status]];
        break;
      case 'd': facts = [['Справочник', dictionaries[Number(item.kind)]], ['Код', item.code], ['Статус', status]];
        break;
      case 'l': facts = [['Объект', item.object], ['Исполнитель', item.actor], ['Время', item.date], ['Подробности', item.note]];
        break;
      default: facts = [['Назначение', item.kind], ['Последняя проверка', item.date], ['Статус', status]];
    }
  }
  return facts.filter(([, value]) => Boolean(value));
});

type ChangeAction = 'approve' | 'confirm-reject' | 'confirm-block' | 'unblock' | 'verify' | 'hide-content' | 'publish-content' | 'save-dictionary' | 'retry-task' | 'save-integration';

type DialogAction = { key: ChangeAction | 'reject' | 'block'; label: string; tone?: 'primary' | 'danger' };

const actionButtons = computed<DialogAction[]>(() => {
  const item = row.value;
  if (!item) {
    return [];
  }
  if (reasonMode.value === 'reject') {
    return [{ key: 'confirm-reject', label: 'Подтвердить отклонение', tone: 'danger' }];
  }
  if (reasonMode.value === 'block') {
    return [{ key: 'confirm-block', label: 'Подтвердить блокировку', tone: 'danger' }];
  }
  if (review.value && item.status === 'pending') {
    return [
      { key: 'reject', label: item.kind === 4 ? 'Отклонить жалобу' : 'Отклонить' },
      { key: 'approve', label: item.kind === 4 ? 'Подтвердить жалобу' : 'Одобрить', tone: 'primary' },
    ];
  }
  if (person.value && item.status === 'blocked') {
    return [{ key: 'unblock', label: 'Снять блокировку', tone: 'primary' }];
  }
  if (person.value && item.status === 'active') {
    return [{ key: 'block', label: 'Заблокировать' }];
  }
  if (group.value === 'o' && item.status === 'unverified') {
    return [{ key: 'verify', label: 'Подтвердить организацию', tone: 'primary' }];
  }
  if (group.value === 'a' && item.id !== 'a2') {
    return item.status === 'published'
      ? [{ key: 'hide-content', label: 'Скрыть баннер' }]
      : [{ key: 'publish-content', label: 'Опубликовать', tone: 'primary' }];
  }
  if (group.value === 'd') {
    return [{ key: 'save-dictionary', label: 'Сохранить', tone: 'primary' }];
  }
  if (group.value === 's') {
    return [{ key: 'save-integration', label: 'Сохранить', tone: 'primary' }];
  }
  if (group.value === 'j' && item.status === 'failed') {
    return [{ key: 'retry-task', label: 'Повторить запуск', tone: 'primary' }];
  }
  return [];
});

const invalid = computed(() => (reasonMode.value === 'block' || group.value === 'd') && !editValue.value.trim());

watch(() => props.record, (item) => {
  if (!item) {
    dialog.value?.close();
    return;
  }
  reasonMode.value = undefined;
  editValue.value = group.value === 'd' ? item.name : '';
  touched.value = false;
  monitor.value = item.monitor !== false;
  if (!dialog.value?.open) {
    dialog.value?.showModal();
  }
}, { flush: 'post' });

function action(key: DialogAction['key']) {
  if (key === 'reject' || key === 'block') {
    editValue.value = '';
    touched.value = false;
    reasonMode.value = key;
    void nextTick(() => dialog.value?.querySelector<HTMLElement>('[name=admin-edit]')?.focus());
  }
  else {
    change(key);
  }
}

function change(key: ChangeAction) {
  const item = row.value;
  if (!item || invalid.value) {
    return;
  }
  const reason = editValue.value.trim();
  const entry = {
    name: '',
    object: item.name,
    type: '',
    note: '',
  };
  switch (key) {
    case 'approve':
    case 'confirm-reject':
      item.status = key === 'approve' ? 'approved' : 'rejected';
      item.reason = reason;
      entry.name = key === 'approve' ? 'Решение одобрено' : 'Решение отклонено';
      entry.type = 'shield';
      entry.note = reason || item.subject || '';
      break;
    case 'confirm-block':
    case 'unblock':
    case 'verify':
      item.status = key === 'confirm-block' ? 'blocked' : 'active';
      item.reason = reason;
      entry.name = key === 'confirm-block' ? 'Применена блокировка' : key === 'unblock' ? 'Снята блокировка' : 'Подтверждена организация';
      entry.type = 'people';
      entry.note = reason || 'Обновлён статус.';
      break;
    case 'hide-content':
    case 'publish-content':
      item.status = key === 'publish-content' ? 'published' : 'hidden';
      entry.name = key === 'publish-content' ? 'Опубликован баннер' : 'Скрыт баннер';
      entry.type = 'content';
      entry.note = String(item.kind);
      break;
    case 'save-dictionary':
      item.name = reason;
      entry.name = 'Изменён справочник';
      entry.type = 'content';
      entry.note = `${entry.object} → ${reason}`;
      entry.object = dictionaries[Number(item.kind)] ?? entry.object;
      break;
    case 'retry-task':
    case 'save-integration':
      if (key === 'retry-task') {
        item.status = 'running';
      }
      else {
        item.monitor = monitor.value;
      }
      entry.name = key === 'retry-task' ? 'Задача запущена повторно' : 'Обновлены уведомления';
      entry.type = 'system';
      entry.note = String(item.kind);
      break;
  }
  emit('change', entry);
  dialog.value?.close();
}
</script>

<template>
  <dialog
    id="detail"
    ref="dialog"
    aria-labelledby="dialog-title"
    @close="emit('closed')"
  >
    <template v-if="row">
      <header class="dialog-head">
        <h2 id="dialog-title">{{ title }}</h2>
        <button
          aria-label="Закрыть"
          autofocus
          class="icon-button"
          data-action="close"
          type="button"
          @click="dialog?.close()"
        ><AdminIcon name="close" /></button>
      </header>
      <div class="dialog-body">
        <template v-if="reasonMode">
          <p><strong>{{ row.name }}</strong></p>
          <UiTextField
            v-model="editValue"
            class="admin-dialog-field"
            :error="touched && invalid ? 'Укажи причину блокировки.' : undefined"
            :label="reasonMode === 'block' ? 'Причина блокировки' : 'Причина отклонения'"
            :maxlength="500"
            name="admin-edit"
            :required="reasonMode === 'block'"
            :rows="3"
            @blur="touched = true"
          />
        </template>
        <template v-else>
          <div
            v-if="coordinates"
            aria-label="Точка на карте Томска"
            class="preview-map"
            role="img"
          >
            <svg
              aria-hidden="true"
              class="map-art"
              preserveAspectRatio="xMidYMid slice"
              :viewBox="coordinates.viewBox"
            >
              <use :href="`${mapUrl}#tomsk`" /><use :href="`${mapUrl}#${coordinates.district}`" />
            </svg>
            <span class="map-pin"><AdminIcon name="pin" /></span>
            <a
              class="map-attribution"
              href="https://www.openstreetmap.org/copyright"
              rel="noopener"
              target="_blank"
            >© OpenStreetMap</a>
          </div>
          <AdminPhoto v-else-if="row.image && (review || group === 'a')" :base="base" :image="row.image" />
          <div v-else-if="person && row.image" class="person">
            <img alt="" :src="adminImage(base, row.image)"><span>{{ row.note }}</span>
          </div>
          <p v-if="row.description" :class="{ 'detail-copy': review }">{{ row.description }}</p>
          <dl class="definition">
            <template v-for="[label, value] in details" :key="label">
              <dt>{{ label }}</dt><dd>{{ value }}</dd>
            </template>
          </dl>
          <UiTextField
            v-if="group === 'd'"
            v-model="editValue"
            class="admin-dialog-field"
            :error="touched && invalid ? 'Введи название.' : undefined"
            label="Название"
            :maxlength="80"
            name="admin-edit"
            required
            @blur="touched = true"
          />
          <label v-if="group === 's'" class="field">
            <span>Уведомления о сбоях</span>
            <span class="integration-switch">
              <span>Отображать сбои в списке контроля</span>
              <input id="integration-switch" v-model="monitor" type="checkbox">
            </span>
          </label>
        </template>
      </div>
      <footer class="dialog-footer">
        <button
          v-if="!review || row.status !== 'pending' || reasonMode"
          class="button"
          data-action="close"
          type="button"
          @click="dialog?.close()"
        >{{ actionButtons.length ? 'Отмена' : 'Закрыть' }}</button>
        <button
          v-for="item in actionButtons"
          :key="item.key"
          class="button"
          :class="item.tone"
          :data-action="item.key"
          :disabled="invalid"
          type="button"
          @click="action(item.key)"
        >{{ item.label }}</button>
      </footer>
    </template>
  </dialog>
</template>
