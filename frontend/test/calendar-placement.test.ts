import {
  describe,
  expect,
  it,
} from 'vitest';
import { placeDateRange } from '../src/shared/ui/date-range/placement';

describe('calendar placement', () => {
  it('prefers below the trigger when both sides have room', () => {
    expect(placeDateRange({ top: 480, bottom: 524 }, { top: 0, height: 1000 }, 400, 8))
      .toEqual({ position: 'below', top: 532, maxHeight: 460 });
  });

  it('anchors above when only that side has room', () => {
    expect(placeDateRange({ top: 460, bottom: 504 }, { top: 0, height: 568 }, 400, 8))
      .toEqual({ position: 'above', top: 452, maxHeight: 444 });
  });

  it('centers a month that does not fit on either side at 568 pixels', () => {
    expect(placeDateRange({ top: 296, bottom: 340 }, { top: 0, height: 568 }, 411, 8))
      .toEqual({ position: 'center', top: 284, maxHeight: 552 });
  });

  it('uses the visual viewport offset and caps a taller calendar', () => {
    expect(placeDateRange({ top: 190, bottom: 234 }, { top: 84, height: 250 }, 445, 8))
      .toEqual({ position: 'center', top: 209, maxHeight: 234 });
  });
});
