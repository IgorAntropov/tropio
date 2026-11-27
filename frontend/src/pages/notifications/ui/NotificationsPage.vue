<script setup lang="ts">
import { NotificationCenterPanel } from '@fsd/features/notification-center';

const router = useRouter();
const backTo = ref('/feed');

onMounted(() => {
  const previous = router.options.history.state.back;
  if (typeof previous === 'string' && previous.startsWith('/') && !previous.startsWith('//') && !/[\\\s]/.test(previous)) {
    const resolved = router.resolve(previous);
    if (resolved.meta.layout === 'workspace' && resolved.path !== '/notifications') {
      backTo.value = resolved.fullPath;
    }
  }
});
</script>

<template>
  <main class="workspace-frame notifications-page">
    <NotificationCenterPanel :back-to="backTo" />
  </main>
</template>

<style scoped>
.notifications-page {
  max-inline-size: 42rem;
  margin-inline: auto;
}

@media (max-width: 767px) {
  .notifications-page {
    padding: var(--tk-space-2);
  }
}
</style>
