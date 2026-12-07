<script setup lang="ts">
import { PhClock } from '@phosphor-icons/vue';
import type { AiTripPlaceFacts } from '@fsd/shared/api';

const props = defineProps<{ facts?: AiTripPlaceFacts; compact?: boolean }>();
const { t } = useI18n({
  useScope: 'local',
  messages: {
    ru: {
      hours: 'Часы работы',
      allDay: 'Круглосуточно',
      weekdays: {
        Mo: 'Пн',
        Tu: 'Вт',
        We: 'Ср',
        Th: 'Чт',
        Fr: 'Пт',
        Sa: 'Сб',
        Su: 'Вс',
        PH: 'Праздники',
      },
    },
  },
});

const hours = computed(() => {
  const schedule = props.facts?.opening_hours;
  if (schedule === '24/7') {
    return t('allDay');
  }
  return schedule?.replace(/"[^"]*"|\b(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)\b/gu, value => value.startsWith('"') ? value : t('weekdays.' + value));
});
</script>

<template>
  <div
    v-if="hours"
    class="planner-place-hours"
    :data-compact="compact || undefined"
    :title="compact ? hours : undefined"
  >
    <PhClock aria-hidden="true" />
    <span :class="{ 'tk-sr-only': compact }">{{ t('hours') }}</span>
    <span class="planner-place-schedule">{{ hours }}</span>
  </div>
</template>

<style scoped>
.planner-place-hours {
  display: flex;
  align-items: start;
  gap: var(--tk-space-1);
  inline-size: 100%;
  min-inline-size: 0;
  font-size: var(--tk-text-sm);
  line-height: 1.4;
}

.planner-place-hours[data-compact] {
  color: var(--tk-muted);
  font-size: var(--tk-text-xs);
}

.planner-place-hours svg {
  flex: none;
}

.planner-place-hours > span:first-of-type {
  flex-shrink: 0;
}

.planner-place-schedule {
  overflow-wrap: anywhere;
  white-space: pre-line;
}

[data-compact] .planner-place-schedule {
  min-inline-size: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
