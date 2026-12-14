import { chatEmailApi } from '@fsd/shared/api';
import { useNotificationSetting } from './notification-setting';

export function useChatEmailSetting() {
  return useNotificationSetting({
    preferences: chatEmailApi.preferences,
    update: (enabled, csrf, signal) => chatEmailApi.update({ enabled }, csrf, signal),
  }, preferences => preferences.enabled, preferences => preferences.available);
}
