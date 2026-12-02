export type EmojiEntry = {
  emoji: string;
  name: string;
  search: string;
};

type EmojiCatalogRows = readonly [string, readonly [string, string, string][]][];

export const recentStorageKey = 'tropio.chat.recent-emojis';
const recentLimit = 24;

function normalized(value: string) {
  return value.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').replace(/[\uFE0E\uFE0F]/g, '');
}

export function buildEmojiCatalog(rows: EmojiCatalogRows) {
  const groups = rows.map(([id, entries]) => ({
    id,
    items: entries.map(([emoji, name, keywords]) => ({
      emoji,
      name,
      search: normalized(`${emoji} ${name} ${keywords}`),
    })),
  }));
  const items = groups.flatMap(group => group.items);
  return { groups, items, byEmoji: new Map(items.map(item => [item.emoji, item])) };
}

export function findEmojis(entries: readonly EmojiEntry[], query: string) {
  const words = normalized(query).trim().split(/\s+/).filter(Boolean);
  return words.length ? entries.filter(entry => words.every(word => entry.search.includes(word))) : entries;
}

export function rememberRecentEmoji(emoji: string, previous: readonly string[]) {
  return [emoji, ...previous.filter(item => item !== emoji)].slice(0, recentLimit);
}

export function parseRecentEmojis(raw: string | null, known: ReadonlyMap<string, EmojiEntry>) {
  try {
    const parsed: unknown = JSON.parse(raw ?? '[]');
    if (Array.isArray(parsed)) {
      const valid = parsed.filter((item: unknown): item is string => typeof item === 'string' && known.has(item));
      return [...new Set(valid)].slice(0, recentLimit);
    }
  }
  catch {
    return [];
  }
  return [];
}

let catalogRequest: Promise<ReturnType<typeof buildEmojiCatalog>> | undefined;

export function loadEmojiCatalog() {
  return catalogRequest ??= import('./emoji-catalog.json').then(
    ({ default: rows }) => buildEmojiCatalog(rows as unknown as EmojiCatalogRows),
    (error: unknown) => {
      catalogRequest = undefined;
      throw error;
    },
  );
}
