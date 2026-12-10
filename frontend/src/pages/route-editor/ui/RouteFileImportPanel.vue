<script setup lang="ts">
import {
  onMounted,
  useTemplateRef,
} from 'vue';
import {
  UiButton,
  UiSelect,
  UiStatus,
} from '@fsd/shared/ui/kit';
import type {
  GeoTransportMode,
  RouteFilePreview,
} from '@fsd/shared/api';

withDefaults(defineProps<{
  fileName: string;
  transport: GeoTransportMode;
  segments?: number;
  gaps: number;
  ignored?: RouteFilePreview['ignored'];
  loading: boolean;
  saving: boolean;
  issue?: string;
  locked?: boolean;
  conflict?: boolean;
}>(), { segments: undefined, ignored: undefined, issue: undefined });
const emit = defineEmits<{
  choose: [];
  close: [];
  confirm: [];
  transport: [value: GeoTransportMode];
}>();
const options = [
  { value: 'foot', label: 'Пешком', icon: 'walk' },
  { value: 'bicycle', label: 'Велосипед', icon: 'bicycle' },
  { value: 'car', label: 'Автомобиль', icon: 'car' },
] as const;
const ignoredLabels = {
  elevation: 'высоты',
  time: 'время',
  other_features: 'отдельные точки и другие объекты',
};
const heading = useTemplateRef<HTMLHeadingElement>('heading');
onMounted(() => heading.value?.focus({ preventScroll: true }));

function chooseTransport(values: readonly string[]) {
  const option = options.find(item => item.value === values[0]);
  if (option) {
    emit('transport', option.value);
  }
}
</script>

<template>
  <section aria-label="Импорт маршрута" class="route-file-import">
    <header class="route-file-import-heading">
      <h2 ref="heading" class="tk-section-title" tabindex="-1">Импорт маршрута</h2>
      <p class="route-file-name" :title="fileName">{{ fileName }}</p>
    </header>
    <div v-if="loading" class="route-file-import-status">
      <UiStatus tone="pending">Проверяем файл…</UiStatus>
    </div>
    <div v-else-if="segments" class="route-file-import-summary">
      <p>Сегментов — {{ segments }} · Разрывов — {{ gaps }}</p>
      <p v-if="gaps">Чтобы опубликовать маршрут, соедини разрывы.</p>
      <p v-if="ignored?.length">Пропускаем {{ ignored.map(item => ignoredLabels[item]).join(', ') }}.</p>
    </div>
    <p v-if="issue" class="route-file-import-issue" role="alert">{{ issue }}</p>
    <form class="route-file-import-actions" @submit.prevent="emit('confirm')">
      <UiSelect
        v-if="segments"
        :disabled="saving || locked"
        label="Транспорт"
        :model-value="[transport]"
        :options="options"
        @update:model-value="chooseTransport"
      />
      <div class="route-file-import-buttons">
        <UiButton
          v-if="segments && !conflict"
          :loading="saving"
          type="submit"
          variant="primary"
        >{{ locked ? 'Повторить импорт' : 'Импортировать' }}</UiButton>
        <UiButton v-else-if="!loading && !conflict" variant="primary" @click="emit('choose')">Выбрать другой файл</UiButton>
        <UiButton :disabled="saving" variant="ghost" @click="emit('close')">
          {{ conflict ? 'Открыть актуальный маршрут' : 'Отмена' }}
        </UiButton>
      </div>
    </form>
  </section>
</template>

<style scoped>
.route-file-import {
  display: grid;
  flex: none;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: var(--tk-space-2) var(--tk-space-4);
  min-block-size: 8.5rem;
  margin-block-end: var(--tk-space-3);
  padding: var(--tk-space-3) var(--tk-space-4);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-surface);
}

.route-file-import-heading, .route-file-import-summary {
  display: grid;
  min-inline-size: 0;
  gap: var(--tk-space-1);
}

.route-file-import p {
  margin: 0;
}

.route-file-name {
  overflow: hidden;
  color: var(--tk-muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.route-file-import-summary, .route-file-import-issue, .route-file-import-status {
  grid-column: 1;
}

.route-file-import-summary {
  color: var(--tk-muted);
}

.route-file-import-issue {
  color: var(--tk-warning);
  overflow-wrap: anywhere;
}

.route-file-import-actions {
  display: flex;
  grid-area: 1 / 2 / span 3;
  align-items: end;
  gap: var(--tk-space-3);
}

.route-file-import-buttons {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--tk-space-1);
}

.route-file-import-buttons > .tk-ui-button {
  inline-size: auto;
}

@media (max-width: 720px) {
  .route-file-import {
    grid-template-columns: minmax(0, 1fr);
    min-block-size: 13rem;
    margin-inline: var(--tk-space-3);
  }

  .route-file-import-actions {
    grid-area: auto;
    flex-wrap: wrap;
    gap: var(--tk-space-2);
  }
}
</style>
