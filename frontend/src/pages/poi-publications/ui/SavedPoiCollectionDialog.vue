<script setup lang="ts">
import {
  computed,
  ref,
  watch,
} from 'vue';
import type { Poi } from '@fsd/shared/api';
import {
  UiButton,
  UiDialog,
  UiSelect,
  UiTextField,
} from '@fsd/shared/ui/kit';

const open = defineModel<boolean>({ required: true });
const props = defineProps<{
  action: 'create' | 'rename' | 'add' | 'delete';
  initialName: string;
  places: Poi[];
  placesLoading: boolean;
  placesIssue: boolean;
  hasMore: boolean;
  pending: boolean;
  issue?: string;
}>();
const emit = defineEmits<{
  closed: [];
  more: [];
  saveName: [name: string, key: string];
  addPlaces: [ids: readonly string[]];
  removeCollection: [];
}>();
const name = ref(props.initialName);
const nameTouched = ref(false);
const selected = ref<readonly string[]>([]);
const initialKey = ref<{ name: string; key: string }>();

watch(open, (active) => {
  if (!active) {
    name.value = '';
    nameTouched.value = false;
    selected.value = [];
    initialKey.value = undefined;
  }
});

const normalizedName = computed(() => name.value.trim());
const nameIssue = computed(() => {
  if (!normalizedName.value) {
    return 'Введи название коллекции.';
  }
  if (Array.from(normalizedName.value).length > 80) {
    return 'Название должно содержать до 80 символов.';
  }
  if (/[\0\uD800-\uDFFF]/u.test(normalizedName.value)) {
    return 'Введи название обычным текстом.';
  }
  return undefined;
});
const options = computed(() => props.places.map(place => ({ value: place.poi_id, label: place.name })));
const titles = {
  create: 'Создать коллекцию',
  rename: 'Переименовать коллекцию',
  add: 'Добавить места',
  delete: 'Удалить коллекцию',
};
const labels = {
  create: 'Создать',
  rename: 'Сохранить',
  add: 'Добавить',
  delete: 'Удалить коллекцию',
};
const canSubmit = computed(() => {
  if (props.action === 'add') {
    return selected.value.length > 0;
  }
  return props.action === 'delete' || !nameIssue.value;
});

function submit() {
  if (!canSubmit.value || props.pending) {
    return;
  }
  if (props.action === 'delete') {
    emit('removeCollection');
  }
  else if (props.action === 'add') {
    emit('addPlaces', selected.value);
  }
  else {
    const name = normalizedName.value;
    if (initialKey.value?.name !== name) {
      initialKey.value = { name, key: crypto.randomUUID() };
    }
    emit('saveName', name, initialKey.value.key);
  }
}
</script>

<template>
  <UiDialog
    v-model="open"
    :layout="action === 'delete' ? 'confirmation' : 'compact'"
    :persistent="pending"
    :title="titles[action]"
    @closed="emit('closed')"
  >
    <form class="saved-collection-form" @submit.prevent="submit">
      <UiTextField
        v-if="action === 'create' || action === 'rename'"
        v-model="name"
        :disabled="pending"
        :error="nameTouched ? nameIssue : undefined"
        label="Название коллекции"
        required
        @blur="nameTouched = true"
      />
      <template v-else-if="action === 'add'">
        <UiSelect
          v-model="selected"
          :disabled="pending || (!placesLoading && !places.length)"
          label="Сохранённые места"
          multiple
          :options="options"
          :pending="placesLoading && !places.length"
          placeholder="Выбрать места"
          searchable
        />
        <p v-if="placesIssue" class="tk-field-error" role="alert">Не удалось загрузить сохранённые места.</p>
        <p v-else-if="!placesLoading && !places.length">Пока нет сохранённых мест.</p>
        <UiButton
          v-if="placesIssue || hasMore"
          :disabled="pending"
          :loading="placesLoading"
          @click="emit('more')"
        >{{ placesIssue ? 'Повторить' : 'Загрузить ещё места' }}</UiButton>
      </template>
      <p v-else>Коллекция исчезнет. Все места останутся в сохранённых.</p>
      <p v-if="issue" class="tk-field-error" role="alert">{{ issue }}</p>
      <div class="saved-collection-form__actions">
        <UiButton :disabled="pending" @click="open = false">Отмена</UiButton>
        <UiButton
          :disabled="!canSubmit"
          :loading="pending"
          type="submit"
          :variant="action === 'delete' ? 'danger' : 'primary'"
        >
          {{ labels[action] }}
        </UiButton>
      </div>
    </form>
  </UiDialog>
</template>

<style scoped>
.saved-collection-form { display: grid; gap: var(--tk-space-4); }
.saved-collection-form > p { margin: 0; }
.saved-collection-form__actions { display: flex; justify-content: end; gap: var(--tk-space-3); }
.saved-collection-form__actions > .tk-ui-button { inline-size: auto; }
@media (max-width: 480px) {
  .saved-collection-form__actions > .tk-ui-button { flex: 1 1 auto; }
}
</style>
