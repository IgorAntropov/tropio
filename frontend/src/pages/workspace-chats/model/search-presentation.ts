function foldForSearch(text: string) {
  return Array.from(text, letter => letter === 'İ' ? 'i' : letter.toLowerCase()).join('');
}

export function messageHighlights(text: string, query: string) {
  const needle = foldForSearch(query.trim());
  const folded = foldForSearch(text);
  const first = needle ? folded.indexOf(needle) : -1;
  if (first < 0) {
    const letters = Array.from(text);
    return [{ text: letters.slice(0, 144).join('') + (letters.length > 144 ? '…' : ''), highlighted: false }];
  }
  const start = first - Array.from(text.slice(0, first)).slice(-40).join('').length;
  const last = first + needle.length;
  const end = last + Array.from(text.slice(last)).slice(0, 96).join('').length;
  const spans: { text: string; highlighted: boolean }[] = [];
  let previous = start;
  let prefix = start > 0 ? '…' : '';
  for (let match = first; match >= 0 && match + needle.length <= end; match = folded.indexOf(needle, previous)) {
    if (match > previous || prefix) {
      spans.push({ text: prefix + text.slice(previous, match), highlighted: false });
      prefix = '';
    }
    previous = match + needle.length;
    spans.push({ text: text.slice(match, previous), highlighted: true });
  }
  if (previous < text.length) {
    spans.push({ text: text.slice(previous, end) + (end < text.length ? '…' : ''), highlighted: false });
  }
  return spans;
}

export function searchPeriod(start: string, end: string) {
  const from = new Date(start + 'T00:00:00');
  const until = new Date(end + 'T00:00:00');
  until.setDate(until.getDate() + 1);
  return {
    ...(Number.isFinite(from.valueOf()) && { from: from.toISOString() }),
    ...(Number.isFinite(until.valueOf()) && { until: until.toISOString() }),
  };
}

export function pluralCountForm(count: number, locale: string) {
  const form = new Intl.PluralRules(locale).select(count);
  return form === 'one' || form === 'few' ? form : 'other';
}
