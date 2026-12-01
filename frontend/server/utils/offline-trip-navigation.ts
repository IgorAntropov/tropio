import type { createOfflineRouteProgress } from './offline-route-progress';

type Coordinate = [number, number];
type Projection = [centerLon: number, centerLat: number, xScale: number, yScale: number];
type Bounds = [west: number, south: number, east: number, north: number];

export interface OfflineNavigationData {
  box: Coordinate;
  projection: Projection;
  coverage: Bounds;
  legs: Parameters<typeof createOfflineRouteProgress>[0];
}

interface NavigationElement {
  textContent: string | null;
  clientWidth: number;
  clientHeight: number;
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  toggleAttribute: (name: string, enabled: boolean) => void;
  addEventListener: (type: string, callback: () => void) => void;
  focus: () => void;
}

interface NavigationDocument {
  visibilityState: string;
  querySelector: (selector: string) => NavigationElement | null;
  addEventListener: (type: string, callback: () => void) => void;
}

interface Fix {
  timestamp: number;
  coords: { longitude: number; latitude: number; accuracy: number; heading: number | null };
}

interface WakeLock {
  released: boolean;
  release: () => Promise<void>;
}

interface NavigationWindow {
  isSecureContext: boolean;
  navigator: {
    geolocation?: {
      watchPosition: (success: (fix: Fix) => void, failure: (error: { code: number }) => void, options: {
        enableHighAccuracy: boolean; maximumAge: number; timeout: number;
      }) => number;
      clearWatch: (id: number) => void;
    };
    wakeLock?: { request: (kind: 'screen') => Promise<WakeLock> };
  };
  setTimeout: (callback: () => void, delay: number) => number;
  clearTimeout: (id: number) => void;
  addEventListener: (type: string, callback: () => void) => void;
  requestAnimationFrame: (callback: () => void) => number;
}

export function projectOfflinePoint([lon, lat]: Coordinate, [centerLon, centerLat, xScale, yScale]: Projection, [width, height]: Coordinate): Coordinate {
  return [
    Number((width / 2 + (lon - centerLon) * xScale).toFixed(1)),
    Number((height / 2 + (centerLat - lat) * yScale).toFixed(1)),
  ];
}

