import type { Ref } from 'vue';
import {
  isCopyBody,
  useDraftCopy,
} from '@fsd/features/copy-travel';
import type { DraftCopyAttempt } from '@fsd/features/copy-travel';
import {
  describeEditorError,
  editorProblemCode,
} from '@fsd/features/edit-route';
import {
  editorApi,
  isResourceId,
} from '@fsd/shared/api';
import type {
  RouteDayCopyInput,
  RouteDayCopyResult,
} from '@fsd/shared/api';

export type RouteDayCopySource = { viewerId: string; dayId: string; routeId: string; tripRevision: string; routeRevision: string | null };
export type RouteDayCopyAttempt = DraftCopyAttempt<RouteDayCopyInput>;
type Options = {
  source(): RouteDayCopySource | null;
  signal(): AbortSignal;
  request<T>(send: (csrf: string) => Promise<T>, signal: AbortSignal): Promise<T>;
  attempts: Ref<Map<string, RouteDayCopyAttempt>>;
  finish(result: RouteDayCopyResult): void;
};

export function useRouteDayCopy(options: Options) {
  return useDraftCopy({
    ...options,
    scope: source => `route-day-copy:${source.viewerId}:${source.dayId}:${source.routeId}`,
    body: (source, includePhotos) => source.routeRevision
      ? { trip_revision_id: source.tripRevision, route_revision_id: source.routeRevision, include_photos: includePhotos }
      : undefined,
    validBody: (body): body is RouteDayCopyInput => isCopyBody(body)
      && 'route_revision_id' in body && isResourceId(body.route_revision_id),
    send: (source, attempt, signal) => options.request(csrf => editorApi.copyRouteDay(
      source.routeId, attempt.body, { csrf, key: attempt.key, signal },
    ), signal),
    issue: error => editorProblemCode(error) === 'ROUTE_GEOMETRY_RESTRICTED'
      ? 'Копию нельзя создать, пока связанная с маршрутом опора недоступна.'
      : describeEditorError(error),
    conflictIssue: 'Исходный маршрут или программа изменились. Обнови маршрут и попробуй снова.',
  });
}
