import {
  createHmac,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  deflateRawSync,
  inflateRawSync,
} from 'node:zlib';
import type {
  GeoLine,
  LonLat,
} from '../geo/providers/index.js';
import { usesLowerBestyakhIceRoad } from '../geo/providers/valhalla.js';
import { BffProblem } from '../http/bff-problem.js';
import type {
  AiDurationScope,
  AiProgramTransport,
} from './ai-program-options.js';
import type { AiSuggestedPlace } from './preview-providers.js';
import type { AiRoadTripPreviewDetails } from './ai-road-trip-planner.js';

export interface AiPreviewSection {
  geometry: GeoLine;
  distance_m: number;
  duration_s: number;
  transportMode?: 'car' | 'bicycle';
  borders?: readonly { from: string; to: string }[];
  borderDataIncomplete?: true;
}

export function completeBorderData(section: AiPreviewSection) {
  return section.borders !== undefined && !section.borderDataIncomplete;
}

export interface AiImportDay {
  description: string;
  endsAtHotel?: true;
  stops: readonly { name: string; sourceUrl?: string; position: LonLat; id?: string; category?: string }[];
  sections: readonly AiPreviewSection[];
  suggestions?: readonly AiSuggestedPlace[];
}

export function usesUnverifiedIceRoad(days: readonly AiImportDay[]) {
  return days.some(day => day.sections.some(section => section.transportMode === 'car' && usesLowerBestyakhIceRoad(section.geometry)));
}

export interface AiPreviewSnapshot {
  city?: string;
  country?: string;
  center?: LonLat;
  linkedDays?: true;
  avoidBorders?: true;
  originCity?: string;
  overnightBaseUnavailable?: true;
  transportMode?: AiProgramTransport;
  requestedDays?: number;
  durationScope?: AiDurationScope;
  roadTrip?: AiRoadTripPreviewDetails;
  graphVersion: string;
  days: readonly AiImportDay[];
}

interface AiPreviewVersion extends AiPreviewSnapshot {
  versionId: string;
  ownerId: string;
  expiresAt: number;
}

export const maxAiPreviewTokenLength = 200_000;
const maxSnapshotBytes = 2_000_000;
const lifetimeMs = 60 * 60 * 1000;
const encoded = /^[A-Za-z0-9_-]+$/u;

export class AiPreviewVersions {
  constructor(private readonly signingKey: Buffer) {
    if (signingKey.length !== 32) {
      throw new Error('AI preview requires a 32-byte signing key');
    }
  }

  issue(ownerId: string, snapshot: AiPreviewSnapshot) {
    const version: AiPreviewVersion = {
      ...snapshot,
      versionId: randomUUID(),
      ownerId,
      expiresAt: Date.now() + lifetimeMs,
    };
    const data = Buffer.from(JSON.stringify(version));
    if (data.length > maxSnapshotBytes) {
      throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
    }
    const raw = data.toString('base64url');
    const payload = raw.length < maxAiPreviewTokenLength - 44 ? raw : `z-${deflateRawSync(data).toString('base64url')}`;
    const token = `${payload}.${this.sign(payload).toString('base64url')}`;
    if (token.length > maxAiPreviewTokenLength) {
      throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
    }
    return { version_id: version.versionId, version_token: token, expires_at: new Date(version.expiresAt).toISOString() };
  }

  read(token: string, ownerId: string): AiPreviewVersion {
    const [payload, signature, extra] = token.split('.');
    if (token.length > maxAiPreviewTokenLength || extra !== undefined
      || !payload || !signature || !encoded.test(payload) || !encoded.test(signature)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const received = Buffer.from(signature, 'base64url');
    const expected = this.sign(payload);
    if (received.length !== expected.length || received.toString('base64url') !== signature || !timingSafeEqual(received, expected)) {
      throw new BffProblem('INVALID_REQUEST');
    }
    const data = payload.startsWith('z-')
      ? inflateRawSync(Buffer.from(payload.slice(2), 'base64url'), { maxOutputLength: maxSnapshotBytes })
      : Buffer.from(payload, 'base64url');
    const version = JSON.parse(data.toString('utf8')) as AiPreviewVersion;
    if (version.ownerId !== ownerId) {
      throw new BffProblem('NOT_FOUND');
    }
    return version;
  }

  private sign(payload: string): Buffer {
    return createHmac('sha256', this.signingKey).update('tropio-ai-preview-v1.').update(payload).digest();
  }
}
