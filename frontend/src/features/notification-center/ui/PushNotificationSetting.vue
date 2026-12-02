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
const canChange = computed(() => props.state === 'enabled' || props.state === 'disabled' || props.state === 'loadError');
</script>

<template>
  <NotificationSettingRow
    :disabled="!canChange || locked"
    :enabled="state === 'enabled'"
    :error="error ? t(`notificationCenter.push.${error}`) : undefined"
    :loading="loading"
    :retry-label="state === 'loadError' ? t('notificationCenter.push.retry') : undefined"
    :status="state === 'disabled' ? offStatus : t(`notificationCenter.push.${state}`)"
    :title="title"
    @change="emit('change')"
  />
</template>
