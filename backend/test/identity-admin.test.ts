import { randomBytes } from 'node:crypto';
import {
  describe,
  expect,
  it,
} from 'vitest';
import { createApplication } from '../src/create-application.js';

describe('Admin user directory', () => {
  it('rejects requests without a session and fails closed when Identity is unavailable', async () => {
    const app = await createApplication({ logger: false });
    try {
      await app.init();
      const url = '/api/v1/admin/users';
      const guest = await app.inject({ method: 'GET', url });
      expect(guest.statusCode).toBe(401);
      expect(guest.json()).toMatchObject({ code: 'SESSION_REQUIRED' });
      const token = randomBytes(32).toString('base64url');
      const unavailable = await app.inject({ method: 'GET', url, headers: { cookie: `tropio_session=${token}` } });
      expect(unavailable.statusCode).toBe(503);
      expect(unavailable.json()).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    }
    finally {
      await app.close();
    }
  });
});
