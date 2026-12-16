import type { components } from '@fsd/shared/api/openapi';

type Schemas = components['schemas'];

export const poiReportReasonLabel: Record<Schemas['PoiReportReason'], string> = {
  inaccurate_details: 'Неточные сведения',
  wrong_position: 'Неверная точка на карте',
  closed_or_missing: 'Место закрыто или не существует',
  content_violation: 'Нарушение в тексте или на фото',
  privacy_disclosure: 'Раскрытие личных данных или приватных координат',
  other: 'Другая причина',
};

export const poiReportTargetLabel: Record<Schemas['PoiReportTarget']['kind'], string> = {
  name: 'Название',
  category: 'Тип места',
  description: 'Описание',
  position: 'Координаты',
  photo: 'Фото',
  place: 'Карточка целиком',
};
