import { createHash } from 'node:crypto';
import { BffProblem } from '../http/bff-problem.js';

const organizerSmoothing = { baseHundredths: 400, weight: 5 };
type RatingTotal = { total: number; count: number };

export function organizerRatingRanks(ratings: ReadonlyMap<string, RatingTotal>) {
  const { baseHundredths, weight } = organizerSmoothing;
  const prior = BigInt(baseHundredths) * BigInt(weight);
  const scores = [...ratings].map(([id, { total, count }]) => ({
    id,
    numerator: BigInt(total) * 100n + prior,
    denominator: BigInt(count + weight),
  }));
  const compare = (left: typeof scores[number], right: typeof scores[number]) =>
    Number(right.numerator * left.denominator - left.numerator * right.denominator);
  scores.sort(compare);
  let rank = 0;
  return new Map(scores.map((score, index) => {
    if (index === 0 || compare(scores[index - 1]!, score) !== 0) {
      rank += 1;
    }
    return [score.id, rank];
  }));
}

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('base64url');
}

export function organizerRatingCursor(viewerId: string, kind: 'all' | 'friends', q: string, cursor?: string) {
  const scope = digest([viewerId, kind, q]);
  const parts = cursor === undefined
    ? undefined
    : /^([\w-]{43})\.([\w-]{43})\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(cursor);
  if (cursor !== undefined && parts?.[1] !== scope) {
    throw new BffProblem('INVALID_REQUEST');
  }
  return (owners: string[] | null, ratings: ReadonlyMap<string, RatingTotal>) => {
    const revision = digest([
      organizerSmoothing,
      owners?.toSorted(),
      [...ratings.keys()].sort().map(id => [id, ratings.get(id)]),
    ]);
    if (parts && parts[2] !== revision) {
      throw new BffProblem('FEED_PEOPLE_ORDER_CHANGED');
    }
    return { after: parts?.[3], encode: (id: string) => [scope, revision, id].join('.') };
  };
}
