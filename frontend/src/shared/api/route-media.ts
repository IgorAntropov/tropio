import { EditorResponseError } from './editor';
import {
  identityRequest,
  IdentityResponseError,
} from './identity';
import type { operations } from './openapi';
import { isResourceId } from './resource-id';
import { browserSession } from './session-store';

type List = operations['listRouteMedia']['responses'][200]['content']['application/json'];
type Upload = operations['addRouteMedia']['requestBody']['content']['application/json'];
type Added = operations['addRouteMedia']['responses'][201]['content']['application/json'];
export type RouteMediaItem = List['items'][number];

function mediaPath(routeId: string) {
  return '/routes/' + encodeURIComponent(routeId) + '/media';
}

export const routeMediaApi = {
  list(routeId: string, revisionId: string, signal: AbortSignal) {
    return identityRequest<List>(mediaPath(routeId) + '?' + new URLSearchParams({ route_revision_id: revisionId }), { signal });
  },
  async add(routeId: string, body: Upload, { csrf, key, signal }: { csrf: string; key: string; signal: AbortSignal }) {
    const session = browserSession?.revision();
    try {
      const result = await identityRequest<Added>(mediaPath(routeId), {
        method: 'POST',
        body,
        csrf,
        key,
        signal,
      });
      signal.throwIfAborted();
      if (browserSession?.revision() !== session) {
        throw new DOMException('Session changed', 'AbortError');
      }
      if (result?.route_id !== routeId || !isResourceId(result.route_revision_id)
        || result.route_revision_id === body.route_revision_id || !isResourceId(result.media_id)) {
        throw new EditorResponseError(503, { code: 'DEPENDENCY_UNAVAILABLE' });
      }
      return result;
    }
    catch (error) {
      if (error instanceof IdentityResponseError) {
        throw new EditorResponseError(error.status, { code: error.code });
      }
      if (error instanceof SyntaxError) {
        throw new EditorResponseError(503, { code: 'DEPENDENCY_UNAVAILABLE' });
      }
      throw error;
    }
  },
};
