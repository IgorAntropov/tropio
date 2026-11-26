import {
  adminAccessProblem,
  ownerSessionHeaders,
} from '#shared/utils/admin-access';
import { handbookContentTypes } from '../../../utils/handbook-files';

function handbookError(event: Parameters<typeof send>[0], status: number) {
  const { statusCode, statusMessage } = adminAccessProblem(status);
  setResponseStatus(event, statusCode, statusMessage);
  return send(event, statusMessage, 'text/plain; charset=utf-8');
}

export default defineEventHandler(async (event) => {
  setResponseHeaders(event, {
    'cache-control': 'private, no-store',
    'cross-origin-resource-policy': 'same-origin',
    'referrer-policy': 'no-referrer',
    'vary': 'Cookie',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'x-robots-tag': 'noindex, nofollow',
  });

  const file = getRouterParam(event, 'asset') ?? '';
  const type = handbookContentTypes.get(file);
  const headers = ownerSessionHeaders(getCookie(event, 'tropio_owner'));
  const method = getMethod(event);
  if (useRuntimeConfig(event).public.siteMode === 'landing' || !type
    || !headers || (method !== 'GET' && method !== 'HEAD')) {
    return handbookError(event, 404);
  }

  const status = await event.fetch('/api/v1/admin/access', {
    headers,
    method: 'GET',
  }).then(response => response.status).catch(() => 503);
  if (status !== 204) {
    return handbookError(event, status);
  }

  const content = await useStorage('assets:server').getItemRaw<Buffer>(`handbook:${file}`).catch(() => null);
  if (content === null) {
    return handbookError(event, 503);
  }
  return send(event, content, type);
});
