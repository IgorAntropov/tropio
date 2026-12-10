<script setup lang="ts">
import { UiAvatar } from '@fsd/shared/ui/kit';

defineProps<{ src?: string }>();

const { app: { baseURL } } = useRuntimeConfig();
const avatarUrl = baseURL.replace(/\/+$/u, '') + '/ai-planner/trulya.svg';
</script>

<template>
  <UiAvatar
    aria-hidden="true"
    class="trulya-avatar"
    name="Труля"
    :src="src ?? avatarUrl"
  />
</template>

<style scoped>
.trulya-avatar.tk-avatar {
  inline-size: var(--trulya-avatar-size, var(--tk-space-6));
  block-size: var(--trulya-avatar-size, var(--tk-space-6));
  font-size: var(--tk-text-xs);
}

.trulya-avatar :deep(.tk-avatar-image) {
  border-radius: 0;
  background: transparent;
}

.trulya-avatar :deep(img) {
  object-fit: contain;
}
</style>
