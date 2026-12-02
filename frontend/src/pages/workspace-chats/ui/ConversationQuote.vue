<script setup lang="ts">
import type { ConversationQuote } from '../model/conversation-interactions';

defineProps<{
  quote: ConversationQuote;
  author: string;
  interactive?: boolean;
}>();
defineEmits<{ jump: [id: string] }>();
const { t } = useI18n();
</script>

<template>
  <component
    :is="interactive ? 'button' : 'div'"
    class="chat-quote"
    :title="interactive ? t('chats.openOriginalMessage') : undefined"
    :type="interactive ? 'button' : undefined"
    @click="interactive && $emit('jump', quote.message_id)"
  >
    <strong>{{ author }}</strong>
    <span>{{ quote.text }}</span>
  </component>
</template>
