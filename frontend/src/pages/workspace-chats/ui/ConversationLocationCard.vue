<script setup lang="ts">
import {
  computed,
  ref,
  useId,
  watch,
} from 'vue';
import {
  PhArrowSquareOut,
  PhCaretDown,
  PhMapPinLine,
  PhMapTrifold,
  PhNavigationArrow,
} from '@phosphor-icons/vue';
import type { ConversationLocation } from '@fsd/shared/api';
import { RouteMap } from '@fsd/shared/map';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiButton,
  UiDialog,
} from '@fsd/shared/ui/kit';
import { useChatPopover } from '../model/use-chat-popover';

const props = defineProps<{ location: ConversationLocation; active: boolean }>();
const { t } = useI18n();
const { app: { baseURL }, public: { routeMapStyle } } = useRuntimeConfig();
const opened = ref(false);
const platform = ref<'android' | 'apple'>();
const menuId = useId();
const menuPanel = ref<HTMLElement>();
const menuButton = ref<InstanceType<typeof UiButton>>();
const menu = useChatPopover(menuPanel, computed(() => menuButton.value?.$el as HTMLElement | undefined), true);
const position = computed(() => ({ lat: props.location.latitude, lon: props.location.longitude }));
const points = computed(() => [{ id: 'chat-location', position: position.value }]);
const coordinates = computed(() => position.value.lat.toFixed(6) + ', ' + position.value.lon.toFixed(6));
const mapLinks = computed(() => {
  const { lat, lon } = position.value;
  const query = `${lat},${lon}`;
  return {
    device: `geo:0,0?q=${encodeURIComponent(query)}`,
    apple: 'https://maps.apple.com/place?' + new URLSearchParams({ coordinate: query }),
    google: 'https://www.google.com/maps/search/?' + new URLSearchParams({ api: '1', query }),
    yandex: 'https://yandex.ru/maps/?' + new URLSearchParams({ pt: `${lon},${lat}`, z: '16' }),
    openStreetMap: 'https://www.openstreetmap.org/?' + new URLSearchParams({ mlat: String(lat), mlon: String(lon) }) + '#map=16/' + lat + '/' + lon,
  };
});
const providers = computed(() => {
  const links = mapLinks.value;
  const entries = [];
  if (platform.value === 'apple') {
    entries.push({ name: t('chats.locationAppleMaps'), href: links.apple, icon: PhMapTrifold });
  }
  entries.push(
    { name: t('chats.locationGoogleMaps'), href: links.google, icon: PhNavigationArrow },
    { name: t('chats.locationYandexMaps'), href: links.yandex, icon: PhMapPinLine },
  );
  return entries;
});

function showMap() {
  const agent = navigator.userAgent;
  platform.value = /Android/iu.test(agent) ? 'android' : /iPad|iPhone|iPod|Macintosh/iu.test(agent) ? 'apple' : undefined;
  opened.value = true;
}

function toggleMenu() {
  if (menu.open.value) {
    menu.dismiss(true);
  }
  else {
    void menu.show();
  }
}

watch(opened, (visible) => {
  if (!visible) {
    menu.dismiss();
  }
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
      @click="showMap"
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
      <div v-if="opened" class="chat-location-launch">
        <a
          v-if="platform === 'android'"
          class="tk-button tk-ui-button"
          data-variant="primary"
          :href="mapLinks.device"
        >
          <span class="tk-ui-button-content"><PhArrowSquareOut aria-hidden="true" />{{ t('chats.openLocationApp') }}</span>
        </a>
        <UiButton
          ref="menuButton"
          :aria-controls="menuId"
          :aria-expanded="menu.open.value"
          :aria-label="t(platform === 'android' ? 'chats.otherLocationMaps' : 'chats.openLocationApp')"
          :icon-only="platform === 'android'"
          :title="platform === 'android' ? t('chats.otherLocationMaps') : undefined"
          :variant="platform === 'android' ? 'secondary' : 'primary'"
          @click="toggleMenu"
        >
          <template v-if="platform !== 'android'">
            <PhArrowSquareOut aria-hidden="true" />{{ t('chats.openLocationApp') }}
          </template>
          <PhCaretDown aria-hidden="true" />
        </UiButton>
        <div
          :id="menuId"
          ref="menuPanel"
          :aria-label="t('chats.otherLocationMaps')"
          class="chat-message-menu chat-location-menu"
          popover="auto"
          role="group"
          @keydown.esc="menu.onEscape"
          @toggle="menu.onToggle"
        >
          <a
            v-for="(provider, index) in providers"
            :key="provider.href"
            :autofocus="index === 0"
            :href="provider.href"
            rel="noopener noreferrer"
            target="_blank"
            @click="menu.dismiss(true)"
          >
            <span class="chat-location-app-icon"><component :is="provider.icon" aria-hidden="true" /></span>
            <span>{{ provider.name }}</span>
            <PhArrowSquareOut aria-hidden="true" class="chat-location-external-icon" />
          </a>
          <a
            :href="mapLinks.openStreetMap"
            rel="noopener noreferrer"
            target="_blank"
            @click="menu.dismiss(true)"
          >
            <span class="chat-location-app-icon"><img alt="" :src="baseURL + 'route-map/openstreetmap-logo.png'"></span>
            <span>OpenStreetMap</span>
            <PhArrowSquareOut aria-hidden="true" class="chat-location-external-icon" />
          </a>
        </div>
      </div>
    </UiDialog>
  </div>
</template>
