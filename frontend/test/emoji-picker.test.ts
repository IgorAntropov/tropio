import {
  describe,
  expect,
  it,
} from 'vitest';
import catalogRows from '../src/shared/ui/emoji/emoji-catalog.json';
import {
  buildEmojiCatalog,
  findEmojis,
  parseRecentEmojis,
  rememberRecentEmoji,
} from '../src/shared/ui/emoji/catalog';

const catalog = buildEmojiCatalog(catalogRows as Parameters<typeof buildEmojiCatalog>[0]);

function finds(query: string, emoji: string) {
  return findEmojis(catalog.items, query).some(item => item.emoji === emoji);
}

describe('Emoji picker catalog', () => {
  it('covers the Unicode emoji groups with one valid sequence per choice', () => {
    const values = catalog.items.map(item => item.emoji);
    expect(catalog.groups).toHaveLength(9);
    expect(values).toHaveLength(3944);
    expect(new Set(values).size).toBe(values.length);
    expect(values.every(value => /^\p{RGI_Emoji}$/v.test(value))).toBe(true);
    expect(values).toContain('👩🏽‍🤝‍👩🏿');
  });

  it('finds Russian and English annotation words and glyphs without requiring variation selectors', () => {
    expect(finds('СОЛНЦЕ', '☀️')).toBe(true);
    expect(finds('sun', '☀️')).toBe(true);
    expect(finds('☀', '☀️')).toBe(true);
    expect(finds('красное сердце', '❤️')).toBe(true);
    expect(finds('flag france', '🇫🇷')).toBe(true);
    expect(finds('КОТ', '🐈')).toBe(true);
  });

  it('drops unknown, duplicated, and expired entries from the local recent list', () => {
    expect(parseRecentEmojis('{', catalog.byEmoji)).toEqual([]);
    expect(parseRecentEmojis('"🚀"', catalog.byEmoji)).toEqual([]);
    expect(parseRecentEmojis(JSON.stringify(['🚀', 'none', '🚀', '⚑', null, '❤️']), catalog.byEmoji)).toEqual(['🚀', '❤️']);
    const previous = catalog.items.slice(0, 30).map(item => item.emoji);
    const next = rememberRecentEmoji(previous[10]!, previous);
    expect(next).toHaveLength(24);
    expect(next[0]).toBe(previous[10]);
    expect(next.filter(item => item === previous[10])).toHaveLength(1);
  });
});
