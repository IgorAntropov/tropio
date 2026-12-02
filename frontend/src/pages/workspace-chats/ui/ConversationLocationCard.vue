<script setup lang="ts">
import {
  computed,
  ref,
  watch,
} from 'vue';
import type { ConversationLocation } from '@fsd/shared/api';
import { RouteMap } from '@fsd/shared/map';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiDialog,
} from '@fsd/shared/ui/kit';

const props = defineProps<{ location: ConversationLocation; active: boolean }>();
const { t } = useI18n();
const { public: { routeMapStyle } } = useRuntimeConfig();
const opened = ref(false);
const position = computed(() => ({ lat: props.location.latitude, lon: props.location.longitude }));
const points = computed(() => [{ id: 'chat-location', position: position.value }]);
const coordinates = computed(() => position.value.lat.toFixed(6) + ', ' + position.value.lon.toFixed(6));
const externalMap = computed(() => {
  const { lat, lon } = position.value;
  return 'https://www.openstreetmap.org/?' + new URLSearchParams({ mlat: String(lat), mlon: String(lon) }) + '#map=16/' + lat + '/' + lon;
});

watch(() => props.active, (active) => {
  if (!active) {
    opened.value = false;
  }
});
</script>

<template>
  <div class="chat-location-card" data-chat-location>
    <span class="chat-attachment-symbol"><UiIcon name="mapPin" /></span>
    <div class="chat-attachment-label">
      <strong>{{ t('chats.locationLabel') }}</strong>
      <span>{{ coordinates }}</span>
    </div>
    <UiButton
      :disabled="!active"
      size="sm"
      variant="ghost"
      @click="opened = true"
    >{{ t('chats.openLocationMap') }}</UiButton>
    <UiDialog
      v-model="opened"
      size="large"
      :subtitle="coordinates"
      :title="t('chats.locationLabel')"
    >
      <div v-if="opened" class="chat-location-map">
        <RouteMap
          :center="position"
          kit-zoom
          local-basemap
          :points="points"
          :style-url="routeMapStyle || undefined"
          :unavailable-text="t('chats.locationMapUnavailable')"
        />
      </div>
      <a
        v-if="opened"
        class="tk-button"
        :href="externalMap"
        rel="noopener noreferrer"
        target="_blank"
      >
        {{ t('chats.openLocationExternalMap') }}
      </a>
    </UiDialog>
  </div>
</template>
