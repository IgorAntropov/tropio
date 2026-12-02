<script setup lang="ts">
import { computed } from 'vue';
import type { ConversationReadersPage } from '@fsd/shared/api';
import {
  UiAvatar,
  UiButton,
  UiDialog,
  UiScrollArea,
  UiSkeleton,
} from '@fsd/shared/ui/kit';

const props = defineProps<{
  readers: ConversationReadersPage | null;
  state: 'idle' | 'loading' | 'ready' | 'error';
}>();
const open = defineModel<boolean>({ required: true });
const emit = defineEmits<{ load: [] }>();
const { locale, t } = useI18n();
const count = computed(() => {
  const { read_count: read, recipient_count: total } = props.readers ?? {};
  return read != null && total != null ? t('chats.receiptReadersCount', { read, total }) : undefined;
});
const timestamp = computed(() => new Intl.DateTimeFormat(locale.value, {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
}));
</script>

<template>
  <UiDialog
    v-model="open"
    class="chat-readers-dialog"
    layout="compact"
    :title="t('chats.receiptReaders')"
  >
    <div class="chat-readers-body">
      <p v-if="count" class="chat-readers-count" role="status">{{ count }}</p>
      <UiScrollArea v-if="readers?.items.length" class="chat-readers-list">
        <ul>
          <li v-for="person in readers.items" :key="person.user_id">
            <UiAvatar
              aria-hidden="true"
              :name="person.identity?.display_name || t('chats.traveler')"
              :presence="person.identity?.is_online === undefined ? undefined : person.identity.is_online ? 'online' : 'offline'"
              :src="person.identity?.avatar?.url"
            />
            <span class="chat-readers-name">{{ person.identity?.display_name || t('chats.traveler') }}</span>
            <time v-if="person.read_at" class="chat-readers-time" :datetime="person.read_at">{{ timestamp.format(new Date(person.read_at)) }}</time>
            <span v-else class="chat-readers-time">{{ t('chats.receiptReadersUnknownTime') }}</span>
          </li>
        </ul>
      </UiScrollArea>
      <div v-else-if="state === 'loading' && !readers" class="chat-readers-skeleton" role="status">
        <span class="tk-sr-only">{{ t('chats.receiptReadersLoading') }}</span>
        <UiSkeleton v-for="index in 2" :key="index" />
      </div>
      <p v-else-if="readers && state !== 'error'" class="chat-readers-note">
        {{ t(count ? 'chats.receiptReadersEmpty' : 'chats.receiptReadersUnavailable') }}
      </p>
      <p v-if="state === 'error'" class="chat-readers-note" role="status">{{ t('chats.receiptReadersError') }}</p>
      <UiButton
        v-if="state === 'error' || readers?.next_cursor"
        :loading="state === 'loading'"
        variant="ghost"
        @click="emit('load')"
      >{{ t(state === 'error' ? 'chats.retry' : 'chats.receiptReadersMore') }}</UiButton>
    </div>
  </UiDialog>
</template>
