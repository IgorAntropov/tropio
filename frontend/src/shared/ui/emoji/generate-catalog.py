import json
from pathlib import Path
import re
import sys


GROUPS = {
    'Smileys & Emotion': 'smileys',
    'People & Body': 'people',
    'Animals & Nature': 'nature',
    'Food & Drink': 'food',
    'Travel & Places': 'travel',
    'Activities': 'activities',
    'Objects': 'objects',
    'Symbols': 'symbols',
    'Flags': 'flags',
}


def annotations(folder, language):
    names = json.loads((folder / f'cldr-annotations-full-{language}.json').read_text())
    derived = json.loads((folder / f'cldr-annotations-derived-full-{language}.json').read_text())
    combined = names['annotations']['annotations'] | derived['annotationsDerived']['annotations']
    return {emoji.replace('\ufe0f', ''): words for emoji, words in combined.items()}


def catalog(folder):
    russian, english = (annotations(folder, language) for language in ('ru', 'en'))
    groups = {name: [] for name in GROUPS.values()}
    group = None
    for line in (folder / 'emoji-test.txt').read_text().splitlines():
        if line.startswith('# group: '):
            group = GROUPS.get(line.removeprefix('# group: '))
        match = re.fullmatch(r'([A-F0-9 ]+); fully-qualified\s+# \S+ E[\d.]+ (.+)', line)
        if not group or not match:
            continue
        points, standard_name = match.groups()
        emoji = ''.join(chr(int(point, 16)) for point in points.split())
        key = emoji.replace('\ufe0f', '')
        ru = russian.get(key, {})
        en = english.get(key, {})
        name = (ru.get('tts') or [standard_name])[0]
        keywords = [standard_name, *ru.get('default', []), *en.get('tts', []), *en.get('default', [])]
        words = dict.fromkeys(word for word in keywords if word not in name)
        groups[group].append([emoji, name, ' '.join(words)])
    return list(groups.items())


def write_catalog(rows, destination):
    groups = []
    for category, entries in rows:
        encoded = ',\n    '.join(json.dumps(entry, ensure_ascii=False, separators=(',', ':')) for entry in entries)
        groups.append(f'  ["{category}",[\n    {encoded}\n  ]]')
    destination.write_text('[\n' + ',\n'.join(groups) + '\n]\n', encoding='utf-8')


if __name__ == '__main__':
    folder = Path(sys.argv[1])
    write_catalog(catalog(folder), Path(__file__).with_name('emoji-catalog.json'))
