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
    vi.stubEnv('TROPIO_MAILPIT_PORT', '8025');
    vi.stubEnv('TROPIO_AUTH_OUTBOX_DIR', '/unused');

    expect(identitySettings({ browserOrigin }).mailer).toBeUndefined();
  });

  it('uses the explicitly configured file outbox before Mailpit', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('TROPIO_MAILPIT_PORT', 'malformed');
    vi.stubEnv('TROPIO_AUTH_OUTBOX_DIR', '/unused');

    expect(identitySettings({ browserOrigin }).mailer).toBeDefined();
  });
});
