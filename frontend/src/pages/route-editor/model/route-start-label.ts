import type { RoutePoint } from '@fsd/shared/api';

const dateFormat = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeZone: 'UTC' });

export function routeStartLabel(point: RoutePoint | undefined, label: string, dayDate?: string | null) {
  if (!point) {
    return 'Место сбора не задано';
  }
  const schedule = point.schedule;
  if (!schedule) {
    return `${label} · без точного времени`;
  }
  const date = schedule.local_date ?? dayDate;
  const dateLabel = date ? `${dateFormat.format(new Date(date))}, ` : '';
  return `${label} · ${dateLabel}${schedule.local_time.slice(0, 5)}`;
}
