<script setup lang="ts">
import { useApplicationEmailSetting } from '../model/application-email';
import NotificationSettingRow from './NotificationSettingRow.vue';

defineProps<{ anchor?: boolean; linked?: boolean }>();
const { t } = useI18n();
const { status, saveError, saving, change } = useApplicationEmailSetting();
const action = computed(() => ({
  loading: 'turnOn',
  loadError: 'retry',
  unavailable: 'turnOn',
  unavailableOn: 'turnOff',
  off: 'turnOn',
  on: 'turnOff',
} as const)[status.value]);
</script>

<template>
  <NotificationSettingRow
    v-if="linked || status !== 'unavailable'"
    :id="anchor ? 'email' : undefined"
    :action="t(`notificationCenter.email.${action}`)"
    :disabled="status === 'loading' || status === 'unavailable'"
    :error="saveError ? t('notificationCenter.email.saveError') : undefined"
    :loading="saving || status === 'loading'"
    :status="t(`notificationCenter.email.${status}`)"
    :tabindex="anchor ? -1 : undefined"
    :title="t('notificationCenter.email.title')"
    @change="change"
  />
</template>
