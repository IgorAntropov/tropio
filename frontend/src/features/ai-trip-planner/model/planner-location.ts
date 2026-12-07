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

export async function readGrantedPlannerLocation(signal: AbortSignal) {
  const permissions = globalThis.navigator?.permissions;
  if (signal.aborted || typeof permissions?.query !== 'function') {
    return;
  }
  const cancelled = Promise.withResolvers<undefined>();
  const abort = () => cancelled.resolve(undefined);
  signal.addEventListener('abort', abort, { once: true });
  try {
    const permission = await Promise.race([permissions.query({ name: 'geolocation' }), cancelled.promise]);
    if (signal.aborted || permission?.state !== 'granted') {
      return;
    }
    const position = await readPlannerLocation(signal);
    if (position) {
      return { lon: Number(position.lon.toFixed(3)), lat: Number(position.lat.toFixed(3)) };
    }
  }
  catch {
    return undefined;
  }
  finally {
    signal.removeEventListener('abort', abort);
  }
}
