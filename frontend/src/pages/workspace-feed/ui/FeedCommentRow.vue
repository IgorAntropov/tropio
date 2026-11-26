<script setup lang="ts">
import {
  PhHeart,
  PhPencilSimple,
  PhTrash,
} from '@phosphor-icons/vue';
import type { FeedComment } from '@fsd/shared/api';
import { UiButton } from '@fsd/shared/ui/kit';
import FeedAuthorLink from './FeedAuthorLink.vue';

defineProps<{ comment: FeedComment; viewerId: string; returnTo: string; pending?: boolean; mention?: string; inactive?: boolean }>();
const emit = defineEmits<{ like: []; reply: []; edit: []; remove: [] }>();
const { t } = useI18n();
</script>

<template>
  <div class="feed-comment-row">
    <FeedAuthorLink
      :author="comment.author"
      class="feed-comment-author"
      :return-to="returnTo"
      :viewer-id="viewerId"
    />
    <div class="feed-comment-body">
      <p>
        <span v-if="mention" class="feed-comment-mention">{{ mention }}, </span>{{ comment.text }}
      </p>
      <div class="feed-comment-actions">
        <UiButton
          class="feed-comment-reply"
          :disabled="inactive"
          size="sm"
          variant="ghost"
          @click="emit('reply')"
        >{{ t('workspace.feed.comments.reply') }}</UiButton>
        <UiButton
          :aria-label="t(comment.liked ? 'workspace.feed.comments.unlike' : 'workspace.feed.comments.like', { name: comment.author.display_name, count: comment.likes })"
          :aria-pressed="comment.liked"
          class="feed-comment-like"
          :disabled="pending"
          size="sm"
          variant="ghost"
          @click="emit('like')"
        >
          <template #leading><PhHeart aria-hidden="true" :weight="comment.liked ? 'fill' : 'regular'" /></template>
          <span v-if="comment.likes">{{ comment.likes }}</span>
        </UiButton>
        <template v-if="comment.author.id === viewerId">
          <UiButton
            :aria-label="t('workspace.feed.comments.edit')"
            :disabled="inactive"
            :expand-hit-area="false"
            icon-only
            size="sm"
            variant="ghost"
            @click="emit('edit')"
          ><PhPencilSimple aria-hidden="true" /></UiButton>
          <UiButton
            :aria-label="t('workspace.feed.comments.delete')"
            :disabled="inactive"
            :expand-hit-area="false"
            icon-only
            size="sm"
            variant="ghost"
            @click="emit('remove')"
          ><PhTrash aria-hidden="true" /></UiButton>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.feed-comment-row { display: grid; align-items: start; gap: 0; min-inline-size: 0; }
.feed-comment-author { --feed-avatar-size: 2rem; align-items: flex-start; justify-self: start; min-block-size: 2rem; }
.feed-comment-author :deep(strong) { display: block; margin-block-start: .125rem; font-size: var(--tk-text-xs); }
.feed-comment-body { display: grid; gap: var(--tk-space-1); padding-inline-start: calc(2rem + var(--tk-space-2)); margin-block-start: -1.1rem; }
.feed-comment-body p { margin: 0; font-size: var(--tk-text-sm); line-height: 1.45; overflow-wrap: anywhere; white-space: pre-wrap; }
.feed-comment-mention { color: var(--tk-accent); }
.feed-comment-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-space-1); }
.feed-comment-actions :deep(.tk-ui-button) { flex: none; inline-size: auto; min-inline-size: 2.75rem; min-block-size: 2rem; padding-inline: var(--tk-space-1); }
.feed-comment-reply { margin-inline-start: calc(-1 * var(--tk-space-1)); }
.feed-comment-like :deep(.tk-ui-button-content) { gap: var(--tk-space-1); }
@media (pointer: coarse) {
  .feed-comment-actions :deep(.tk-ui-button) { min-block-size: var(--tk-target); }
}
</style>
