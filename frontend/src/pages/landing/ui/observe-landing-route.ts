const photoWidth = 840;
const photoHeight = 473;

function clamp(value: number, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

function lengthAtHeight(path: SVGPathElement, length: number, y: number) {
  let low = 0;
  let high = length;
  for (let step = 0; step < 18; step++) {
    const middle = (low + high) / 2;
    if (path.getPointAtLength(middle).y < y) {
      low = middle;
    }
    else {
      high = middle;
    }
  }
  return (low + high) / 2;
}

function placeCircle(circle: SVGCircleElement, x: number, y: number, radius: number) {
  circle.setAttribute('cx', String(x));
  circle.setAttribute('cy', String(y));
  circle.setAttribute('r', String(radius));
}

export function observeLandingRoute(story: HTMLElement) {
  const backdrop = story.querySelector<HTMLElement>('.hero-backdrop')!;
  const foreground = story.querySelector<HTMLElement>('.foreground')!;
  const photo = story.querySelector<SVGSVGElement>('.photo-route')!;
  const trail = story.querySelector<SVGPathElement>('#photo-track')!;
  const photoInk = story.querySelector<SVGUseElement>('.photo-ink')!;
  const photoPin = story.querySelector<HTMLElement>('.photo-pin')!;
  const photoStart = story.querySelector<SVGCircleElement>('.photo-start')!;
  const photoStop = story.querySelector<SVGCircleElement>('.photo-stop')!;
  const ticket = story.querySelector<HTMLElement>('.route-ticket')!;
  const days = story.querySelector<HTMLElement>('#days')!;
  const itinerary = days.querySelector<HTMLElement>('.itinerary')!;
  const daysStation = days.querySelector<HTMLElement>('#days-pin')!;
  const paper = days.querySelector<SVGSVGElement>('.story-route')!;
  const paperPath = days.querySelector<SVGPathElement>('#story-track')!;
  const paperInk = days.querySelector<SVGUseElement>('.story-ink')!;
  const paperCircle = days.querySelector<SVGCircleElement>('.paper-stop')!;
  const paperPin = days.querySelector<HTMLElement>('.paper-pin')!;
  const places = story.querySelector<HTMLElement>('#places')!;
  const placesTitle = places.querySelector<HTMLElement>('#places-title')!;
  const placesTrail = places.querySelector<SVGSVGElement>('#places-trail')!;
  const placesInk = placesTrail.querySelector<SVGPathElement>('.places-ink')!;
  const placesGuide = placesTrail.querySelector<SVGPathElement>('.places-guide')!;
  const placesStation = placesTrail.querySelector<SVGCircleElement>('#places-station')!;
  const placesPin = places.querySelector<HTMLElement>('.places-pin')!;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const trailLength = trail.getTotalLength();

  function measureScene() {
    backdrop.style.setProperty('--near', '0px');
    const viewHeight = document.documentElement.clientHeight;
    const bounds = backdrop.getBoundingClientRect();
    const picture = photo.getBoundingClientRect();
    const paperBounds = days.getBoundingClientRect();
    const stationBounds = daysStation.getBoundingClientRect();
    const scaleX = picture.width / photoWidth;
    const scaleY = picture.height / photoHeight;
    const clearance = Math.max(0, picture.bottom - bounds.bottom);
    const near = motion.matches ? 0 : Math.min(clearance, viewHeight * (story.clientWidth < 600 ? 0.085 : 0.125));
    const start = lengthAtHeight(trail, trailLength, (bounds.top - picture.top + 12) / scaleY);
    const exit = lengthAtHeight(trail, trailLength, (bounds.bottom - picture.top + near) / scaleY);
    const station = start + (exit - start) * 0.52;
    const sourceEdge = trail.getPointAtLength(exit);
    const sourceBeforeEdge = trail.getPointAtLength(Math.max(0, exit - 2));
    const edgeX = picture.left - paperBounds.left + sourceEdge.x * scaleX;
    const tangent = (sourceEdge.x - sourceBeforeEdge.x) / Math.max(0.01, sourceEdge.y - sourceBeforeEdge.y);
    const stationX = stationBounds.left - paperBounds.left;
    const stationY = stationBounds.top - paperBounds.top;
    const contentTop = itinerary.getBoundingClientRect().top - paperBounds.top;
    const turnY = Math.min(48, stationY * 0.48, contentTop * 0.7);
    const paperHeight = days.clientHeight;

    paper.setAttribute('viewBox', `0 0 ${days.clientWidth} ${paperHeight}`);
    paperPath.setAttribute('d', [
      `M ${edgeX} 0`,
      `C ${edgeX + tangent * turnY * 0.52} ${turnY * 0.52} ${edgeX - 8} ${turnY} ${edgeX - 36} ${turnY}`,
      `C ${edgeX * 0.62} ${turnY} ${stationX + 18} ${turnY * 0.82} ${stationX + 6} ${turnY + 9}`,
      `Q ${stationX} ${turnY + 17} ${stationX} ${stationY}`,
      `L ${stationX} ${paperHeight}`,
    ].join(' '));
    const paperLength = paperPath.getTotalLength();
    const paperStop = lengthAtHeight(paperPath, paperLength, stationY);
    const stop = trail.getPointAtLength(station);
    placeCircle(paperCircle, stationX, stationY, 4);
    placeCircle(photoStop, stop.x, stop.y, 3.2 / scaleX);
    photoStart.setAttribute('r', String(2.5 / scaleX));
    foreground.style.setProperty('--shade-left', `${bounds.left - picture.left}px`);
    foreground.style.setProperty('--shade-top', `${bounds.top - picture.top}px`);
    foreground.style.setProperty('--shade-width', `${bounds.width}px`);
    foreground.style.setProperty('--shade-height', `${bounds.height}px`);
    photo.style.setProperty('--casing', String(3.8 / scaleX));
    photo.style.setProperty('--stroke', String(2.25 / scaleX));
    photo.style.setProperty('--station-stroke', String(1.4 / scaleX));
    photo.style.setProperty('--guide', `${1.6 / scaleX} ${4.9 / scaleX}`);
    photoInk.setAttribute('stroke-dasharray', `${trailLength} ${trailLength}`);
    paperInk.setAttribute('stroke-dasharray', `${paperLength} ${paperLength}`);

    const storyTop = story.getBoundingClientRect().top + window.scrollY;
    const paperTop = paperBounds.top + window.scrollY - storyTop;
    const release = Math.max(1, paperTop - bounds.height);
    const range = Math.max(1, story.offsetHeight - viewHeight);
    const crossing = Math.max(1, paperTop - viewHeight * 0.44);
    const ticketTop = ticket.getBoundingClientRect().top + window.scrollY - storyTop;
    const arrive = clamp(ticketTop - viewHeight * 0.70, crossing * 0.30, crossing * 0.75);
    const leave = Math.min(crossing * 0.88, arrive + viewHeight * 0.15);
    const placesBounds = places.getBoundingClientRect();
    const placesTop = placesBounds.top + window.scrollY - storyTop;
    const daysEnd = Math.max(crossing + 1, placesTop - viewHeight);
    const paperArrive = Math.max(crossing + 1, Math.min(daysEnd, paperTop - viewHeight * 0.04));
    const paperDeparture = Math.min(paperLength, paperStop + Math.max(0, daysEnd - paperArrive));
    const placesHandoff = Math.max(daysEnd + 1, placesTop - viewHeight * 0.44);
    const heading = placesTitle.getBoundingClientRect();
    const endX = stationBounds.left - placesBounds.left;
    const endY = heading.top - placesBounds.top + Math.min(25, heading.height * 0.16);
    const continuation = `M ${endX} 0 V ${endY}`;
    placesTrail.setAttribute('viewBox', `0 0 ${places.clientWidth} ${places.clientHeight}`);
    placesInk.setAttribute('d', continuation);
    placesGuide.setAttribute('d', continuation);
    placeCircle(placesStation, endX, endY, 4);
    const placesLength = placesInk.getTotalLength();
    placesInk.setAttribute('stroke-dasharray', `${placesLength} ${placesLength}`);
    return {
      storyTop,
      viewHeight,
      near,
      scaleX,
      scaleY,
      start,
      exit,
      station,
      paperLength,
      paperStop,
      range,
      release,
      crossing,
      arrive,
      leave,
      paperArrive,
      paperDeparture,
      placesHandoff,
      placesTop,
      placesLength,
      daysEnd,
    };
  }

  let frame = 0;
  let layout = measureScene();

  function paint() {
    frame = 0;
    const { storyTop, viewHeight, near, scaleX, scaleY, start, exit, station, paperLength, paperStop, range, release, crossing, arrive, leave, paperArrive } = layout;
    const { placesHandoff, placesLength, placesTop, daysEnd, paperDeparture } = layout;
    const y = clamp(window.scrollY - storyTop, 0, range);
    const local = motion.matches ? 0 : clamp(y / release);
    backdrop.style.setProperty('--far', `${-viewHeight * 0.01 * local}px`);
    backdrop.style.setProperty('--ridge', `${-near * 0.39 * local}px`);
    backdrop.style.setProperty('--near', `${-near * local}px`);
    backdrop.style.setProperty('--veil', motion.matches ? '0.16' : String(local * 0.31));

    let travelled = exit;
    let onPaper = 0;
    let onPlaces = 0;
    if (y < crossing) {
      const initial = start + (station - start) * 0.27;
      const intoPlan = clamp(y / arrive);
      const afterPlan = clamp((y - leave) / (crossing - leave));
      travelled = initial + (station - initial) * intoPlan + (exit - station) * afterPlan;
      const point = trail.getPointAtLength(travelled);
      photoPin.style.transform = `translate3d(${point.x * scaleX}px, ${point.y * scaleY}px, 0)`;
      story.dataset.surface = 'photo';
    }
    else if (y < placesHandoff) {
      const reachingDays = clamp((y - crossing) / (paperArrive - crossing));
      onPaper = y <= daysEnd
        ? paperStop * reachingDays + Math.min(paperLength - paperStop, Math.max(0, y - paperArrive))
        : paperDeparture + (paperLength - paperDeparture) * clamp((y - daysEnd) / (placesHandoff - daysEnd));
      const point = paperPath.getPointAtLength(onPaper);
      paperPin.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`;
      story.dataset.surface = 'paper';
    }
    else {
      onPaper = paperLength;
      onPlaces = placesLength * clamp((y - placesHandoff) / (placesTop - placesHandoff));
      const point = placesInk.getPointAtLength(onPlaces);
      placesPin.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`;
      story.dataset.surface = 'places';
    }
    placesInk.setAttribute('stroke-dashoffset', motion.matches ? '0' : String(placesLength - onPlaces));
    photoInk.setAttribute('stroke-dashoffset', motion.matches ? '0' : String(trailLength - travelled));
    paperInk.setAttribute('stroke-dashoffset', motion.matches ? '0' : String(paperLength - onPaper));
    const example = motion.matches ? 1 : clamp((y - arrive + viewHeight * 0.32) / (viewHeight * 0.32));
    ticket.style.setProperty('--mini-remain', String(1 - example));
  }

  function redraw() {
    if (!frame) {
      frame = window.requestAnimationFrame(paint);
    }
  }

  function measure() {
    layout = measureScene();
    window.cancelAnimationFrame(frame);
    paint();
  }

  const resizeObserver = new ResizeObserver(measure);
  resizeObserver.observe(story);
  resizeObserver.observe(itinerary);
  const panel = days.querySelector('[role="tabpanel"]');
  if (panel) {
    resizeObserver.observe(panel);
  }
  window.addEventListener('scroll', redraw, { passive: true });
  window.addEventListener('resize', measure);
  window.addEventListener('pageshow', measure);
  motion.addEventListener('change', measure);
  document.fonts.addEventListener('loadingdone', measure);
  paint();

  return () => {
    resizeObserver.disconnect();
    window.cancelAnimationFrame(frame);
    window.removeEventListener('scroll', redraw);
    window.removeEventListener('resize', measure);
    window.removeEventListener('pageshow', measure);
    motion.removeEventListener('change', measure);
    document.fonts.removeEventListener('loadingdone', measure);
  };
}
