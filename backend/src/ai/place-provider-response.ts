import {
  record,
  responseJson,
} from './preview-providers.js';

export async function readPlaceJson(fetcher: typeof fetch, url: URL, init: RequestInit) {
  const response = await fetcher(url, {
    ...init,
    redirect: 'error',
    headers: {
      'Accept': 'application/json',
      'User-Agent': 'Trulala-Places/1.0 (+https://tru-la-la.ru)',
    },
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  return record(await responseJson(response, 256_000));
}

export function placeText(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string' || /[<>\p{Cc}]/u.test(value.replace(/\r?\n/gu, ''))) {
    return undefined;
  }
  const text = value.normalize('NFC').trim();
  return text && text.length <= limit ? text : undefined;
}

export function placeName(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
}
