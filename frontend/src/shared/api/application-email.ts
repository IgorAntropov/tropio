import { identityRequest } from './identity';
import type { components } from './openapi';

type Schemas = components['schemas'];
export type ApplicationEmailPreferences = Schemas['ApplicationEmailPreferences'];
const path = '/notifications/email/preferences';

export const applicationEmailApi = {
  preferences: (signal: AbortSignal) => identityRequest<ApplicationEmailPreferences>(path, { signal }),
  update: (body: Schemas['UpdateApplicationEmailPreferences'], csrf: string, signal: AbortSignal) =>
    identityRequest<ApplicationEmailPreferences>(path, {
      method: 'PUT',
      body,
      csrf,
      signal,
    }),
};
