<script setup lang="ts">
import { UiDialog } from '@fsd/shared/ui/kit';
import { useMeetingPush } from '../model/meeting-push';
import EmailNotificationSetting from './EmailNotificationSetting.vue';
import PoiNotificationSetting from './PoiNotificationSetting.vue';
import PushNotificationSetting from './PushNotificationSetting.vue';

const open = defineModel<boolean>({ required: true });
const props = defineProps<{ emailTarget?: 'email' | 'chat-email' }>();
const emit = defineEmits<{ closed: [] }>();
const { t } = useI18n();
const rows = useTemplateRef<HTMLElement>('rows');
const { state, pending, refreshing, writeErrors, change } = useMeetingPush();

watch([open, () => props.emailTarget, rows], async ([showing, target, element]) => {
  if (showing && target && element) {
    await nextTick();
    if (open.value && props.emailTarget === target) {
      element.querySelector<HTMLElement>(`[data-email-target="${target}"]`)?.focus();
    }
  }
}, { flush: 'post' });
</script>

<template>
  <UiDialog
    v-model="open"
    class="notification-settings-dialog"
    layout="compact"
    size="medium"
    :title="t('notificationCenter.settings')"
    @closed="emit('closed')"
    @keydown.esc.stop
  >
    <div ref="rows" class="notification-settings-rows">
      <PoiNotificationSetting category="poiActivity" />
      <PoiNotificationSetting category="poiAuthorSubscriptions" />
      <PushNotificationSetting
        :error="writeErrors.reminders"
        :loading="pending === 'reminders' || refreshing"
        :locked="!!pending"
        :off-status="t('notificationCenter.push.disabled')"
        :state="state.reminders"
        :title="t('notificationCenter.push.title')"
        @change="change('reminders')"
      />
      <PushNotificationSetting
        :error="writeErrors.chat"
        :loading="pending === 'chat' || refreshing"
        :locked="!!pending"
        :off-status="t('notificationCenter.chatPush.disabled')"
        :state="state.chat"
        :title="t('notificationCenter.chatPush.title')"
        @change="change('chat')"
      />
      <EmailNotificationSetting anchor channel="email" linked />
      <EmailNotificationSetting anchor channel="chat-email" />
    </div>
  </UiDialog>
</template>

<style scoped>
.notification-settings-dialog {
  block-size: min(27.5rem, var(--tk-dialog-max-height));
  overflow: hidden;
}

.notification-settings-dialog :deep(.tk-dialog-inner) {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  block-size: 100%;
  max-block-size: calc(var(--tk-dialog-max-height) - 2px);
}

.notification-settings-dialog :deep(.tk-dialog-header) {
  flex: none;
}

.notification-settings-rows {
  min-block-size: 0;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}
</style>
