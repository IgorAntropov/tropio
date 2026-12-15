<script setup lang="ts">
import { notificationsApi } from '@fsd/shared/api';
import { useNotificationSetting } from '../model/notification-setting';
import NotificationSettingRow from './NotificationSettingRow.vue';

const props = defineProps<{ category: 'poiActivity' | 'poiAuthorSubscriptions' }>();
const { t } = useI18n();
const apis = {
  poiActivity: {
    preferences: notificationsApi.poiActivityPreferences,
    update: notificationsApi.updatePoiActivityPreferences,
  },
  poiAuthorSubscriptions: {
    preferences: notificationsApi.poiAuthorSubscriptionPreferences,
    update: notificationsApi.updatePoiAuthorSubscriptionPreferences,
  },
};
const { status, saveError, saving, change } = useNotificationSetting(apis[props.category], preferences => preferences.enabled);
</script>

<template>
  <NotificationSettingRow
    :description="t(`notificationCenter.${category}.description`)"
    :disabled="status === 'loading'"
    :enabled="status === 'on'"
    :error="saveError ? t('notificationCenter.poiActivity.saveError') : undefined"
    :loading="saving || status === 'loading'"
    :retry-label="status === 'loadError' ? t('notificationCenter.retry') : undefined"
    :status="t(`notificationCenter.poiActivity.${status}`)"
    :title="t(`notificationCenter.${category}.title`)"
    @change="change"
  />
</template>
