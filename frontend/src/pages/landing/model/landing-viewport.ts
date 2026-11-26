export const compactLandingViewport = '(max-width: 699px), (pointer: coarse) and (max-height: 599px)';

export function isLandingPhone(userAgent?: string, mobileHint?: string): boolean {
  if (mobileHint === '?1') {
    return true;
  }
  return /\b(?:iPhone|iPod)\b|\bAndroid\b.*\bMobile\b/i.test(userAgent ?? '');
}
