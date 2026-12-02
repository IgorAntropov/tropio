<script setup lang="ts">
import { UiIcon } from '@fsd/shared/ui/icon';
import { UiButton } from '@fsd/shared/ui/kit';
import { useOpenConversation } from './use-open-conversation';
import type { ConversationTarget } from './use-open-conversation';

const props = defineProps<ConversationTarget>();
const { t } = useI18n();
const nuxt = useNuxtApp();
const { ready, pending, issue, open, cancel } = useOpenConversation(() => props, path => nuxt.runWithContext(() => navigateTo(path)));

onMounted(() => window.addEventListener('pagehide', cancel));
onBeforeUnmount(() => window.removeEventListener('pagehide', cancel));
</script>

<template>
  <div v-if="ready" class="open-conversation">
    <UiButton :aria-busy="pending || undefined" :aria-disabled="pending || undefined" @click="open">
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
