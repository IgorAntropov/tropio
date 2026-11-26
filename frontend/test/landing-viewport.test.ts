import {
  describe,
  expect,
  it,
} from 'vitest';
import { isLandingPhone } from '../src/pages/landing/model/landing-viewport';

describe('landing request layout', () => {
  it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)', true],
    ['Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/140.0 Mobile Safari/537.36', true],
    ['Mozilla/5.0 (Linux; Android 16; Pixel Tablet) Chrome/140.0 Safari/537.36', false],
    ['Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) Mobile/15E148', false],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1', false],
    [undefined, false],
  ])('selects the initial layout for %s', (agent, mobile) => {
    expect(isLandingPhone(agent)).toBe(mobile);
  });

  it('recognizes phones from the mobile client hint and tolerates missing hints', () => {
    expect(isLandingPhone(undefined, '?1')).toBe(true);
    expect(isLandingPhone(undefined, '?0')).toBe(false);
    expect(isLandingPhone('iPhone', 'unknown')).toBe(true);
  });
});
