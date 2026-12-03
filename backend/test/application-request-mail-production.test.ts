import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { configuredApplicationEmailSender } from '../src/mail/application-request-mail.js';
import { configuredChatEmailSender } from '../src/mail/chat-digest-mail.js';

const origin = 'https://app.tru-la-la.ru';
const message = { email: 'organizer@example.test', tripId: '4ae1d014-63ef-42ab-ad4d-68316a53124d' };

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('TROPIO_MAILOPOST_API_TOKEN', 'test-api-token');
  vi.stubEnv('TROPIO_MAILOPOST_FROM_EMAIL', 'no-reply@tru-la-la.ru');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Mailo Post application email delivery', () => {
  it('uses the Identity sender settings and produces both versions of the notification', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ status: 'queued' }));
    vi.stubGlobal('fetch', fetch);

    await expect(configuredApplicationEmailSender(origin)?.(message)).resolves.toBe('accepted');
    expect(fetch).toHaveBeenCalledExactlyOnceWith('https://api.mailopost.ru/v1/email/messages', expect.objectContaining({
      headers: { Authorization: 'Bearer test-api-token' },
      redirect: 'error',
    }));
    const form = fetch.mock.calls[0]?.[1]?.body as FormData;
    expect(form.get('payment')).toBe('subscriber');
    expect(form.get('to')).toBe(message.email);
    expect(form.get('subject')).toBe('Новая заявка на участие');
    const link = new URL('/login', origin);
    link.searchParams.set('returnTo', `/trips/${message.tripId}#requests`);
    expect(form.get('text')).toContain(link.href);
    expect(form.get('html')).toContain(`href="${link.href}"`);
    expect(form.get('html')).toContain('cid:trulala.png');
    expect(form.get('inline_attachments[]')).toMatchObject({ name: 'trulala.png', type: 'image/png' });
  });

  it.each([
    [429, 'retry'],
    [402, 'failed'],
    [408, 'unknown'],
    [503, 'unknown'],
  ] as const)('handles HTTP %i with outcome %s', async (status, outcome) => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status })));
    await expect(configuredApplicationEmailSender(origin)?.(message)).resolves.toBe(outcome);
  });

  it.each([
    ['skipped', 'failed'],
    ['soft_bounced', 'failed'],
    ['hard_bounced', 'failed'],
    ['other', 'unknown'],
  ] as const)('handles provider status %s with outcome %s', async (status, outcome) => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(Response.json({ status })));
    await expect(configuredApplicationEmailSender(origin)?.(message)).resolves.toBe(outcome);
  });

  it('keeps network and malformed response errors uncertain to avoid a duplicate send', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('Connection interrupted'))
      .mockResolvedValueOnce(new Response('unreadable')));
    const send = configuredApplicationEmailSender(origin);
    await expect(send?.(message)).resolves.toBe('unknown');
    await expect(send?.(message)).resolves.toBe('unknown');
  });

  it('keeps unconfigured and chat email delivery disabled in production', () => {
    vi.stubEnv('TROPIO_MAILPIT_PORT', '8025');
    expect(configuredChatEmailSender(origin)).toBeUndefined();
    vi.stubEnv('TROPIO_MAILOPOST_API_TOKEN', '');
    vi.stubEnv('TROPIO_MAILOPOST_FROM_EMAIL', '');
    expect(configuredApplicationEmailSender(origin)).toBeUndefined();
  });
});
