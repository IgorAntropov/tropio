export const poiAuthorSubscriptionAnchor = 'poi-author-subscription';
export const poiAuthorSubscriptionsPath = '/pois/manage?section=subscriptions';

const authorSubscriptionTarget = new RegExp(
  `^/(?:pois|organizers)/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}#${poiAuthorSubscriptionAnchor}$`,
  'i',
);

export function poiAuthorSubscriptionReturnPath(value: unknown): string | undefined {
  if (typeof value === 'string' && authorSubscriptionTarget.test(value)) {
    return value;
  }
}
