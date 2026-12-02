<script setup lang="ts">
import { historyEntry } from '@fsd/shared/navigation';
import { UiIcon } from '@fsd/shared/ui/icon';
import { UiButton } from '@fsd/shared/ui/kit';
import { useNotificationCenter } from '../model/notification-center';
import NotificationCenterPanel from './NotificationCenterPanel.vue';

const { t } = useI18n();
const route = useRoute();
const { count } = useNotificationCenter();
const bell = useTemplateRef<HTMLElement>('bell');
const popover = useTemplateRef<HTMLElement>('popover');
const id = useId();
const expanded = ref(false);
const mobile = ref(false);
const centerPath = '/notifications';
const entries = new Set<number>();
let media: MediaQueryList | undefined;

function dismiss(restoreFocus = false) {
  const entry = historyEntry(route.fullPath);
  if (entry) {
    entries.delete(entry.id);
  }
  expanded.value = false;
  if (restoreFocus) {
    bell.value?.querySelector('button')?.focus({ preventScroll: true });
  }
}

function restoreFromHistory() {
  const entry = historyEntry(route.fullPath);
  expanded.value = !mobile.value && route.path !== centerPath && !!entry && entries.has(entry.id);
}

function syncViewport() {
  mobile.value = !!media?.matches;
  restoreFromHistory();
}

async function toggle() {
  if (media?.matches) {
    await navigateTo(centerPath);
    return;
  }
  if (expanded.value) {
    dismiss(true);
    return;
  }
  const entry = historyEntry(route.fullPath);
  if (entry) {
    entries.add(entry.id);
  }
  expanded.value = true;
  await nextTick();
  popover.value?.querySelector<HTMLButtonElement>('.notifications-close')?.focus({ preventScroll: true });
}

function escape(event: KeyboardEvent) {
  if (expanded.value) {
    event.preventDefault();
    event.stopPropagation();
    dismiss(true);
  }
}

function outside(event: Event) {
  if (expanded.value && event.target instanceof Node && !bell.value?.contains(event.target)
    && !popover.value?.querySelector('dialog[open]')) {
    dismiss();
  }
}

watch(() => route.fullPath, restoreFromHistory);
onMounted(() => {
  media = window.matchMedia('(max-width: 767px)');
  syncViewport();
  media.addEventListener('change', syncViewport);
  document.addEventListener('pointerdown', outside);
  document.addEventListener('focusin', outside);
});
onBeforeUnmount(() => {
  media?.removeEventListener('change', syncViewport);
  document.removeEventListener('pointerdown', outside);
  document.removeEventListener('focusin', outside);
});
</script>

<template>
  <div
    v-if="route.path !== centerPath"
    ref="bell"
    class="notification-bell"
    @keydown.esc="escape"
  >
    <UiButton
      :aria-controls="expanded ? id : undefined"
      :aria-describedby="count ? id + '-count' : undefined"
      :aria-expanded="mobile ? undefined : expanded"
      :aria-haspopup="mobile ? undefined : 'dialog'"
      :aria-label="t('notificationCenter.title')"
      class="notification-bell-trigger"
      icon-only
      variant="ghost"
      @click="toggle"
    >
      <UiIcon name="bell" />
      <span v-if="count" aria-hidden="true" class="notification-bell-count">{{ Math.min(count, 99) }}{{ count > 99 ? '+' : '' }}</span>
    </UiButton>
    <span v-if="count" :id="id + '-count'" class="tk-sr-only">{{ t('notificationCenter.unreadBadge', count) }}</span>
    <div
      v-if="expanded"
      :id="id"
      ref="popover"
      :aria-label="t('notificationCenter.title')"
      class="notification-bell-popover"
      role="dialog"
    >
      <NotificationCenterPanel @close="dismiss(true)" />
    </div>
  </div>
</template>

<style scoped>
.notification-bell {
  position: relative;
  flex: none;
}

.notification-bell-trigger {
  inline-size: var(--tk-target);
  block-size: var(--tk-target);
}

.notification-bell-trigger .tk-icon {
  font-size: 1.5rem;
}

.notification-bell-trigger[aria-expanded="true"] {
  background: var(--tk-selected);
}

.notification-bell-count {
  position: absolute;
  inset-block-start: 0;
  inset-inline-end: 0;
  min-inline-size: 1.125rem;
  padding-inline: .2rem;
  border: 1px solid var(--tk-surface);
  border-radius: 99px;
  background: var(--tk-accent);
  color: var(--tk-on-accent);
  font-size: var(--tk-text-xs);
  line-height: 1.05rem;
}

.notification-bell-popover {
  position: absolute;
  z-index: 35;
  inset-block-start: calc(100% + 10px);
  inset-inline-end: 0;
  inline-size: min(32rem, calc(100vw - 6rem));
}
</style>
