<script setup lang="ts">
import { UiAvatar } from '@fsd/shared/ui/kit';
import TrulyaAvatar from './TrulyaAvatar.vue';

defineProps<{
  author: string;
  avatarUrl?: string;
  own?: boolean;
}>();
</script>

<template>
  <div class="planner-message-row" :data-own="own || undefined">
    <TrulyaAvatar v-if="!own" />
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
  display: block;
  margin-block-end: var(--tk-space-1);
  color: var(--tk-accent);
  font-size: var(--tk-text-xs);
}

.planner-bubble p {
  margin: 0;
  white-space: pre-wrap;
  line-height: 1.45;
}
</style>
