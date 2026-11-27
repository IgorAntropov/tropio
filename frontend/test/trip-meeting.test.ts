import {
  describe,
  expect,
  it,
} from 'vitest';
import { formatTripMeeting } from '../src/entities/public-trip/trip-meeting';

describe('published meeting time', () => {
  it('shows both calendar years when the viewer reaches New Year first', () => {
    const meeting = { at: '2026-12-31T16:30:00Z', timezone: 'Asia/Tomsk' };
    expect(formatTripMeeting(meeting, 'ru', 'Asia/Yakutsk')).toEqual({
      place: { date: '31 декабря 2026 г.', time: '23:30', offset: 'UTC+07:00' },
      viewer: { date: '1 января 2027 г.', time: '01:30', offset: 'UTC+09:00' },
    });
  });

  it('compares offsets for the meeting date instead of zone identifiers', () => {
    const meeting = { at: '2027-01-01T03:00:00Z', timezone: 'Europe/Paris' };
    expect(formatTripMeeting(meeting, 'ru', 'Africa/Algiers')?.viewer).toBeUndefined();
    expect(formatTripMeeting({ ...meeting, at: '2027-07-01T03:00:00Z' }, 'ru', 'Africa/Algiers')?.viewer?.offset).toBe('UTC+01:00');
    expect(formatTripMeeting(meeting, 'ru', 'Invalid/Timezone')?.place.offset).toBe('UTC+01:00');
  });

  it('keeps a single line before hydration and shows UTC and seconds explicitly', () => {
    const meeting = { at: '2027-01-01T00:00:30Z', timezone: 'UTC' };
    expect(formatTripMeeting(meeting, 'ru')).toEqual({
      place: { date: '1 января 2027 г.', time: '00:00:30', offset: 'UTC+00:00' },
    });
    expect(formatTripMeeting({ ...meeting, at: 'invalid' }, 'ru')).toBeUndefined();
  });
});
