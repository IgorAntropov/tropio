import type { Position } from '@fsd/shared/api';
import type { PoiPublication } from '@fsd/shared/api/poi-publications';

function coordinateValue(text: string, limit: number) {
  const clean = text.trim().replace(',', '.');
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/u.test(clean)) {
    return;
  }
  const value = Number(clean);
  if (Number.isFinite(value) && Math.abs(value) <= limit) {
    return value;
  }
}

export function parsePoiPosition(latitude: string, longitude: string): Position | undefined {
  const lat = coordinateValue(latitude, 90);
  const lon = coordinateValue(longitude, 180);
  return lat === undefined || lon === undefined ? undefined : { lat, lon };
}

export function positionChanged(position: Position, published?: Position) {
  return !!published && (position.lon !== published.lon || position.lat !== published.lat);
}

export function publicationStatus(row: PoiPublication) {
  switch (row.state) {
    case 'published': return { text: 'Опубликовано', tone: 'success' } as const;
    case 'pending': return { text: row.has_publication ? 'Правки на проверке' : 'На проверке', tone: 'pending' } as const;
    case 'rejected': return { text: row.has_publication ? 'Правки отклонены' : 'Отклонено', tone: 'warning' } as const;
    default: return { text: row.has_publication ? 'Черновик правок' : 'Черновик', tone: 'muted' } as const;
  }
}
