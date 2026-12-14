import { applicationEmailApi } from '@fsd/shared/api';
import { useNotificationSetting } from './notification-setting';

export function useApplicationEmailSetting() {
  return useNotificationSetting({
    preferences: applicationEmailApi.preferences,
    update: (enabled, csrf, signal) => applicationEmailApi.update({ application_requests: enabled }, csrf, signal),
  }, preferences => preferences.application_requests, preferences => preferences.available);
}
