<script setup lang="ts">
import { NotificationCenterPanel } from '@fsd/features/notification-center';

const router = useRouter();
const route = useRoute();
const page = useTemplateRef<HTMLElement>('page');
const backTo = ref('/feed');
const emailTarget = computed(() => route.hash === '#email');

watch([emailTarget, page], ([targeted, element]) => {
  if (targeted) {
    element?.querySelector<HTMLElement>('#email')?.focus();
  }
}, { flush: 'post' });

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
  <main ref="page" class="workspace-frame notifications-page">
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
