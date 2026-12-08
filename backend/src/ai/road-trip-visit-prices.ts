import type { PlaceIdentity } from './ai-place-details.js';
import type { PlaceOpenData } from './place-open-data.js';

type Currency = 'RUB' | 'USD' | 'EUR';

export type RoadTripVisitPrice = {
  amount: number;
  currency?: Currency;
  source_url: string;
  checked_at: string;
};

const admissionTimeoutMs = 4_000;
const perPersonCharge = /^(0|[1-9]\d{0,11})(?:\.(\d{1,2}))? (RUB|USD|EUR) *\/ *(?:1 )?person$/u;

function admissionPrice({ fee, charge }: { fee: unknown; charge: unknown }): Pick<RoadTripVisitPrice, 'amount' | 'currency'> | undefined {
  if (fee === 'no' && charge === undefined) {
    return { amount: 0 };
  }
  if ((fee !== undefined && fee !== 'yes') || typeof charge !== 'string') {
    return;
  }
  const parsed = perPersonCharge.exec(charge.trim());
  if (parsed) {
    const minor = Number(parsed[1]) * 100 + Number((parsed[2] ?? '').padEnd(2, '0'));
    if (minor > 0) {
      return { amount: minor / 100, currency: parsed[3] as Currency };
    }
  }
}

export function createRoadTripVisitPriceReader(osm: Pick<PlaceOpenData, 'tags'>) {
  return async (places: readonly PlaceIdentity[], clientSignal: AbortSignal): Promise<readonly (RoadTripVisitPrice | undefined)[]> => {
    clientSignal.throwIfAborted();
    if (!places.length) {
      return [];
    }
    const signal = AbortSignal.any([clientSignal, AbortSignal.timeout(admissionTimeoutMs)]);
    const tags = await osm.tags(places, signal).catch(() => undefined);
    clientSignal.throwIfAborted();
    return places.map((place, index) => {
      const tag = tags?.[index];
      const price = tag?.admission && admissionPrice(tag.admission);
      if (price && tag.sourceUrl === place.sourceUrl) {
        return { ...price, source_url: tag.sourceUrl, checked_at: new Date(tag.checkedAt).toISOString() };
      }
    });
  };
}
