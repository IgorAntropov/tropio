import type { NodeRequest } from '@nestjs/platform-node';
import { BffProblem } from '../http/bff-problem.js';
import { requireJson } from '../http/json-request.js';
import {
  mutationSession,
  requireSession,
} from '../identity/identity-session.js';
import type { IdentityService } from '../identity/identity.service.js';
import { travelUuid } from './travel-input.js';

async function actorWithSession(token: string, identity: IdentityService) {
  const userId = await identity.authenticate(token);
  return {
    userId,
    confirmSession: async () => {
      if (await identity.authenticate(token) !== userId) {
        throw new BffProblem('SESSION_REQUIRED');
      }
    },
  };
}

export async function travelReader(request: NodeRequest, identity: IdentityService) {
  return actorWithSession(requireSession(request), identity);
}

export async function travelActor(request: NodeRequest, identity: IdentityService, browserOrigin: string) {
  return actorWithSession(mutationSession(request, browserOrigin), identity);
}

export async function travelCommandContext(request: NodeRequest, identity: IdentityService, browserOrigin: string) {
  const editor = await travelActor(request, identity, browserOrigin);
  requireJson(request);
  return { key: travelUuid(request.headers['idempotency-key']), editor };
}
