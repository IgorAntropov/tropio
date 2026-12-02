<script setup lang="ts">
import { UiIcon } from '@fsd/shared/ui/icon';
import { UiButton } from '@fsd/shared/ui/kit';
import { useOpenConversation } from './use-open-conversation';
import type { ConversationTarget } from './use-open-conversation';

const props = defineProps<ConversationTarget>();
const { t } = useI18n();
const nuxt = useNuxtApp();
const { ready, pending, issue, open, cancel, refreshAccess } = useOpenConversation(() => props, path => nuxt.runWithContext(() => navigateTo(path)));

function restore(event: PageTransitionEvent) {
  if (event.persisted) {
    void refreshAccess();
  }
}

function visibility() {
  if (document.visibilityState === 'visible') {
    void refreshAccess();
  }
}

onMounted(() => {
  window.addEventListener('pagehide', cancel);
  window.addEventListener('pageshow', restore);
  document.addEventListener('visibilitychange', visibility);
});
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', cancel);
  window.removeEventListener('pageshow', restore);
  document.removeEventListener('visibilitychange', visibility);
});
</script>

<template>
  <div v-if="ready || issue" class="open-conversation">
    <UiButton
      v-if="ready"
      :aria-busy="pending || undefined"
      :aria-disabled="pending || undefined"
      @click="open"
    >
      <template #leading>
        <span v-if="pending" aria-hidden="true" class="tk-spinner" />
        <UiIcon v-else name="chat" />
      </template>
      {{ t(kind === 'direct' ? 'chats.openDirect' : 'chats.openTrip') }}
    </UiButton>
    <p v-if="issue" class="tk-field-error" role="alert">{{ t(issue) }}</p>
  </div>
</template>

<style scoped>
.open-conversation { display: grid; justify-items: start; gap: var(--tk-space-2); min-inline-size: 0; }
</style>
