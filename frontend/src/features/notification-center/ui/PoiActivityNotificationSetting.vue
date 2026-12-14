<script setup lang="ts">
import { notificationsApi } from '@fsd/shared/api';
import { useNotificationSetting } from '../model/notification-setting';
import NotificationSettingRow from './NotificationSettingRow.vue';

const { t } = useI18n();
const { status, saveError, saving, change } = useNotificationSetting({
  preferences: notificationsApi.poiActivityPreferences,
  update: notificationsApi.updatePoiActivityPreferences,
}, preferences => preferences.enabled);
</script>

<template>
  <NotificationSettingRow
    :description="t('notificationCenter.poiActivity.description')"
    :disabled="status === 'loading'"
    :enabled="status === 'on'"
    :error="saveError ? t('notificationCenter.poiActivity.saveError') : undefined"
    :loading="saving || status === 'loading'"
    :retry-label="status === 'loadError' ? t('notificationCenter.retry') : undefined"
    :status="t(`notificationCenter.poiActivity.${status}`)"
    :title="t('notificationCenter.poiActivity.title')"
    @change="change"
  />
</template>
