import { chatEmailApi } from '@fsd/shared/api';
import { useEmailSetting } from './email-setting';

export function useChatEmailSetting() {
  return useEmailSetting({
    preferences: chatEmailApi.preferences,
    update: (enabled, csrf, signal) => chatEmailApi.update({ enabled }, csrf, signal),
  }, preferences => preferences.enabled);
}
