<script setup lang="ts">
import { useApplicationEmailSetting } from '../model/application-email';
import { useChatEmailSetting } from '../model/chat-email';
import NotificationSettingRow from './NotificationSettingRow.vue';

const props = defineProps<{ channel: 'email' | 'chat-email'; anchor?: boolean; linked?: boolean }>();
const { t } = useI18n();
const chat = props.channel === 'chat-email';
const { status, saveError, saving, change } = chat ? useChatEmailSetting() : useApplicationEmailSetting();
</script>

<template>
  <NotificationSettingRow
    v-if="chat || linked || status !== 'unavailable'"
    :data-email-target="anchor ? channel : undefined"
    :description="chat ? t('notificationCenter.chatEmail.description') : undefined"
    :disabled="status === 'loading' || status === 'unavailable'"
    :enabled="status === 'on' || status === 'unavailableOn'"
    :error="saveError ? t('notificationCenter.email.saveError') : undefined"
    :loading="saving || status === 'loading'"
    :retry-label="status === 'loadError' ? t('notificationCenter.email.retry') : undefined"
    :status="t(`notificationCenter.email.${status}`)"
    :tabindex="anchor ? -1 : undefined"
    :title="t(chat ? 'notificationCenter.chatEmail.title' : 'notificationCenter.email.title')"
    @change="change"
  />
</template>
