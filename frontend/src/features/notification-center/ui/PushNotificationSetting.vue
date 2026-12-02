<script setup lang="ts">
import type {
  PushSettingError,
  PushSettingState,
} from '../model/meeting-push';
import NotificationSettingRow from './NotificationSettingRow.vue';

const props = defineProps<{
  title: string;
  offStatus: string;
  state: PushSettingState;
  loading: boolean;
  locked: boolean;
  error?: PushSettingError;
}>();
const emit = defineEmits<{ change: [] }>();
const { t } = useI18n();
const label = computed(() => ({
  enabled: 'turnOff',
  loadError: 'retry',
  loading: 'turnOn',
  disabled: 'turnOn',
  denied: 'turnOn',
  unsupported: 'turnOn',
  unavailable: 'turnOn',
} as const)[props.state]);
const canChange = computed(() => props.state === 'enabled' || props.state === 'disabled' || props.state === 'loadError');
</script>

<template>
  <NotificationSettingRow
    :action="t(`notificationCenter.push.${label}`)"
    :disabled="!canChange || locked"
    :error="error ? t(`notificationCenter.push.${error}`) : undefined"
    :loading="loading"
    :status="state === 'disabled' ? offStatus : t(`notificationCenter.push.${state}`)"
    :title="title"
    @change="emit('change')"
  />
</template>
