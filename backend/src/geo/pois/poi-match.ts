export function normalizePoiName(name: string) {
  return name.normalize().toLowerCase().replaceAll('ё', 'е').replace(/[\s"'«»„“”‘’–—-]+/gu, ' ').trim();
}

function nameDistance(first: string[], second: string[]) {
  let previous = Array.from({ length: second.length + 1 }, (_, index) => index);
  for (const [firstIndex, firstCharacter] of first.entries()) {
    const current = [firstIndex + 1];
    for (const [secondIndex, secondCharacter] of second.entries()) {
      current.push(Math.min(
        previous[secondIndex + 1]! + 1,
        current[secondIndex]! + 1,
        previous[secondIndex]! + Number(firstCharacter !== secondCharacter),
      ));
    }
    previous = current;
  }
  return previous[second.length]!;
}

function similarNames(first: string, second: string) {
  if ((first.match(/\p{N}+/gu) ?? []).join(' ') !== (second.match(/\p{N}+/gu) ?? []).join(' ')) {
    return false;
  }
  const left = Array.from(first);
  const right = Array.from(second);
  const length = Math.min(left.length, right.length);
  const tolerance = length >= 12 ? 2 : 1;
  return length >= 6 && Math.abs(left.length - right.length) <= tolerance && nameDistance(left, right) <= tolerance;
}

export function poiMatchKind(normalizedName: string, candidateName: string, distance: number): 'likely' | 'similar' | undefined {
  if (!normalizedName || distance > 100) {
    return undefined;
  }
  const candidate = normalizePoiName(candidateName);
  if (normalizedName === candidate) {
    return distance <= 25 ? 'likely' : 'similar';
  }
  return similarNames(normalizedName, candidate) ? 'similar' : undefined;
}
