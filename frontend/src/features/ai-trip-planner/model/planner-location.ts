export function readPlannerLocation(signal: AbortSignal) {
  const geolocation = globalThis.navigator?.geolocation;
  if (!geolocation) {
    return Promise.resolve(undefined);
  }
  return new Promise<{ lon: number; lat: number } | undefined>((resolve) => {
    const abort = () => resolve(undefined);
    function finish(position?: { lon: number; lat: number }) {
      signal.removeEventListener('abort', abort);
      resolve(position);
    }
    if (signal.aborted) {
      finish();
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
    geolocation.getCurrentPosition(({ coords }) => finish({ lon: coords.longitude, lat: coords.latitude }), () => finish(), {
      maximumAge: 60_000,
      timeout: 8000,
    });
  });
}
