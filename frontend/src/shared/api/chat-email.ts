import { identityRequest } from './identity';
import type { components } from './openapi';

type Schemas = components['schemas'];
const path = '/notifications/chat-email/preferences';

export const chatEmailApi = {
  preferences: (signal: AbortSignal) => identityRequest<Schemas['ChatEmailPreferences']>(path, { signal }),
  update: (body: Schemas['UpdateChatEmailPreferences'], csrf: string, signal: AbortSignal) =>
    identityRequest<Schemas['ChatEmailPreferences']>(path, {
      method: 'PUT',
      body,
      csrf,
      signal,
    }),
};
