<script setup lang="ts">
import { NotificationCenterPanel } from '@fsd/features/notification-center';

const router = useRouter();
const route = useRoute();
const backTo = ref('/feed');
const emailTargets = { '#email': 'email', '#chat-email': 'chat-email' } as const;
const emailTarget = computed(() => {
  const hash = route.hash;
  if (hash === '#email' || hash === '#chat-email') {
    return emailTargets[hash];
  }
  return undefined;
});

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
    <span id="email" aria-hidden="true" class="tk-sr-only" />
    <span id="chat-email" aria-hidden="true" class="tk-sr-only" />
    <NotificationCenterPanel :back-to="backTo" :email-target="emailTarget" />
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
