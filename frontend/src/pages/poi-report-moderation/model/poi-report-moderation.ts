import type {
  components,
  operations,
} from '@fsd/shared/api/openapi';
type Schemas = components['schemas'];

export type CaseDetail = Schemas['PoiReportCaseDetail'];
export type CasePage = Schemas['PoiReportCasePage'];
export type CaseState = Schemas['PoiReportState'];
export type Decision = Schemas['DecidePoiReportCase'];
export type Action = Schemas['PoiReportAction'];
export type Evidence = Schemas['ViewPoiReportEvidencePhoto'];
export type Reason = Schemas['PoiReportReason'];
export type Target = Schemas['PoiReportTarget'];
export type QueueQuery = NonNullable<operations['listPoiReportCases']['parameters']['query']>;

export const caseStates = {
  under_review: { label: 'На рассмотрении', tone: 'pending' },
  correction_requested: { label: 'Запрошено исправление', tone: 'warning' },
  resolved: { label: 'Решение принято', tone: 'success' },
  rejected: { label: 'Отклонено', tone: 'muted' },
  closed_without_action: { label: 'Закрыто без меры', tone: 'muted' },
} as const satisfies Record<CaseState, { label: string; tone: string }>;

export const actionLabels = {
  reject: { label: 'Отклонить жалобу', effect: 'Закрывает дело. Публичная карточка остаётся доступной.' },
  close_without_action: { label: 'Закрыть без меры', effect: 'Закрывает дело по текущему состоянию места или фото.' },
  request_correction: { label: 'Запросить исправление', effect: 'Автор увидит, что нужно исправить. Дело останется открытым до подтверждения правки.' },
  hide_photo: { label: 'Скрыть фото', effect: 'Это фото исчезнет из карточки и станет недоступно по прежней ссылке. Остальные фото сохранятся.' },
  withdraw_publication: { label: 'Снять публикацию', effect: 'Карточка и метка исчезнут из публичной выдачи. Поездки с маршрутом, зависящим от места, станут недоступны.' },
} satisfies Record<Action, { label: string; effect: string }>;

export function correctionTarget(item: CaseDetail): Target | undefined {
  return item.reason === 'closed_or_missing' ? { kind: 'description' } : item.materials?.target;
}

export function validBasis(value: string) {
  return Boolean(value.trim()) && [...value].length <= 1000 && !/[\0\uD800-\uDFFF]/u.test(value);
}

export function createDecision(item: CaseDetail, action: Action, basis: string, reason: Reason): Decision | undefined {
  if (!item.available_actions.includes(action) || !validBasis(basis)) {
    return;
  }
  const base = { case_revision_id: item.case_revision_id, report_revision_id: item.report_revision_id, basis: basis.trim() };
  if (action === 'close_without_action') {
    return { ...base, action };
  }
  if (!item.report_revision_id) {
    return;
  }
  const current = { ...base, report_revision_id: item.report_revision_id };
  switch (action) {
    case 'reject':
      return { ...current, action };
    case 'withdraw_publication':
      return { ...current, action, author_reason: reason };
    case 'request_correction': {
      const target = correctionTarget(item);
      return target && {
        ...current,
        action,
        author_reason: reason,
        correction_target: target,
      };
    }
    case 'hide_photo': {
      const target = item.materials?.target;
      return target?.kind === 'photo'
        ? {
            ...current,
            action,
            author_reason: reason,
            media_id: target.media_id,
          }
        : undefined;
    }
  }
}