export function initializeOfflineTripNavigation(
  data: OfflineNavigationData,
  createProgress: typeof createOfflineRouteProgress,
  project: typeof projectOfflinePoint,
  document: NavigationDocument,
  window: NavigationWindow,
) {
  function element(selector: string) {
    return document.querySelector(selector)!;
  }

  type Match = NonNullable<ReturnType<ReturnType<typeof createOfflineRouteProgress>>>;
  type Progress = NonNullable<Match['progress']>;
  type State = 'waiting' | 'position' | 'unavailable' | 'denied' | 'unsupported';

  const container = element('[data-offline-trip]');
  const start = element('[data-navigation-start]');
  const finish = element('[data-navigation-finish]');
  const heading = element('[data-navigation-heading]');
  const retry = element('[data-navigation-retry]');
  const map = element('[data-offline-map]');
  const location = element('[data-navigation-location]');
  const arrow = element('[data-navigation-arrow]');
  const marker = element('[data-navigation-dot]');
  const focus = element('[data-navigation-focus]');
  const zoomIn = element('[data-map-zoom-in]');
  const zoomOut = element('[data-map-zoom-out]');
  const zoomReset = element('[data-map-zoom-reset]');
  const completed = element('[data-navigation-completed]');
  const remaining = element('[data-navigation-remaining]');
  const notice = element('[data-navigation-status]');
  const noticeTitle = element('[data-navigation-status-title]');
  const noticeDetail = element('[data-navigation-status-detail]');
  const next = element('[data-navigation-next]');
  const nextDistance = element('[data-navigation-next-distance]');
  const finishDistance = element('[data-navigation-finish-distance]');
  const [width, height] = data.box;
  const [west, south, east, north] = data.coverage;
  const geolocation = window.navigator.geolocation;
  const onRoute = createProgress(data.legs);
  const numberFormat = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 });
  const timeFormatter = new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' });
  const freshness = 15_000;
  const fullRoute = remaining.getAttribute('d') ?? '';
  let zoom = 1;
  let previousZoom = 1;
  let following = false;
  let active = false;
  let suspended = false;
  let watch: number | undefined;
  let timer: number | undefined;
  let watchVersion = 0;
  let wakeVersion = 0;
  let wakeLock: WakeLock | undefined;
  let state: State = 'waiting';
  let last: { point: Coordinate; time: number; heading: number | null; covered: boolean; match: Match | null } | undefined;
  let lastProgress: Progress | undefined;

  function write(target: NavigationElement, value: string) {
    if (target.textContent !== value) {
      target.textContent = value;
    }
  }

  function distance(value: number) {
    return value < 1000 ? numberFormat.format(Math.round(value)) + ' м' : numberFormat.format(value / 1000) + ' км';
  }

  function path(lines: Coordinate[][]) {
    return lines.filter(line => line.length > 1).map(line => 'M' + line.map(point => project(point, data.projection, data.box).join(',')).join(' ')).join('');
  }

  function renderMap() {
    const aspect = active && map.clientHeight ? map.clientWidth / map.clientHeight : width / height;
    const viewedWidth = Math.max(width, height * aspect) / zoom;
    const viewedHeight = Math.max(height, width / aspect) / zoom;
    const hasLocation = active && !!last?.covered;
    if (!hasLocation) {
      following = false;
    }
    const position = hasLocation && last ? project(last.point, data.projection, data.box) : undefined;
    const [centerX, centerY] = following && position ? position : [width / 2, height / 2];
    map.setAttribute('viewBox', [centerX - viewedWidth / 2, centerY - viewedHeight / 2, viewedWidth, viewedHeight].join(' '));
    zoomOut.toggleAttribute('disabled', zoom <= 1);
    zoomIn.toggleAttribute('disabled', zoom >= 3);
    zoomReset.toggleAttribute('disabled', zoom === 1 && !following);
    focus.toggleAttribute('disabled', !position);
    write(focus, following ? 'Весь маршрут' : state === 'position' ? 'К позиции' : position ? 'К последней позиции' : 'К позиции');
    location.toggleAttribute('data-position-visible', !!position);
    if (position) {
      const meterScale = viewedWidth / Math.max(1, map.clientWidth);
      location.setAttribute('transform', 'translate(' + position.join(' ') + ') scale(' + meterScale + ')');
      location.toggleAttribute('data-position-old', state !== 'position');
      const direction = state === 'position' ? last?.heading : null;
      arrow.toggleAttribute('data-direction-visible', direction != null);
      marker.toggleAttribute('data-direction-visible', direction != null);
      if (direction != null) {
        arrow.setAttribute('transform', 'rotate(' + direction + ')');
      }
    }
  }

  function renderNavigation() {
    const position = state === 'position' ? last : undefined;
    const recent = position?.covered ? position.match : null;
    const progress = recent?.progress;
    completed.setAttribute('d', lastProgress ? path(lastProgress.completed) : '');
    remaining.setAttribute('d', lastProgress ? path(lastProgress.remaining) : fullRoute);
    const nextPoint = lastProgress?.nextName;
    write(next, progress && progress.distanceToFinish === 0 ? 'Финиш' : nextPoint || '—');
    write(nextDistance, progress && progress.distanceToFinish > 0 ? distance(progress.distanceToNext) + ' по маршруту' : '');
    write(finishDistance, progress ? distance(progress.distanceToFinish) : '—');
    retry.toggleAttribute('hidden', state !== 'denied' && state !== 'unavailable');
    const lastTime = last?.covered ? 'Последняя позиция получена в ' + timeFormatter.format(last.time) + '.' : '';
    let title = '';
    let detail = '';
    let warning = false;
    if (state === 'waiting') {
      title = 'Определяем позицию';
    }
    else if (state === 'denied') {
      title = 'Доступ к геолокации закрыт';
      detail = 'Разреши доступ к геолокации в браузере и попробуй снова.';
      warning = true;
    }
    else if (state === 'unsupported') {
      title = 'Геолокация недоступна';
      detail = 'Карта и маршрут доступны для просмотра.';
      warning = true;
    }
    else if (state === 'unavailable') {
      title = 'Позиция недоступна';
      detail = lastTime || 'Попробуй снова на открытом месте.';
      warning = true;
    }
    else if (!position?.covered) {
      title = 'Позиция вне скачанной карты';
      warning = true;
    }
    else if (recent?.kind === 'off-route') {
      title = 'Отклонение от маршрута';
      detail = 'До линии маршрута около ' + distance(recent.distanceFromRoute) + '.';
      warning = true;
    }
    else if (!progress) {
      title = 'Уточняем положение на маршруте';
    }
    if (lastTime && state === 'denied') {
      detail += ' ' + lastTime;
    }
    notice.toggleAttribute('hidden', !title);
    notice.toggleAttribute('data-navigation-warning', warning);
    write(noticeTitle, title);
    write(noticeDetail, detail);
    renderMap();
  }

  function clearTimer() {
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timer = undefined;
    }
  }

  function clearWatch() {
    watchVersion += 1;
    clearTimer();
    if (watch !== undefined) {
      geolocation?.clearWatch(watch);
      watch = undefined;
    }
  }

  function unavailable() {
    clearTimer();
    state = 'unavailable';
    renderNavigation();
  }

  function receive(fix: Fix) {
    const { longitude, latitude, accuracy, heading: direction } = fix.coords;
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || !Number.isFinite(accuracy)
      || Math.abs(longitude) > 180 || Math.abs(latitude) > 90 || accuracy < 0
      || !Number.isFinite(fix.timestamp) || fix.timestamp < 0) {
      return;
    }
    const now = Date.now();
    const time = Math.min(fix.timestamp, now);
    if (last && time < last.time) {
      return;
    }
    const point: Coordinate = [longitude, latitude];
    const covered = longitude >= west && longitude <= east && latitude >= south && latitude <= north;
    const match = covered ? onRoute(point, accuracy) : null;
    const fresh = time + freshness > now;
    last = {
      point,
      time,
      heading: direction != null && Number.isFinite(direction) ? direction : null,
      covered,
      match,
    };
    if (fresh && match?.progress) {
      lastProgress = match.progress;
    }
    clearTimer();
    if (fresh) {
      state = 'position';
      timer = window.setTimeout(unavailable, time + freshness - now);
      renderNavigation();
    }
    else {
      unavailable();
    }
  }

  function startWatch() {
    if (!active || suspended || document.visibilityState !== 'visible' || watch !== undefined) {
      return;
    }
    if (!geolocation || !window.isSecureContext) {
      state = 'unsupported';
      renderNavigation();
      return;
    }
    const version = ++watchVersion;
    try {
      watch = geolocation.watchPosition((fix) => {
        if (version === watchVersion) {
          receive(fix);
        }
      }, ({ code }) => {
        if (version !== watchVersion) {
          return;
        }
        if (code === 1) {
          clearWatch();
          state = 'denied';
          renderNavigation();
        }
        else {
          unavailable();
        }
      }, { enableHighAccuracy: true, maximumAge: 0, timeout: freshness });
    }
    catch {
      unavailable();
    }
  }

  function releaseWakeLock() {
    wakeVersion += 1;
    if (wakeLock && !wakeLock.released) {
      void wakeLock.release().catch(() => {});
    }
    wakeLock = undefined;
  }

  async function holdScreen() {
    if (!active || suspended || document.visibilityState !== 'visible' || !window.navigator.wakeLock
      || (wakeLock && !wakeLock.released)) {
      return;
    }
    const version = ++wakeVersion;
    try {
      const lock = await window.navigator.wakeLock.request('screen');
      if (version !== wakeVersion) {
        await lock.release();
        return;
      }
      wakeLock = lock;
    }
    catch {
      return;
    }
  }

  function pause() {
    clearWatch();
    releaseWakeLock();
    if (state === 'position') {
      unavailable();
    }
  }

  start.addEventListener('click', () => {
    previousZoom = zoom;
    zoom = 1;
    active = true;
    state = 'waiting';
    container.toggleAttribute('data-navigation-active', true);
    renderNavigation();
    heading.focus();
    startWatch();
    void holdScreen();
  });
  finish.addEventListener('click', () => {
    active = false;
    pause();
    last = undefined;
    lastProgress = undefined;
    following = false;
    zoom = previousZoom;
    container.toggleAttribute('data-navigation-active', false);
    renderMap();
    start.focus();
  });
  retry.addEventListener('click', () => {
    clearWatch();
    state = last ? 'unavailable' : 'waiting';
    renderNavigation();
    heading.focus();
    startWatch();
  });
  focus.addEventListener('click', () => {
    following = !following;
    zoom = following ? Math.max(2, zoom) : 1;
    renderMap();
  });
  zoomOut.addEventListener('click', () => {
    zoom = Math.max(1, zoom / 1.5);
    renderMap();
  });
  zoomIn.addEventListener('click', () => {
    zoom = Math.min(3, zoom * 1.5);
    renderMap();
  });
  zoomReset.addEventListener('click', () => {
    following = false;
    zoom = 1;
    renderMap();
  });

  function resume() {
    if (state !== 'denied') {
      startWatch();
    }
    void holdScreen();
  }

  document.addEventListener('visibilitychange', () => {
    if (!active) {
      return;
    }
    if (document.visibilityState === 'visible') {
      resume();
    }
    else {
      pause();
    }
  });
  window.addEventListener('pagehide', () => {
    suspended = true;
    pause();
  });
  window.addEventListener('pageshow', () => {
    suspended = false;
    resume();
  });
  window.addEventListener('resize', () => window.requestAnimationFrame(renderMap));
  start.toggleAttribute('hidden', false);
  renderMap();
}
