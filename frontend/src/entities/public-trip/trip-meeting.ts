type PublishedMeeting = { at: string; timezone: string };

function localTime(instant: Date, timezone: string, locale: string) {
  try {
    const time = new Intl.DateTimeFormat(locale, {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      ...(instant.getUTCSeconds() ? { second: '2-digit' as const } : {}),
      hourCycle: 'h23',
    }).format(instant);
    const date = new Intl.DateTimeFormat(locale, { timeZone: timezone, dateStyle: 'long' }).format(instant);
    const offset = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' })
      .formatToParts(instant).find(part => part.type === 'timeZoneName')?.value;
    return { date, time, offset: offset && offset !== 'GMT' ? offset.replace(/^GMT/, 'UTC') : 'UTC+00:00' };
  }
  catch {
    return undefined;
  }
}

export function formatTripMeeting(meeting: PublishedMeeting, locale: string, viewerTimezone?: string) {
  const instant = new Date(meeting.at);
  if (!Number.isFinite(instant.getTime())) {
    return undefined;
  }
  const place = localTime(instant, meeting.timezone, locale);
  if (!place) {
    return undefined;
  }
  const viewer = viewerTimezone && viewerTimezone !== meeting.timezone
    ? localTime(instant, viewerTimezone, locale)
    : undefined;
  return viewer && viewer.offset !== place.offset ? { place, viewer } : { place };
}
