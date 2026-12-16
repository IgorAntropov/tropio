import {
  identityApi,
  identityRequest,
} from '@fsd/shared/api/identity';
import type { components } from '@fsd/shared/api/openapi';
import {
  poiReportReasonLabel,
  poiReportTargetLabel,
} from '@fsd/shared/i18n/poi-report-labels';

type Schemas = components['schemas'];

export type PoiReportStatus = Schemas['PoiReportStatus'];
export type PoiReportTarget = Schemas['PoiReportTarget'];
export type FilingReason = Schemas['PoiReportReason'] | 'duplicate';
export type CreatePoiReport = Schemas['CreatePoiReport'];
type TargetOption = { value: string; label: string; target: PoiReportTarget };

const targetLabels = {
  ...poiReportTargetLabel,
  description: 'Описание, часы или условия доступа',
  position: 'Точка на карте',
} as const;

const reasonLabels = {
  ...poiReportReasonLabel,
  duplicate: 'Дубликат другого места',
} satisfies Record<FilingReason, string>;

const targetKinds = {
  inaccurate_details: ['name', 'category', 'description'],
  wrong_position: ['position'],
  closed_or_missing: ['place'],
  content_violation: ['description', 'name', 'photo'],
  privacy_disclosure: ['description', 'name', 'position', 'photo'],
  other: ['place', 'name', 'category', 'description', 'position', 'photo'],
} as const satisfies Record<Schemas['PoiReportReason'], readonly PoiReportTarget['kind'][]>;

const reasonOptions = Object.entries(reasonLabels).map(([value, label]) => ({ value, label }));

export function reportReasonOptions(fixedPhoto: boolean) {
  return fixedPhoto
    ? reasonOptions.filter(({ value }) => value === 'content_violation' || value === 'privacy_disclosure' || value === 'other')
    : reasonOptions;
}

export function reportTargetOptions(reason: FilingReason | undefined, photos: readonly { media_id: string }[], fixedPhoto?: string): TargetOption[] {
  if (!reason || reason === 'duplicate') {
    return [];
  }
  const kinds: readonly PoiReportTarget['kind'][] = targetKinds[reason];
  return kinds.flatMap<TargetOption>((kind) => {
    if (kind === 'photo') {
      return photos.flatMap(({ media_id }, index) => fixedPhoto && fixedPhoto !== media_id
        ? []
        : [{ value: media_id, label: `Фото ${index + 1}`, target: { kind, media_id } satisfies PoiReportTarget }]);
    }
    return fixedPhoto ? [] : [{ value: kind, label: targetLabels[kind], target: { kind } satisfies PoiReportTarget }];
  });
}

export function validateReportDetails(details: string, required: boolean) {
  if (required && !details.trim()) {
    return 'Добавь пояснение';
  }
  if ([...details].length > 1000) {
    return 'Умести пояснение в 1000 символов';
  }
  if (details.includes(String.fromCharCode(0)) || /[\uD800-\uDFFF]/u.test(details)) {
    return 'Удали недопустимые символы';
  }
  return '';
}

export async function filePoiReport(id: string, body: CreatePoiReport, key: string, signal: AbortSignal) {
  const request = AbortSignal.any([signal, AbortSignal.timeout(20_000)]);
  const { csrf_token: csrf } = await identityApi.me(request);
  return identityRequest<Schemas['PoiReportReceipt']>(`/pois/${encodeURIComponent(id)}/reports`, {
    method: 'POST',
    csrf,
    key,
    signal: request,
    body,
  });
}

export function getPoiReport(id: string, signal: AbortSignal) {
  return identityRequest<PoiReportStatus>(`/poi-reports/${encodeURIComponent(id)}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  });
}
