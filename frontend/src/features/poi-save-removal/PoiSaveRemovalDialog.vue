<script setup lang="ts">
import {
  UiButton,
  UiDialog,
} from '@fsd/shared/ui/kit';
import type { PoiSaveRemovalWarning } from './use-poi-save-removal';

const props = defineProps<{ warning?: PoiSaveRemovalWarning }>();
const emit = defineEmits<{ confirm: []; cancel: []; closed: [] }>();
const descriptionId = useId();
const pluralRules = new Intl.PluralRules('ru');
const open = computed({
  get: () => props.warning !== undefined,
  set: (value) => {
    if (!value) {
      emit('cancel');
    }
  },
});
const description = computed(() => {
  if (!props.warning) {
    return '';
  }
  const { count, placeName } = props.warning;
  if (count === 0) {
    return `Место «${placeName}» исчезнет из сохранённых. Сейчас оно не входит ни в одну коллекцию.`;
  }
  const ending = pluralRules.select(count) === 'one' ? 'коллекции' : 'коллекций';
  return `Место «${placeName}» исчезнет из сохранённых и из ${count} ${ending}.`;
});
</script>

<template>
  <UiDialog
    v-model="open"
    :aria-describedby="descriptionId"
    layout="confirmation"
    :persistent="warning?.pending"
    title="Убрать из сохранённых"
    @closed="emit('closed')"
  >
    <div :id="descriptionId" aria-live="polite" class="poi-save-removal-copy">
      <p v-if="warning?.changed" class="poi-save-removal-note">Состав коллекций изменился. Подтверди снятие ещё раз.</p>
      <p class="poi-save-removal-note">{{ description }}</p>
    </div>
    <p v-if="warning?.issue" class="tk-field-error poi-save-removal-note" role="alert">
      Не удалось снять закладку. Повтори попытку.
    </p>
    <div class="poi-save-removal-actions">
      <UiButton autofocus :disabled="warning?.pending" @click="emit('cancel')">Отмена</UiButton>
      <UiButton :loading="warning?.pending" variant="danger" @click="emit('confirm')">Убрать из сохранённых</UiButton>
    </div>
  </UiDialog>
</template>

<style scoped>
.poi-save-removal-copy { display: grid; gap: var(--tk-space-2); }
.poi-save-removal-note { margin: 0; overflow-wrap: anywhere; }
.poi-save-removal-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: var(--tk-space-2); }
.poi-save-removal-actions > :deep(.tk-ui-button) { flex: 0 1 max-content; }
</style>
