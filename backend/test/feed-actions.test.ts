import type { NestNodeApplication } from '@nestjs/platform-node';
import {
  afterAll,
  beforeAll,
  expect,
  it,
} from 'vitest';
import { createApplication } from '../src/create-application.js';

let app: NestNodeApplication | undefined;
let endpoint: string;

beforeAll(async () => {
  app = await createApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  endpoint = await app.getUrl();
});

afterAll(async () => {
  await app?.close();
});

it('requires a session for stories, media and entry interactions', async () => {
  const id = '11111111-1111-4111-8111-111111111111';
  for (const [method, path] of [
    ['GET', '/stories?audience=world'],
    ['GET', '/media/' + id],
    ['POST', '/posts'],
    ['PUT', '/entries/trip/' + id + '/like'],
  ]) {
    const response = await fetch(`${endpoint}/api/v1/feed${path}`, { method });
    expect(response.status, `${method} ${path}`).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'SESSION_REQUIRED' });
  }
});
