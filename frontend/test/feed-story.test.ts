import {
  expect,
  test,
} from 'vitest';
import {
  feedStoryStart,
  storyProgress,
} from '../src/pages/workspace-feed/model/story-playback';

test('opens an author at the first unseen frame without changing author order', () => {
  const groups = [
    { organizer: { id: 'first' }, frames: [{ id: 'a', seen: true }, { id: 'b', seen: false }, { id: 'c', seen: false }] },
    { organizer: { id: 'second' }, frames: [{ id: 'd', seen: true }, { id: 'e', seen: true }] },
  ];
  expect(feedStoryStart(groups, 'first')).toBe(1);
  expect(feedStoryStart(groups, 'second')).toBe(3);
  expect(feedStoryStart(groups, 'absent')).toBe(-1);
});

test('counts 10 seconds of playback and preserves remaining time during pause', () => {
  expect(storyProgress(3_000, 5_000, 7_000)).toBe(0.5);
  expect(storyProgress(5_000, undefined, 19_000)).toBe(0.5);
  expect(storyProgress(5_000, 19_000, 24_000)).toBe(1);
  expect(storyProgress(5_000, 19_000, 40_000)).toBe(1);
});
