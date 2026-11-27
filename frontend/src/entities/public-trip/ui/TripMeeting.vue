<script setup lang="ts">
import {
  computed,
  onMounted,
  ref,
} from 'vue';
import { useI18n } from 'vue-i18n';
import { formatTripMeeting } from '../trip-meeting';

const props = defineProps<{ meeting: { at: string; timezone: string } }>();
const { t, locale } = useI18n({
  useScope: 'local',
  messages: {
    ru: {
      heading: 'Время сбора',
      place: 'В месте сбора',
      viewer: 'У тебя',
    },
  },
});
const viewerTimezone = ref<string>();
const rows = computed(() => formatTripMeeting(props.meeting, locale.value, viewerTimezone.value));

onMounted(() => {
  viewerTimezone.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
});
</script>

<template>
  <dl v-if="rows" :aria-label="t('heading')" class="trip-meeting">
    <div class="trip-meeting-row">
      <dt>{{ t('place') }}</dt>
      <dd><time :datetime="meeting.at">{{ rows.place.date }}, <span>{{ rows.place.time }} ({{ rows.place.offset }})</span></time></dd>
    </div>
    <div v-if="rows.viewer" class="trip-meeting-row">
      <dt>{{ t('viewer') }}</dt>
      <dd><time :datetime="meeting.at">{{ rows.viewer.date }}, <span>{{ rows.viewer.time }} ({{ rows.viewer.offset }})</span></time></dd>
    </div>
  </dl>
</template>

<style scoped>
.trip-meeting {
  display: grid;
  gap: var(--tk-space-1);
  margin: var(--tk-space-2) 0 0;
  font-size: var(--tk-text-sm);
}

.trip-meeting-row {
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--tk-space-2);
  min-inline-size: 0;
}

.trip-meeting dt { color: var(--tk-muted); }
.trip-meeting dd { margin: 0; font-weight: 600; }
.trip-meeting time span { white-space: nowrap; }
</style>
