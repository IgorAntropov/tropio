<script setup lang="ts">
import type { ConversationReactionPeoplePage } from '@fsd/shared/api';
import {
  UiAvatar,
  UiButton,
  UiDialog,
  UiScrollArea,
  UiSkeleton,
} from '@fsd/shared/ui/kit';

defineProps<{
  people: ConversationReactionPeoplePage['items'];
  state: 'idle' | 'loading' | 'ready' | 'error';
  cursor: string | null;
}>();
const open = defineModel<boolean>({ required: true });
const emit = defineEmits<{ load: [] }>();
const { t } = useI18n();
</script>

<template>
  <UiDialog v-model="open" :title="t('chats.reactionPeople')">
    <UiScrollArea class="chat-reaction-people-list">
      <ul v-if="people.length">
        <li v-for="person in people" :key="person.user_id">
          <UiAvatar aria-hidden="true" :name="person.identity?.display_name || t('chats.traveler')" :src="person.identity?.avatar?.url" />
          <span>{{ person.identity?.display_name || t('chats.traveler') }}</span>
          <span>{{ person.emoji }}</span>
        </li>
      </ul>
      <p v-else-if="state === 'ready'" class="chat-reaction-people-empty">{{ t('chats.noReactions') }}</p>
      <div v-if="state === 'loading' && !people.length" class="chat-reaction-people-skeleton" role="status">
        <span class="tk-sr-only">{{ t('chats.reactionPeopleLoading') }}</span>
        <UiSkeleton v-for="index in 3" :key="index" />
      </div>
      <p v-if="state === 'error'" class="chat-reaction-people-empty" role="status">{{ t('chats.reactionPeopleError') }}</p>
      <UiButton
        v-if="state === 'error' || cursor"
        class="chat-reaction-people-more"
        :loading="state === 'loading'"
        variant="ghost"
        @click="emit('load')"
      >{{ t(state === 'error' ? 'chats.retry' : 'chats.reactionPeopleMore') }}</UiButton>
    </UiScrollArea>
  </UiDialog>
</template>
