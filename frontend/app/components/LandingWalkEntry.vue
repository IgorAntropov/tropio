<script setup lang="ts">
import {
  compactLandingViewport,
  isLandingPhone,
  LandingMobilePage,
  LandingPage,
} from '@fsd/pages/landing';

const serverMobile = useState('landing-phone', () => {
  const headers = useRequestHeaders(['user-agent', 'sec-ch-ua-mobile']);
  return isLandingPhone(headers['user-agent'], headers['sec-ch-ua-mobile']);
});
const viewport = import.meta.client ? window.matchMedia(compactLandingViewport) : undefined;
const mobile = ref(useNuxtApp().isHydrating ? serverMobile.value : (viewport?.matches ?? serverMobile.value));

if (import.meta.server) {
  const vary = useResponseHeader('Vary');
  vary.value = [vary.value, 'User-Agent', 'Sec-CH-UA-Mobile'].filter(Boolean).join(', ');
}

function updateViewport() {
  mobile.value = viewport?.matches ?? serverMobile.value;
}

onMounted(() => {
  updateViewport();
  viewport?.addEventListener('change', updateViewport);
});
onBeforeUnmount(() => viewport?.removeEventListener('change', updateViewport));
</script>

<template>
  <LandingMobilePage v-if="mobile" />
  <LandingPage v-else />
</template>
