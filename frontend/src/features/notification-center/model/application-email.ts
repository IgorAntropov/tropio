import { applicationEmailApi } from '@fsd/shared/api';
import { useEmailSetting } from './email-setting';

export function useApplicationEmailSetting() {
  return useEmailSetting({
    preferences: applicationEmailApi.preferences,
    update: (enabled, csrf, signal) => applicationEmailApi.update({ application_requests: enabled }, csrf, signal),
  }, preferences => preferences.application_requests);
}
