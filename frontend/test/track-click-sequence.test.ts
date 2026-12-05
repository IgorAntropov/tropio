import {
  afterEach,
  beforeEach,
  expect,
  it,
  vi,
} from 'vitest';
import { TrackClickSequence } from '../src/shared/map/track-click-sequence';

const firstPosition = { lon: 84.95, lat: 56.47 };
const secondPosition = { lon: 84.951, lat: 56.47 };
const select = vi.fn();
const split = vi.fn();
let sequence: TrackClickSequence;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  sequence = new TrackClickSequence(select, split);
});

afterEach(() => {
  vi.useRealTimers();
});

it('opens a track after a single click', () => {
  sequence.click('first', firstPosition, 1);
  expect(select).not.toHaveBeenCalled();

  vi.runAllTimers();

  expect(select).toHaveBeenCalledExactlyOnceWith('first', firstPosition);
  expect(split).not.toHaveBeenCalled();
});

it('splits the same track once at the second click without opening its form', () => {
  sequence.click('first', firstPosition, 1);
  vi.advanceTimersByTime(280);
  sequence.click('first', secondPosition, 2);
  sequence.click('first', secondPosition, 3);
  vi.runAllTimers();

  expect(split).toHaveBeenCalledExactlyOnceWith('first', secondPosition);
  expect(select).not.toHaveBeenCalled();
});

it('never splits when the second click hits a different track', () => {
  sequence.click('first', firstPosition, 1);
  sequence.click('second', secondPosition, 2);
  vi.runAllTimers();

  expect(select).toHaveBeenCalledExactlyOnceWith('second', secondPosition);
  expect(split).not.toHaveBeenCalled();
});

it('does not open a pending form after the editor context changes', () => {
  sequence.click('first', firstPosition, 1);
  sequence.cancel();
  vi.runAllTimers();

  expect(select).not.toHaveBeenCalled();
  expect(split).not.toHaveBeenCalled();
});

it('finishes a double click on the same track after its temporary id is replaced', () => {
  sequence.click('draft', firstPosition, 1, 'draft');
  sequence.reconcile([{
    id: 'saved',
    doubleClick: true,
    doubleClickKey: 'draft',
    coordinates: [],
  }]);
  sequence.click('saved', secondPosition, 2, 'draft');
  vi.runAllTimers();

  expect(split).toHaveBeenCalledExactlyOnceWith('saved', secondPosition);
  expect(select).not.toHaveBeenCalled();
});
