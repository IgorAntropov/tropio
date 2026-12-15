interface PoiActivityScope {
  factId: string;
  recipientId: string;
  poiId: string;
  publicEpoch: string;
  occurredAt: string;
}

export type PoiLegacyActivityFact = PoiActivityScope & {
  version: 1;
  kind: 'poi_comment' | 'poi_likes' | 'poi_trip_additions';
  commentId?: string;
  positionRevisionId?: string;
};

export type PoiDigestActivityFact = PoiActivityScope & {
  version: 2;
  actorKeys: readonly string[];
} & ({ kind: 'poi_likes'; positionRevisionId: string } | { kind: 'poi_trip_additions' });

export type PoiActivityFact = PoiLegacyActivityFact | PoiDigestActivityFact;
