import type { Ref } from 'vue';
import {
  isCopyBody,
  useDraftCopy,
} from '@fsd/features/copy-travel';
import type { DraftCopyAttempt } from '@fsd/features/copy-travel';
import { describeEditorError } from '@fsd/features/edit-route';
import {
  editorApi,
  EditorResponseError,
} from '@fsd/shared/api';
import type {
  TripDraftCopyInput,
  TripDraftCopyResult,
} from '@fsd/shared/api';

export type TripDraftCopySource = { viewerId: string; tripId: string; tripRevision: string };
export type TripDraftCopyAttempt = DraftCopyAttempt<TripDraftCopyInput>;
type Options = {
  source(): TripDraftCopySource | null;
  signal(): AbortSignal;
  request<T>(viewerId: string, send: (csrf: string) => Promise<T>, signal: AbortSignal): Promise<T>;
  attempts: Ref<Map<string, TripDraftCopyAttempt>>;
  finish(result: TripDraftCopyResult): void;
};

function copyIssue(error: unknown) {
  if (error instanceof EditorResponseError && error.code === 'ROUTE_GEOMETRY_RESTRICTED') {
    const day = error.blockedDayNumber;
    return day
      ? `День ${day} содержит недоступную опору маршрута. Копия поездки не создана.`
      : 'В программе есть недоступная опора маршрута. Копия поездки не создана.';
  }
  return describeEditorError(error);
}

export function useTripDraftCopy(options: Options) {
  return useDraftCopy({
    ...options,
    scope: source => `trip-draft-copy:${source.viewerId}:${source.tripId}`,
    body: (source, includePhotos) => ({ trip_revision_id: source.tripRevision, include_photos: includePhotos }),
    validBody: isCopyBody,
    send: (source, attempt, signal) => options.request(source.viewerId, csrf => editorApi.copyTripDraft(
      source.tripId, attempt.body, { csrf, key: attempt.key, signal },
    ), signal),
    issue: copyIssue,
    conflictIssue: 'Исходная поездка изменилась. Обнови программу и попробуй снова.',
  });
}
