import {
  describe,
  expect,
  it,
} from 'vitest';
import { messageSearchInput } from '../src/messaging/conversation-search-input.js';

describe('conversation attachment search filters', () => {
  it.each(['photo', 'pdf', 'video', 'location'])('accepts a kind-only search for %s', (kind) => {
    expect(messageSearchInput({ q: '', attachment_kind: kind })).toMatchObject({ q: '', attachmentKind: kind });
  });

  it('rejects unknown kinds and an empty unfiltered search', () => {
    expect(() => messageSearchInput({ q: 'Маршрут', attachment_kind: 'voice' })).toThrow();
    expect(() => messageSearchInput({ q: '' })).toThrow();
  });
});
