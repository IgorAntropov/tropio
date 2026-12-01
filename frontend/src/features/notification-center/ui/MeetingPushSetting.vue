<script setup lang="ts">
import { useMeetingPush } from '../model/meeting-push';
import NotificationSettingRow from './NotificationSettingRow.vue';

const { t } = useI18n();
const { state, pending, refreshing, writeError, change } = useMeetingPush();
const label = computed(() => ({
  enabled: 'turnOff',
  loadError: 'retry',
  loading: 'turnOn',
  disabled: 'turnOn',
  denied: 'turnOn',
  unsupported: 'turnOn',
  unavailable: 'turnOn',
} as const)[state.value]);
const canChange = computed(() => state.value === 'enabled' || state.value === 'disabled' || state.value === 'loadError');
</script>

<template>
  <NotificationSettingRow
    :action="t(`notificationCenter.push.${label}`)"
    :disabled="!canChange"
    :error="writeError ? t(`notificationCenter.push.${writeError}`) : undefined"
    :loading="pending || refreshing"
    :status="t(`notificationCenter.push.${state}`)"
    :title="t('notificationCenter.push.title')"
    @change="change"
  />
</template>
