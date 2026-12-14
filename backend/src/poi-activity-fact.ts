export interface PoiActivityFact {
  id: string;
  kind: 'poi_comment' | 'poi_likes' | 'poi_trip_additions';
  recipientId: string;
  poiId: string;
  publicEpoch: string;
  occurredAt: string;
  commentId?: string;
  positionRevisionId?: string;
}
