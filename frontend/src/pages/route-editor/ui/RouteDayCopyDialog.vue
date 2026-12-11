<script setup lang="ts">
import {
  UiButton,
  UiDialog,
} from '@fsd/shared/ui/kit';
import type { RouteDayCopyState } from '../model/use-route-day-copy';

defineProps<{ state: RouteDayCopyState }>();
const emit = defineEmits<{
  close: [];
  confirm: [];
  photos: [includePhotos: boolean];
  refresh: [];
  open: [];
}>();
</script>

<template>
  <UiDialog
    layout="confirmation"
    :model-value="true"
    :persistent="state.status === 'saving'"
    title="Дублировать маршрут"
    @update:model-value="!$event && emit('close')"
  >
    <div class="route-copy-details">
      <p>Маршрут и программа этого дня попадут в новый приватный черновик. Местное время встреч сохранится. Даты нужно будет указать заново.</p>
      <label class="route-copy-photos">
        <input
          :checked="state.includePhotos"
          :disabled="state.status !== 'ready'"
          type="checkbox"
          @change="emit('photos', ($event.target as HTMLInputElement).checked)"
        >
        Перенести мои фото
      </label>
      <p v-if="state.issue" class="route-copy-issue" role="alert">{{ state.issue }}</p>
      <p v-else-if="state.status === 'done'" role="status">Копия создана.</p>
      <span v-else-if="state.status === 'saving'" class="tk-sr-only" role="status">Копируем маршрут…</span>
    </div>
    <div class="route-copy-actions">
      <UiButton autofocus :disabled="state.status === 'saving'" @click="emit('close')">
        {{ state.status === 'ready' || state.status === 'saving' ? 'Отмена' : 'Закрыть' }}
      </UiButton>
      <UiButton v-if="state.status === 'conflict'" variant="primary" @click="emit('refresh')">Обновить маршрут</UiButton>
      <UiButton v-else-if="state.status === 'done'" variant="primary" @click="emit('open')">Открыть новый черновик</UiButton>
      <UiButton
        v-else-if="state.status !== 'blocked'"
        :loading="state.status === 'saving'"
        variant="primary"
        @click="emit('confirm')"
      >{{ state.status === 'retry' ? 'Повторить' : 'Создать копию' }}</UiButton>
    </div>
  </UiDialog>
</template>

<style scoped>
.route-copy-details, .route-copy-actions {
  gap: var(--tk-space-2);
}

.route-copy-details {
  display: grid;
}

.route-copy-details > p {
  margin: 0;
  line-height: 1.55;
}

.route-copy-photos {
  display: flex;
  align-items: center;
  gap: var(--tk-space-2);
  min-block-size: var(--tk-target);
  justify-self: start;
}

.route-copy-photos input {
  accent-color: var(--tk-accent);
}

.route-copy-issue {
  color: var(--tk-warning);
  overflow-wrap: anywhere;
}

.route-copy-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
}
</style>
