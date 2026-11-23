export function adminImage(base: string, filename: string) {
  if (filename.startsWith('avatar_')) {
    return `${base}/avatars/${filename}`;
  }
  if (filename === 'mountains.webp') {
    return `${base}/landing/mountains.webp`;
  }
  if (filename === 'default-cover.webp') {
    return `${base}/default-trip-cover.webp`;
  }
  return `${base}/landing/places/${filename}`;
}
