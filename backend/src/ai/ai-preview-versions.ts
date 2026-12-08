import {
  createHmac,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import {
  brotliCompressSync,
  brotliDecompressSync,
  deflateRawSync,
  inflateRawSync,
  constants as zlibConstants,
} from 'node:zlib';
import type {
  GeoLine,
  LonLat,
} from '../geo/providers/index.js';
import { usesLowerBestyakhIceRoad } from '../geo/providers/valhalla.js';
import type { VehicleFerry } from '../geo/routes/vehicle-ferry.js';
import { BffProblem } from '../http/bff-problem.js';
import type {
  AiDurationScope,
  AiProgramTransport,
} from './ai-program-options.js';
import type { AiSuggestedPlace } from './preview-providers.js';
import type { AiRoadTripPreviewDetails } from './ai-road-trip-planner.js';
import type { RoadTripStop } from './road-trip-context.js';
import {
  packPreviewGeometry,
  unpackPreviewGeometry,
} from './preview-geometry-codec.js';

export interface AiPreviewSection {
  geometry: GeoLine;
  distance_m: number;
  duration_s: number;
  transportMode?: 'car' | 'bicycle' | 'ferry';
  ferry?: VehicleFerry;
  borders?: readonly { from: string; to: string }[];
  borderDataIncomplete?: true;
  toll?: boolean;
}

export function completeBorderData(section: AiPreviewSection) {
  return section.borders !== undefined && !section.borderDataIncomplete;
}

export interface AiImportDay {
  description: string;
  endsAtHotel?: true;
  localDate?: string;
  ferryWaitSeconds?: number;
  stops: readonly { name: string; sourceUrl?: string; position: LonLat; id?: string; category?: string; visitMinutes?: number; terminalId?: string }[];
  sections: readonly AiPreviewSection[];
  suggestions?: readonly AiSuggestedPlace[];
}

export function usesUnverifiedIceRoad(days: readonly AiImportDay[]) {
  return days.some(day => day.sections.some(section => section.transportMode === 'car' && usesLowerBestyakhIceRoad(section.geometry)));
}

export function earliestFerryDeadline(days: readonly AiImportDay[]) {
  const expiries = days.flatMap(day => day.sections.flatMap(section => section.ferry ? [Date.parse(section.ferry.validUntil)] : []));
  return expiries.length ? Math.min(...expiries) : undefined;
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
  roadTripOfferContextToken?: string;
  roadTripExpenseContextDigest?: string;
  verifiedRoadTripStops?: readonly RoadTripStop[];
  graphVersion: string;
  days: readonly AiImportDay[];
}

interface AiPreviewVersion extends AiPreviewSnapshot {
  versionId: string;
  ownerId: string;
  expiresAt: number;
}

type SectionWithPackedGeometry = Omit<AiPreviewSection, 'geometry'> & { geometry: GeoLine | string };
type DayWithPackedGeometry = Omit<AiImportDay, 'sections'> & { sections: readonly SectionWithPackedGeometry[] };
type PreviewWithPackedGeometry = Omit<AiPreviewVersion, 'days'> & { days: readonly DayWithPackedGeometry[] };

export const maxAiPreviewTokenLength = 500_000;
const maxPayloadLength = maxAiPreviewTokenLength - 44;
const legacyPayloadLength = 200_000 - 44;
const maxSnapshotBytes = 2_000_000;
const maxSnapshotPoints = Math.floor(maxSnapshotBytes / '[0,0],'.length);
const packedPrefix = 'g-';
const lifetimeMs = 60 * 60 * 1000;
const encoded = /^[A-Za-z0-9_-]+$/u;

function packVersion(version: AiPreviewVersion) {
  const packed: PreviewWithPackedGeometry = {
    ...version,
    days: version.days.map(day => ({
      ...day,
      sections: day.sections.map(section => ({ ...section, geometry: packPreviewGeometry(section.geometry) })),
    })),
  };
  const data = Buffer.from(JSON.stringify(packed));
  if (data.length > maxSnapshotBytes) {
    return;
  }
  return packedPrefix + brotliCompressSync(data, {
    params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 7 },
  }).toString('base64url');
}

function unpackVersion(packed: PreviewWithPackedGeometry): AiPreviewVersion {
  let remainingPoints = maxSnapshotPoints;
  const version: AiPreviewVersion = {
    ...packed,
    days: packed.days.map(day => ({
      ...day,
      sections: day.sections.map((section) => {
        const geometry = typeof section.geometry === 'string'
          ? unpackPreviewGeometry(section.geometry, remainingPoints)
          : section.geometry;
        remainingPoints -= geometry.length;
        if (remainingPoints < 0) {
          throw new BffProblem('INVALID_REQUEST');
        }
        return { ...section, geometry };
      }),
    })),
  };
  if (Buffer.byteLength(JSON.stringify(version)) > maxSnapshotBytes) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return version;
}

export class AiPreviewVersions {
  constructor(private readonly signingKey: Buffer) {
    if (signingKey.length !== 32) {
      throw new Error('AI preview requires a 32-byte signing key');
    }
  }

  issue(ownerId: string, snapshot: AiPreviewSnapshot) {
    const now = Date.now();
    const expiresAt = Math.min(now + lifetimeMs, earliestFerryDeadline(snapshot.days) ?? Infinity);
    if (!(expiresAt > now)) {
      throw new BffProblem('AI_PREVIEW_STALE');
    }
    const version: AiPreviewVersion = {
      ...snapshot,
      versionId: randomUUID(),
      ownerId,
      expiresAt,
    };
    const data = Buffer.from(JSON.stringify(version));
    if (data.length > maxSnapshotBytes) {
      throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
    }
    const raw = data.toString('base64url');
    const compressed = raw.length <= legacyPayloadLength ? raw : `z-${deflateRawSync(data).toString('base64url')}`;
    const packed = compressed.length > legacyPayloadLength ? packVersion(version) : undefined;
    const payload = packed && packed.length < compressed.length ? packed : compressed;
    if (payload.length > maxPayloadLength) {
      throw new BffProblem('ROUTE_BUILD_UNAVAILABLE');
    }
    const token = `${payload}.${this.sign(payload).toString('base64url')}`;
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
    if (payload.startsWith(packedPrefix)) {
      const packedData = brotliDecompressSync(Buffer.from(payload.slice(packedPrefix.length), 'base64url'), { maxOutputLength: maxSnapshotBytes });
      const packed = JSON.parse(packedData.toString('utf8')) as PreviewWithPackedGeometry;
      if (packed.ownerId !== ownerId) {
        throw new BffProblem('NOT_FOUND');
      }
      return unpackVersion(packed);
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
