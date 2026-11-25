import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import {
  createServer,
  setGlobalProxyFromEnv,
} from 'node:http';
import { URL } from 'node:url';
import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { identitySettings } from '../src/identity/identity.config.js';

const browserOrigin = 'http://127.0.0.1:3000';
const email = 'traveler@example.test';
const token = 'sample&token<value>';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('Identity mail', () => {
  it.each([
    ['verify-email', 'Подтверди почту в Тру-ла-ла', 'Подтвердить почту', '1 час', 'в том же браузере'],
    ['reset-password', 'Восстановление пароля в Тру-ла-ла', 'Задать новый пароль', '30 минут', 'Открой ссылку'],
  ] as const)('delivers both versions of %s to the local Mailpit', async (kind, subject, action, lifetime, hint) => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('TROPIO_AUTH_OUTBOX_DIR', '');
    const received = vi.fn();
    await using server = createServer(async (request, response) => {
      request.setEncoding('utf8');
      let body = '';
      for await (const chunk of request) {
        body += chunk;
      }
      received(request.method, request.url, JSON.parse(body));
      response.end('{}');
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Mailpit test server did not bind a TCP port');
    }
    vi.stubEnv('TROPIO_MAILPIT_PORT', String(address.port));

    const { mailer } = identitySettings({ browserOrigin });
    expect(mailer).toBeDefined();
    const restoreProxy = setGlobalProxyFromEnv({ HTTP_PROXY: 'http://127.0.0.1:1', NO_PROXY: '' });
    try {
      await mailer!.send({ kind, email, token });
    }
    finally {
      restoreProxy();
    }

    const expectedUrl = new URL(`/${kind}`, browserOrigin);
    expectedUrl.hash = `token=${encodeURIComponent(token)}`;
    const logo = await readFile(new URL('../../frontend/public/trulala-192.png', import.meta.url));
    expect(received).toHaveBeenCalledExactlyOnceWith('POST', '/api/v1/send', expect.any(Object));
    const message = received.mock.calls[0]?.[2];
    expect(message).toMatchObject({
      From: { Name: 'Тру-ла-ла', Email: 'no-reply@trulala.test' },
      To: [{ Email: email }],
      Subject: subject,
      Attachments: [{ ContentType: 'image/png', Content: logo.toString('base64') }],
    });
    expect(message.HTML).toContain(`src="cid:${message.Attachments[0].ContentID}"`);
    expect(message.HTML).toContain(`href="${expectedUrl.href}"`);
    for (const body of [message.HTML, message.Text]) {
      expect(body).toContain(expectedUrl.href);
      expect(body).toContain(action);
      expect(body).toContain(hint);
      expect(body).toContain(`Ссылка действует ${lifetime}.`);
      expect(body).toContain('Если это не твой запрос, просто проигнорируй письмо.');
    }
    expect(message.Text).not.toContain('<a');
  });

  it('keeps local transports out of production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TROPIO_MAILOPOST_API_TOKEN', '');
    vi.stubEnv('TROPIO_MAILOPOST_FROM_EMAIL', '');
    vi.stubEnv('TROPIO_MAILPIT_PORT', '8025');
    vi.stubEnv('TROPIO_AUTH_OUTBOX_DIR', '/unused');

    expect(identitySettings({ browserOrigin }).mailer).toBeUndefined();
  });

  it.each([
    ['verify-email', 'Подтверди почту в Тру-ла-ла'],
    ['reset-password', 'Восстановление пароля в Тру-ла-ла'],
  ] as const)('sends %s through Mailo Post on the subscriber quota', async (kind, subject) => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TROPIO_MAILOPOST_API_TOKEN', 'test-api-token');
    vi.stubEnv('TROPIO_MAILOPOST_FROM_EMAIL', 'no-reply@tru-la-la.ru');
    const deliver = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 17, status: 'queued' }));
    vi.stubGlobal('fetch', deliver);
    const { mailer } = identitySettings({ browserOrigin: 'https://app.tru-la-la.ru' });

    expect(mailer).toBeDefined();
    await mailer!.send({ kind, email, token });
    expect(deliver).toHaveBeenCalledExactlyOnceWith('https://api.mailopost.ru/v1/email/messages', expect.objectContaining({
      method: 'POST',
      headers: { Authorization: 'Bearer test-api-token' },
      redirect: 'error',
      signal: expect.any(AbortSignal),
    }));
    const form = deliver.mock.calls[0]?.[1]?.body as FormData;
    expect(form.get('payment')).toBe('subscriber');
    expect(form.get('from_email')).toBe('no-reply@tru-la-la.ru');
    expect(form.get('from_name')).toBe('Тру-ла-ла');
    expect(form.get('to')).toBe(email);
    expect(form.get('subject')).toBe(subject);
    const action = new URL(`/${kind}`, 'https://app.tru-la-la.ru');
    action.hash = `token=${encodeURIComponent(token)}`;
    expect(form.get('text')).toContain(action.href);
    expect(form.get('html')).toContain(`href="${action.href}"`);
    expect(form.get('html')).toContain('src="cid:trulala.png"');
    expect(form.get('inline_attachments[]')).toMatchObject({ name: 'trulala.png', type: 'image/png' });
  });

  it('rejects quota errors and skipped deliveries without exposing the provider response', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TROPIO_MAILOPOST_API_TOKEN', 'test-api-token');
    vi.stubEnv('TROPIO_MAILOPOST_FROM_EMAIL', 'no-reply@tru-la-la.ru');
    const deliver = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('private-provider-details', { status: 402 }))
      .mockResolvedValueOnce(Response.json({ id: 17, status: 'skipped', to: email }));
    vi.stubGlobal('fetch', deliver);
    const { mailer } = identitySettings({ browserOrigin: 'https://app.tru-la-la.ru' });
    expect(mailer).toBeDefined();

    await expect(mailer!.send({ kind: 'reset-password', email, token })).rejects.toThrow(/^Mailo Post rejected the message \(402\)$/u);
    await expect(mailer!.send({ kind: 'reset-password', email, token })).rejects.toThrow(/^Mailo Post did not queue the message$/u);
    expect(deliver).toHaveBeenCalledTimes(2);
  });

  it('requires complete Mailo Post settings and a secure origin before enabling delivery', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TROPIO_MAILOPOST_API_TOKEN', 'test-api-token');
    vi.stubEnv('TROPIO_MAILOPOST_FROM_EMAIL', '');

    expect(() => identitySettings({ browserOrigin: 'https://app.tru-la-la.ru' })).toThrow('Mailo Post requires');

    vi.stubEnv('TROPIO_MAILOPOST_FROM_EMAIL', 'no-reply@tru-la-la.ru');
    expect(() => identitySettings({ browserOrigin })).toThrow('Mailo Post requires');
  });

  it('uses the explicitly configured file outbox before Mailpit', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('TROPIO_MAILPIT_PORT', 'malformed');
    vi.stubEnv('TROPIO_AUTH_OUTBOX_DIR', '/unused');

    expect(identitySettings({ browserOrigin }).mailer).toBeDefined();
  });
});
