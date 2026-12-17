import { randomUUID } from 'node:crypto';
import type {
  ArgumentsHost,
  ExceptionFilter,
} from '@nestjs/common';
import {
  Catch,
  HttpException,
} from '@nestjs/common';
import type { NodeResponse } from '@nestjs/platform-node';

const problems = {
  INVALID_REQUEST: [400, 'Invalid request'],
  SESSION_REQUIRED: [401, 'Session required'],
  INVALID_CREDENTIALS: [401, 'Invalid credentials'],
  CSRF_REJECTED: [403, 'Request origin or CSRF token rejected'],
  CONVERSATION_READ_ONLY: [403, 'Conversation is read only'],
  POI_RATING_OWN: [403, 'Place authors cannot rate their own place'],
  NOT_FOUND: [404, 'Not found'],
  IDEMPOTENCY_KEY_REUSED: [409, 'Idempotency key reused'],
  ACCOUNT_DELETION_PREVIEW_STALE: [409, 'Account deletion preview is stale'],
  ACCOUNT_DELETION_SUPPORT_REQUIRED: [409, 'Contact support to delete this account'],
  ACCOUNT_DELETION_IN_PROGRESS: [409, 'Account deletion is in progress'],
  OFFER_UNAVAILABLE: [409, 'Paid departure offer is unavailable'],
  OFFER_VERSION_CHANGED: [409, 'Paid departure offer version changed'],
  ORDER_NOT_PAYABLE: [409, 'Order cannot be paid'],
  SEAT_ALREADY_COMMITTED: [409, 'Seat already booked'],
  SOLD_OUT: [409, 'No seats available'],
  ORGANIZATION_OWNER_IMMUTABLE: [409, 'Organization owner cannot be changed'],
  EQUIPMENT_DETAILS_CONFLICT: [409, 'Equipment with this name has different details'],
  FEED_COMMENT_STATE_CHANGED: [409, 'Feed comment state changed'],
  FEED_ENTRY_STATE_CHANGED: [409, 'Feed entry state changed'],
  FEED_PEOPLE_ORDER_CHANGED: [409, 'Feed people order changed'],
  TRIP_REVIEW_STATE_CHANGED: [409, 'Trip review state changed'],
  TRIP_REVISION_CONFLICT: [409, 'Trip revision conflict'],
  TRIP_DEPARTURE_DATES_CONFLICT: [409, 'Trip departure dates conflict'],
  TRIP_COMPLETION_VERSION_CONFLICT: [409, 'Trip completion version conflict'],
  TRIP_FAVORITE_OWN: [409, 'Organizers cannot save their own trip'],
  TRIP_APPLICATION_UNAVAILABLE: [409, 'Participation requests are closed for this user or trip'],
  TRIP_INVITATION_ADMISSION_CHANGED: [409, 'Trip admission mode has changed'],
  TRIP_INVITATION_ALREADY_ANSWERED: [409, 'Invitation already answered'],
  TRIP_INVITATION_CANDIDATE_CHANGED: [409, 'Invitation candidate changed'],
  TRIP_INVITATION_ENROLLMENT_CLOSED: [409, 'Trip enrollment is closed'],
  TRIP_INVITATION_FULL: [409, 'Trip has no available seats'],
  TRIP_INVITATION_PARTICIPATION_EXISTS: [409, 'Trip participation already exists'],
  TRIP_INVITATION_RECIPIENT_UNAVAILABLE: [409, 'Invitation recipient is unavailable'],
  FRIEND_REQUEST_ALREADY_HANDLED: [409, 'Friend request already handled'],
  PUSH_SUBSCRIPTION_CONFLICT: [409, 'Push subscription conflict'],
  ROUTE_REVISION_CONFLICT: [409, 'Route revision conflict'],
  COPY_RESULT_RESTRICTED: [409, 'Copy result is restricted'],
  ROUTE_IMPORT_NOT_EMPTY: [409, 'Route import requires an empty draft'],
  AI_PREVIEW_STALE: [409, 'AI preview is stale'],
  POI_REVISION_CONFLICT: [409, 'POI revision conflict'],
  POI_RATING_CONTEXT_CHANGED: [409, 'Place rating context changed'],
  POI_RATING_STATE_CHANGED: [409, 'Place rating state changed'],
  POI_SAVE_COLLECTIONS_CHANGED: [409, 'Bookmark removal confirmation required'],
  POI_DUPLICATE_CONFIRMATION_REQUIRED: [409, 'POI duplicate confirmation required'],
  POI_DUPLICATE_CASE_CONFLICT: [409, 'POI duplicate case conflict'],
  POI_REPORT_CASE_CONFLICT: [409, 'POI report case conflict'],
  POI_MERGED: [409, 'POI is a merged duplicate'],
  POI_REPLACEMENT_PREVIEW_CHANGED: [409, 'POI replacement preview changed'],
  POI_REPLACEMENT_CONFLICT: [409, 'POI replacement conflict'],
  INVALID_PUBLICATION_MANIFEST: [422, 'Invalid publication manifest'],
  ROUTE_NOT_READY: [422, 'Route is not ready'],
  POI_PUBLICATION_RESTRICTED: [422, 'Publication is restricted'],
  PUBLICATION_PRECONDITION_FAILED: [422, 'Publication precondition failed'],
  PUBLICATION_CANCELLED: [409, 'Publication cancelled'],
  INVALID_TRIP_DATES: [422, 'Invalid trip dates'],
  INVALID_ROUTE_TOPOLOGY: [422, 'Invalid route topology'],
  INVALID_SPLIT_POSITION: [422, 'Invalid split position'],
  INVALID_ROUTE_MERGE: [422, 'Invalid route merge'],
  ROUTE_MERGE_POINT_HAS_DATA: [422, 'Route merge point has data'],
  INVALID_ROUTE_REORDER: [422, 'Invalid route reorder'],
  INVALID_ROUTE_GAP: [422, 'Invalid route gap'],
  ROUTE_HAS_GAPS: [422, 'Route has gaps'],
  ROUTE_GAP_CONNECTION_UNAVAILABLE: [422, 'Route gap connection is unavailable'],
  ROUTE_REORDER_CONNECTION_UNAVAILABLE: [422, 'Route reorder connection is unavailable'],
  ROUTE_REORDER_PREVIEW_CHANGED: [422, 'Route reorder preview geometry changed'],
  ROUTE_GEOMETRY_RESTRICTED: [422, 'Route geometry is restricted'],
  ROUTE_BUILD_UNAVAILABLE: [422, 'Route build unavailable'],
  AI_DESTINATION_NOT_FOUND: [422, 'Destination not found'],
  AI_DESTINATION_AMBIGUOUS: [422, 'Destination is ambiguous'],
  AI_TRIP_DURATION_TOO_SHORT: [422, 'The trip duration is too short for the transfer and destination program'],
  AI_ROAD_TRIP_PREVIEW_ONLY: [422, 'This road trip preview cannot be imported'],
  AI_ROAD_TRIP_FERRY_UNAVAILABLE: [422, 'Neither a verified ferry route nor an alternative road route is available'],
  SNAP_CONFIRMATION_REQUIRED: [422, 'Snap confirmation required'],
  POI_SCOPE_RESTRICTED: [422, 'POI scope restricted'],
  INVALID_POI_CATEGORY: [422, 'Invalid POI category'],
  INVALID_AUTH_TOKEN: [422, 'Invalid authentication token'],
  AVATAR_UNAVAILABLE: [422, 'Avatar is unavailable'],
  RATE_LIMITED: [429, 'Too many requests'],
  DEPENDENCY_UNAVAILABLE: [503, 'Dependency unavailable'],
} as const;

