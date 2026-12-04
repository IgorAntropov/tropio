type SeatReservationPayload = {
  reservation_id: string;
  order_id: string;
  trip_id: string;
  organization_id: string;
  buyer_user_id: string;
};

type SeatReservationEvent = {
  event_type: 'seat.reservation.confirmed';
  event_id: string;
  occurred_at: string;
};

export type SeatReservationConfirmed = SeatReservationEvent & (
  | { event_version: 1; payload: SeatReservationPayload }
  | { event_version: 2; payload: SeatReservationPayload & { publication_id: string; offer_revision_id: string } }
);

export type PaidParticipationResult
  = | { status: 'confirmed'; participant_id: string }
    | { status: 'needs_reconciliation'; reason: 'TRIP_UNAVAILABLE' | 'PARTICIPATION_EXISTS' | 'EVENT_CONFLICT' };

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const commonFields = ['reservation_id', 'order_id', 'trip_id', 'organization_id', 'buyer_user_id'];

function invalidEvent(): never {
  throw new TypeError('Invalid seat.reservation.confirmed event');
}

function record(input: unknown, fields: string[]): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    invalidEvent();
  }
  if (Object.keys(input).length !== fields.length || fields.some(field => !Object.hasOwn(input, field))) {
    invalidEvent();
  }
  return input as Record<string, unknown>;
}

function uuid(input: unknown): string {
  if (typeof input !== 'string' || !uuidPattern.test(input)) {
    invalidEvent();
  }
  return input.toLowerCase();
}

export function parseSeatReservationConfirmed(input: unknown): SeatReservationConfirmed {
  const event = record(input, ['event_type', 'event_version', 'event_id', 'occurred_at', 'payload']);
  const { event_type, event_version, occurred_at } = event;
  if (event_type !== 'seat.reservation.confirmed' || (event_version !== 1 && event_version !== 2)
    || typeof occurred_at !== 'string' || !timestampPattern.test(occurred_at) || !Number.isFinite(Date.parse(occurred_at))) {
    invalidEvent();
  }
  const payload = record(event.payload, event_version === 2 ? [...commonFields, 'publication_id', 'offer_revision_id'] : commonFields);
  const event_id = uuid(event.event_id);
  const identifiers = {
    reservation_id: uuid(payload.reservation_id),
    order_id: uuid(payload.order_id),
    trip_id: uuid(payload.trip_id),
    organization_id: uuid(payload.organization_id),
    buyer_user_id: uuid(payload.buyer_user_id),
  };
  if (event_version === 2) {
    return {
      event_type,
      event_version,
      event_id,
      occurred_at,
      payload: { ...identifiers, publication_id: uuid(payload.publication_id), offer_revision_id: uuid(payload.offer_revision_id) },
    };
  }
  return {
    event_type,
    event_version,
    event_id,
    occurred_at,
    payload: identifiers,
  };
}
