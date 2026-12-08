<script setup lang="ts">
import {
  computed,
  ref,
  watch,
} from 'vue';
import type { VehicleFerrySchedule } from '@fsd/shared/api';
import { UiIcon } from '@fsd/shared/ui/icon';

const props = defineProps<{
  schedule: VehicleFerrySchedule;
  dayDate?: string | null;
}>();
const { t, locale } = useI18n({
  useScope: 'local',
  messages: {
    ru: {
      title: 'Автомобильный паром',
      journey: 'Отправление {departure} · прибытие {arrival}',
      boarding: 'К причалу до {time} по местному времени',
      checked: 'Проверено {date}',
      source: 'Источник сведений о рейсе',
      changedDate: 'Рейс рассчитан на другую дату. Проверь переправу заново.',
      expired: 'Срок проверки истёк. Уточни рейс и машино-место.',
    },
  },
});
const source = computed(() => {
  const { source_url: href } = props.schedule;
  if (!URL.canParse(href)) {
    return;
  }
  const url = new URL(href);
  return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
});
const changedDate = computed(() => props.dayDate !== undefined && props.dayDate !== props.schedule.service_date);
const checkedAt = ref(Date.now());
const deadline = computed(() => Date.parse(props.schedule.valid_until ?? ''));
const expired = computed(() => deadline.value <= checkedAt.value);
if (import.meta.client) {
  watch([deadline, checkedAt], ([expiresAt, observedAt], _previous, onCleanup) => {
    if (Number.isFinite(expiresAt) && expiresAt > observedAt) {
      const delay = Math.min(Math.max(expiresAt - Date.now(), 0), 2_147_483_647);
      const timer = setTimeout(() => {
        checkedAt.value = Date.now();
      }, delay);
      onCleanup(() => clearTimeout(timer));
    }
  }, { immediate: true });
}
const serviceDate = computed(() => format(props.schedule.service_date, { dateStyle: 'medium', timeZone: 'UTC' }));
const checkedDate = computed(() => format(props.schedule.checked_at, { dateStyle: 'medium', timeZone: props.schedule.timezone }));

function format(value: string, options: Intl.DateTimeFormatOptions) {
  const timestamp = Date.parse(value);
  if (Number.isFinite(timestamp)) {
    try {
      return new Intl.DateTimeFormat(locale.value, options).format(timestamp);
    }
    catch {
      return undefined;
    }
  }
}

function localTime(value: string) {
  return format(value, { hour: '2-digit', minute: '2-digit', timeZone: props.schedule.timezone });
}

const departure = computed(() => localTime(props.schedule.departure_at));
const arrival = computed(() => localTime(props.schedule.arrival_at));
const boarding = computed(() => localTime(props.schedule.boarding_cutoff_at));
</script>

<template>
  <section :aria-label="t('title')" class="ferry-schedule">
    <p class="ferry-schedule-title">
      <UiIcon name="boat" />
      <strong>{{ t('title') }}</strong>
      <time v-if="serviceDate" :datetime="schedule.service_date">{{ serviceDate }}</time>
    </p>
    <p v-if="departure && arrival">{{ t('journey', { departure, arrival }) }}</p>
    <p v-if="boarding" class="tk-muted">{{ t('boarding', { time: boarding }) }}</p>
    <p v-if="changedDate || expired" class="ferry-schedule-warning">{{ t(changedDate ? 'changedDate' : 'expired') }}</p>
    <div v-if="source || checkedDate" class="ferry-schedule-source">
      <a
        v-if="source"
        class="tk-text-link"
        :href="source"
        rel="noopener noreferrer"
        target="_blank"
      >
        {{ t('source') }}
      </a>
      <small v-if="checkedDate" class="tk-muted">{{ t('checked', { date: checkedDate }) }}</small>
    </div>
  </section>
</template>

<style scoped>
.ferry-schedule {
  display: grid;
  gap: var(--tk-space-1);
  padding: var(--tk-space-2);
  border: 1px solid var(--tk-line);
  border-radius: var(--tk-radius);
  background: var(--tk-raised);
  font-size: var(--tk-text-sm);
}
.ferry-schedule p {
  margin: 0;
}
.ferry-schedule-title,
.ferry-schedule-source {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  column-gap: var(--tk-space-2);
}
.ferry-schedule-title .tk-icon {
  align-self: center;
  color: var(--tk-accent);
}
.ferry-schedule-source a {
  color: var(--tk-accent);
  display: inline-flex;
  align-items: center;
  min-block-size: var(--tk-target);
}
.ferry-schedule-warning {
  color: var(--tk-warning);
}
</style>
