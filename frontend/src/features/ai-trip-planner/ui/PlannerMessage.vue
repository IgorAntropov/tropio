<script setup lang="ts">
import { PhArrowClockwise } from '@phosphor-icons/vue';
import { UiIcon } from '@fsd/shared/ui/icon';
import {
  UiAvatar,
  UiButton,
} from '@fsd/shared/ui/kit';
import TrulyaAvatar from './TrulyaAvatar.vue';

defineProps<{
  action?: { label: string; icon: 'close' | 'retry' };
  author: string;
  avatarUrl?: string;
  own?: boolean;
}>();
const emit = defineEmits<{ action: [] }>();
</script>

<template>
  <div class="planner-message-row" :data-own="own || undefined">
    <TrulyaAvatar v-if="!own" :src="avatarUrl" />
    <UiAvatar
      v-else
      aria-hidden="true"
      class="planner-message-avatar"
      :name="author"
      :src="avatarUrl"
    />
    <div class="planner-bubble">
      <strong class="planner-message-author">{{ author }}</strong>
      <p><slot /></p>
      <div v-if="$slots.details" class="planner-message-details">
        <slot name="details" />
      </div>
      <div v-if="action" class="planner-message-action">
        <UiButton
          :aria-label="action.label"
          icon-only
          :title="action.label"
          variant="ghost"
          @click="emit('action')"
        >
          <UiIcon v-if="action.icon === 'close'" name="close" />
          <PhArrowClockwise v-else aria-hidden="true" />
        </UiButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
.planner-message-row {
  display: grid;
  grid-template-columns: 2rem minmax(0, 1fr);
  align-items: end;
  gap: var(--tk-space-2);
}

.planner-message-row[data-own] {
  grid-template-columns: minmax(0, 1fr) 2rem;
}

.planner-message-avatar {
  inline-size: 2rem;
  block-size: 2rem;
  font-size: var(--tk-text-xs);
}

.planner-bubble {
  --planner-author-line-height: calc(1.5 * var(--tk-text-xs));
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  box-sizing: border-box;
  justify-self: start;
  max-inline-size: 95%;
  padding: var(--tk-space-3);
  border-radius: var(--tk-radius) var(--tk-radius) var(--tk-radius) var(--tk-space-1);
  background: var(--tk-raised);
}

.planner-message-row[data-own] .planner-message-avatar {
  grid-area: 1 / 2;
}

.planner-message-row[data-own] .planner-bubble {
  grid-area: 1 / 1;
  justify-self: end;
  border-end-start-radius: var(--tk-radius);
  border-end-end-radius: var(--tk-space-1);
  background: var(--tk-selected);
}

.planner-message-author {
  grid-column: 1;
  margin-block-end: var(--tk-space-1);
  color: var(--tk-accent);
  font-size: var(--tk-text-xs);
  line-height: var(--planner-author-line-height);
}

.planner-bubble p {
  grid-column: 1;
  margin: 0;
  white-space: pre-wrap;
  line-height: 1.45;
}

.planner-message-details {
  grid-column: 1 / -1;
  min-inline-size: 0;
  margin-block-start: var(--tk-space-2);
}

.planner-message-action {
  grid-area: 1 / 2 / span 2;
  align-self: start;
  inline-size: var(--tk-target);
  margin-block-start: calc((var(--planner-author-line-height) - var(--tk-target)) / 2);
  margin-inline-start: var(--tk-space-2);
}
</style>
