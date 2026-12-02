<script setup lang="ts">
import { computed } from 'vue';
import type { ConversationSummary } from '@fsd/shared/api';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiAvatar,
  UiImage,
} from '@fsd/shared/ui/kit';

const props = defineProps<{
  conversation: ConversationSummary;
  name: string;
  presence?: 'online' | 'offline';
  loading?: 'lazy' | 'eager';
}>();
const cover = computed(() => {
  const { id, trip_cover_id: coverId } = props.conversation;
  return coverId ? '/api/v1/conversations/' + encodeURIComponent(id) + '/cover/' + encodeURIComponent(coverId) : undefined;
});
</script>

<template>
  <span v-if="conversation.kind === 'trip'" aria-hidden="true" class="chat-trip-avatar chat-face">
    <UiImage
      v-if="cover"
      alt=""
      class="chat-trip-avatar-image"
      :loading="loading"
      :src="cover"
    >
      <template #error><span class="chat-cover-fallback"><UiIcon name="users" /></span></template>
    </UiImage>
    <UiIcon v-else name="users" />
  </span>
  <UiAvatar
    v-else
    class="chat-face"
    :name="name"
    :presence="presence"
    :src="conversation.peer?.avatar?.url"
  />
</template>
