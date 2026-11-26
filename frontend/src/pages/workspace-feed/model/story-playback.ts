type StoryGroup = { organizer: { id: string }; frames: readonly { seen: boolean }[] };

export function feedStoryStart(groups: readonly StoryGroup[], organizerId: string) {
  let offset = 0;
  for (const group of groups) {
    if (group.organizer.id === organizerId && group.frames.length) {
      return offset + Math.max(0, group.frames.findIndex(frame => !frame.seen));
    }
    offset += group.frames.length;
  }
  return -1;
}

export function storyProgress(elapsed: number, started: number | undefined, now: number) {
  return Math.min(1, (elapsed + (started === undefined ? 0 : now - started)) / 10_000);
}
