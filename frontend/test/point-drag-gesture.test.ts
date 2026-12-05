import {
  expect,
  it,
  vi,
} from 'vitest';
import { PointDragGesture } from '../src/shared/map/point-drag-gesture';

function setup() {
  const view = new EventTarget();
  const captures = new Set<number>();
  const surface = Object.assign(new EventTarget(), {
    ownerDocument: { defaultView: view },
    setPointerCapture: vi.fn((id: number) => captures.add(id)),
    hasPointerCapture: (id: number) => captures.has(id),
    releasePointerCapture: vi.fn((id: number) => captures.delete(id)),
  });
  const events = {
    pick: vi.fn(() => 'point'),
    start: vi.fn(),
    move: vi.fn(),
    end: vi.fn(),
    cancel: vi.fn(),
  };
  const gesture = new PointDragGesture(surface as unknown as HTMLElement, events);
  return {
    view,
    surface,
    events,
    gesture,
  };
}

function pointer(target: EventTarget, name: string, init: PointerEventInit = {}) {
  const event = Object.assign(new Event(name, { cancelable: true }), {
    button: 0,
    buttons: 1,
    clientX: 100,
    clientY: 100,
    detail: 1,
    isPrimary: true,
    pointerId: 7,
    pointerType: 'mouse',
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

it('preserves the original click below the drag threshold', () => {
  const { view, surface, events, gesture } = setup();
  pointer(surface, 'pointerdown');
  expect(gesture.armed).toBe(true);

  pointer(view, 'pointermove', { clientX: 104 });
  pointer(view, 'pointerup', { clientX: 104 });
  expect(gesture.armed).toBe(false);
  expect(surface.setPointerCapture).not.toHaveBeenCalled();
  expect(events.start).not.toHaveBeenCalled();
  expect(events.end).not.toHaveBeenCalled();
  expect(pointer(surface, 'click').defaultPrevented).toBe(false);
});

it('captures after five pixels and ends exactly once at the release coordinates', () => {
  const { view, surface, events, gesture } = setup();
  pointer(surface, 'pointerdown');
  const firstMove = pointer(view, 'pointermove', { clientX: 103, clientY: 104 });
  const lastMove = pointer(view, 'pointermove', { clientX: 115 });
  const release = pointer(view, 'pointerup', { clientX: 130 });
  pointer(view, 'pointerup');

  expect(surface.setPointerCapture).toHaveBeenCalledExactlyOnceWith(7);
  expect(surface.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(7);
  expect(events.start).toHaveBeenCalledExactlyOnceWith('point', firstMove);
  expect(events.move.mock.calls).toEqual([['point', firstMove], ['point', lastMove]]);
  expect(events.end).toHaveBeenCalledExactlyOnceWith('point', release);
  expect(events.cancel).not.toHaveBeenCalled();
  expect(gesture.armed).toBe(false);
  expect(pointer(surface, 'click', { detail: 0 }).defaultPrevented).toBe(false);
  expect(pointer(surface, 'click').defaultPrevented).toBe(true);
});

it.each([
  {
    name: 'Escape',
    abort: ({ view }: ReturnType<typeof setup>) => view.dispatchEvent(
      Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' }),
    ),
  },
  { name: 'pointer cancel', abort: ({ view }) => pointer(view, 'pointercancel') },
  { name: 'lost capture', abort: ({ surface }) => pointer(surface, 'lostpointercapture') },
  { name: 'window blur', abort: ({ view }) => view.dispatchEvent(new Event('blur')) },
  {
    name: 'another finger',
    abort: ({ view }) => pointer(view, 'pointerdown', { isPrimary: false, pointerId: 8 }),
  },
])('cancels an active drag on $name with no release callback', ({ abort }) => {
  const fixture = setup();
  const { gesture, view, surface, events } = fixture;
  pointer(surface, 'pointerdown', { pointerType: 'touch' });
  pointer(view, 'pointermove', { pointerType: 'touch', clientX: 110 });
  abort(fixture);
  pointer(view, 'pointerup');

  expect(gesture.armed).toBe(false);
  expect(events.cancel).toHaveBeenCalledExactlyOnceWith('point');
  expect(events.end).not.toHaveBeenCalled();
  expect(pointer(surface, 'click').defaultPrevented).toBe(true);
  pointer(surface, 'pointerdown');
  pointer(view, 'pointerup');
  expect(pointer(surface, 'click').defaultPrevented).toBe(false);
});

it('disposes of pointer and click handlers with the map surface', () => {
  const { view, surface, events, gesture } = setup();
  pointer(surface, 'pointerdown');
  pointer(view, 'pointermove', { clientX: 120 });
  gesture.destroy();
  pointer(view, 'pointerup');
  pointer(surface, 'pointerdown');

  expect(gesture.armed).toBe(false);
  expect(events.pick).toHaveBeenCalledOnce();
  expect(events.cancel).toHaveBeenCalledExactlyOnceWith('point');
  expect(events.end).not.toHaveBeenCalled();
  expect(pointer(surface, 'click').defaultPrevented).toBe(false);
});

it('blocks keyboard activation during a drag but lets Escape reach the map mode', () => {
  const { view, surface, events } = setup();
  pointer(surface, 'pointerdown');
  pointer(view, 'pointermove', { clientX: 120 });
  const keydown = vi.fn();
  view.addEventListener('keydown', keydown);
  const key = (key: string) => Object.assign(new Event('keydown', { cancelable: true }), { key });
  const enter = key('Enter');
  const space = key(' ');
  const escape = key('Escape');

  view.dispatchEvent(enter);
  view.dispatchEvent(space);
  expect(enter.defaultPrevented).toBe(true);
  expect(space.defaultPrevented).toBe(true);
  expect(keydown).not.toHaveBeenCalled();
  expect(events.end).not.toHaveBeenCalled();

  view.dispatchEvent(escape);
  expect(events.cancel).toHaveBeenCalledExactlyOnceWith('point');
  expect(keydown).toHaveBeenCalledExactlyOnceWith(escape);
});