export type ProblemCode = keyof typeof problems;

export class BffProblem extends Error {
  constructor(
    readonly code: ProblemCode,
    readonly details?: {
      retryAfter?: number;
      currentTripRevisionId?: string;
      currentRouteRevisionId?: string | null;
      currentPoiRevisionId?: string;
      collectionCount?: number;
      removalConfirmation?: string;
      primaryPoiId?: string;
      blockedDayNumber?: number;
      routeConnection?: {
        start_point_id: string;
        end_point_id: string;
        reason: 'coincident_points' | 'snap_required' | 'unavailable';
      };
      destinationOptions?: readonly string[];
    },
  ) {
    super(code);
  }
}

function normalizeProblem(exception: unknown): BffProblem {
  if (exception instanceof BffProblem) {
    return exception;
  }

  const status = exception instanceof HttpException ? exception.getStatus() : undefined;
  if (status === 404) {
    return new BffProblem('NOT_FOUND');
  }
  if (status && status >= 400 && status < 500) {
    return new BffProblem('INVALID_REQUEST');
  }

  return new BffProblem('DEPENDENCY_UNAVAILABLE');
}

@Catch()
export class BffProblemFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<NodeResponse>();
    if (response.headersSent) {
      return;
    }

    const { code, details } = normalizeProblem(exception);
    const [status, title] = problems[code];
    const requestId = String(response.getHeader('x-request-id') ?? randomUUID());
    response.setHeader('x-request-id', requestId);
    response.setHeader('content-type', 'application/problem+json');
    if (response.getHeader('cache-control') !== 'private, no-store') {
      response.setHeader('cache-control', 'no-store');
    }
    if (details?.retryAfter !== undefined) {
      response.setHeader('retry-after', details.retryAfter);
    }

    response.status(status).json({
      type: `urn:tropio:problem:${code.toLowerCase()}`,
      title,
      status,
      code,
      request_id: requestId,
      ...(code === 'TRIP_REVISION_CONFLICT' && details?.currentTripRevisionId
        ? { current_trip_revision_id: details.currentTripRevisionId }
        : {}),
      ...(code === 'ROUTE_REVISION_CONFLICT' && details?.currentRouteRevisionId
        ? { current_route_revision_id: details.currentRouteRevisionId }
        : {}),
      ...(code === 'POI_REVISION_CONFLICT' && details?.currentPoiRevisionId
        ? { current_poi_revision_id: details.currentPoiRevisionId }
        : {}),
      ...(code === 'POI_SAVE_COLLECTIONS_CHANGED' && details?.collectionCount !== undefined && details.removalConfirmation !== undefined
        ? { collection_count: details.collectionCount, removal_confirmation: details.removalConfirmation }
        : {}),
      ...(code === 'POI_MERGED' && details?.primaryPoiId
        ? { primary_poi_id: details.primaryPoiId }
        : {}),
      ...((code === 'ROUTE_GEOMETRY_RESTRICTED' || code === 'COPY_RESULT_RESTRICTED') && details?.blockedDayNumber !== undefined
        ? { blocked_day_number: details.blockedDayNumber }
        : {}),
      ...((code === 'ROUTE_REORDER_CONNECTION_UNAVAILABLE' || code === 'ROUTE_GAP_CONNECTION_UNAVAILABLE' || code === 'DEPENDENCY_UNAVAILABLE')
        && details?.routeConnection
        ? { route_connection: details.routeConnection }
        : {}),
      ...(code === 'AI_DESTINATION_AMBIGUOUS' && details?.destinationOptions
        ? { destination_options: details.destinationOptions }
        : {}),
    });
  }
}
