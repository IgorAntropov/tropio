<script setup lang="ts">
import {
  computed,
  ref,
} from 'vue';
import type { AiTripPreview } from '@fsd/shared/api';
import { UiSelect } from '@fsd/shared/ui/kit';

const props = defineProps<{
  borders: NonNullable<AiTripPreview['borders']>;
  incomplete: boolean;
}>();
const citizenship = ref<readonly string[]>([]);
const countries = new Intl.DisplayNames('ru', { type: 'region' });
const eu = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE'.split(' '));
const options = [...eu].map(value => ({ value, label: countries.of(value) ?? value }))
  .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
const citizenshipOptions = [...options, { value: 'other', label: 'Другая страна' }];
const withinEu = computed(() => !props.incomplete && props.borders.every(({ from, to }) => eu.has(from) && eu.has(to)));
const visaFree = computed(() => withinEu.value && eu.has(citizenship.value[0] ?? ''));
</script>

<template>
  <section aria-label="Границы и документы" class="planner-border-notice">
    <h4>Границы и документы</h4>
    <p v-if="incomplete" class="tk-muted">Для части дороги Valhalla не передала данные о границах.</p>
    <ul v-if="borders.length" class="planner-border-crossings">
      <li v-for="({ from, to }, index) in borders" :key="index">{{ countries.of(from) }} → {{ countries.of(to) }}</li>
    </ul>
    <template v-if="borders.length">
      <UiSelect
        v-if="withinEu"
        v-model="citizenship"
        label="Гражданство"
        :options="citizenshipOptions"
        placeholder="Выбери страну"
        searchable
      />
      <div aria-live="polite">
        <p v-if="visaFree">Для этой поездки по ЕС гражданину ЕС виза не нужна. Возьми действующий паспорт или национальное удостоверение личности.</p>
        <p v-else-if="!withinEu || citizenship.length">Визовые требования для этого маршрута нужно подтвердить по гражданству, типу паспорта и датам поездки в каждой стране въезда и транзита.</p>
      </div>
      <p>Перед поездкой проверь водительское удостоверение, документы на автомобиль и страховку для всех стран маршрута.</p>
      <ul class="planner-border-crossings">
        <template v-if="withinEu">
          <li v-if="visaFree || !citizenship.length"><a
            class="tk-text-link"
            href="https://europa.eu/youreurope/citizens/travel/entry-exit/eu-citizen/index_en.htm"
            rel="noopener noreferrer"
            target="_blank"
          >Правила въезда для граждан ЕС</a></li>
          <li v-else><a
            class="tk-text-link"
            href="https://europa.eu/youreurope/citizens/travel/entry-exit/non-eu-nationals/index_en.htm"
            rel="noopener noreferrer"
            target="_blank"
          >Правила въезда в ЕС для других гражданств</a></li>
          <li><a
            class="tk-text-link"
            href="https://europa.eu/youreurope/citizens/travel/driving-abroad/driving-licence-and-insurance/index_en.htm"
            rel="noopener noreferrer"
            target="_blank"
          >Правила ЕС для водителей</a></li>
        </template>
        <li v-else>Проверь требования на сайте консульства или пограничной службы каждой страны маршрута.</li>
      </ul>
    </template>
  </section>
</template>

<style scoped>
.planner-border-notice {
  display: grid;
  gap: var(--tk-space-2);
  padding: var(--tk-space-3);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-raised);
}

.planner-border-notice h4,
.planner-border-notice p {
  margin: 0;
}

.planner-border-notice a {
  color: var(--tk-accent);
}

.planner-border-crossings {
  display: grid;
  gap: var(--tk-space-1);
  margin: 0;
  padding-inline-start: 1.25rem;
  font-size: var(--tk-text-sm);
}
</style>
