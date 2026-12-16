import { createHash } from 'node:crypto';
import type { PoiRow } from './poi-data.js';
import type {
  ReportReason,
  ReportTarget,
} from './poi-reports.input.js';

export function fingerprint(input: unknown) {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex');
}

function targetValue(row: PoiRow, reason: ReportReason, target: ReportTarget) {
  switch (target.kind) {
    case 'photo':
      return row.media.find(item => item.media_id === target.media_id)?.media_id;
    case 'name':
      return row.name;
    case 'description':
      return row.description;
    case 'category':
      return row.category_id;
    case 'position':
      return [row.position.lon, row.position.lat];
    case 'place':
      return reason === 'closed_or_missing'
        ? row.description
        : [row.name, row.description, row.category_id, row.position.lon, row.position.lat, row.media.map(item => item.media_id).sort()];
  }
}

export function subjectFingerprint(row: PoiRow | undefined, reason: ReportReason, target: ReportTarget) {
  if (!row) {
    return undefined;
  }
  const value = targetValue(row, reason, target);
  return value === undefined ? undefined : fingerprint([row.poi_id, reason, target.kind, value]);
}
