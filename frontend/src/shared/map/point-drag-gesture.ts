type PointDragEvents<T> = {
  pick(event: PointerEvent): T | undefined;
  start(target: T, event: PointerEvent): void;
  move(target: T, event: PointerEvent): void;
  end(target: T, event: PointerEvent): void;
  cancel(target: T): void;
};

type DragSession<T> = {
  target: T;
  pointerId: number;
  startX: number;
  startY: number;
  listeners: AbortController;
  dragging: boolean;
};

const dragThreshold = 5;

export class PointDragGesture<T> {
  private readonly listeners = new AbortController();
  private readonly view: Window;
  private session?: DragSession<T>;
  private suppressedPointer?: number;
  private secondaryPress?: PointerEvent;

  constructor(private readonly surface: HTMLElement, private readonly events: PointDragEvents<T>) {
    this.view = surface.ownerDocument.defaultView ?? window;
    const options = { capture: true, signal: this.listeners.signal };
    surface.addEventListener('pointerdown', this.handlePress, options);
    surface.addEventListener('click', this.handleClick, options);
  }

  get armed(): boolean {
    return this.session !== undefined;
  }

  cancel(): void {
    const session = this.session;
    if (!session) {
      return;
    }
    this.suppressedPointer = session.pointerId;
    this.close(session);
    if (session.dragging) {
      this.events.cancel(session.target);
    }
  }

  destroy(): void {
    this.listeners.abort();
    this.cancel();
  }

  private close(session: DragSession<T>): void {
    this.session = undefined;
    session.listeners.abort();
    if (this.surface.hasPointerCapture?.(session.pointerId)) {
      this.surface.releasePointerCapture(session.pointerId);
    }
  }

  private handlePress = (event: PointerEvent): void => {
    if (event === this.secondaryPress || this.armed || !event.isPrimary || event.button !== 0) {
      return;
    }
    this.suppressedPointer = undefined;
    const target = this.events.pick(event);
    if (target === undefined) {
      return;
    }
    const listeners = new AbortController();
    this.session = {
      target,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      listeners,
      dragging: false,
    };
    const options = { capture: true, signal: listeners.signal };
    this.view.addEventListener('pointerdown', this.handleSecondaryPress, options);
    this.view.addEventListener('pointermove', this.handleMove, options);
    this.view.addEventListener('pointerup', this.handleRelease, options);
    this.view.addEventListener('pointercancel', this.handlePointerCancel, options);
    this.view.addEventListener('keydown', this.handleKey, options);
    this.view.addEventListener('blur', () => this.cancel(), { signal: listeners.signal });
    this.surface.addEventListener('lostpointercapture', this.handleLostCapture, options);
  };

  private handleSecondaryPress = (event: PointerEvent): void => {
    if (event.pointerId !== this.session?.pointerId) {
      this.secondaryPress = event;
      this.cancel();
    }
  };

  private handleMove = (event: PointerEvent): void => {
    const session = this.session;
    if (!session || event.pointerId !== session.pointerId) {
      return;
    }
    if (!session.dragging) {
      const distance = Math.hypot(event.clientX - session.startX, event.clientY - session.startY);
      if (distance < dragThreshold) {
        return;
      }
      session.dragging = true;
      this.surface.setPointerCapture?.(session.pointerId);
      this.events.start(session.target, event);
    }
    if (this.session === session) {
      event.preventDefault();
      this.events.move(session.target, event);
    }
  };

  private handleRelease = (event: PointerEvent): void => {
    const session = this.session;
    if (!session || event.pointerId !== session.pointerId) {
      return;
    }
    this.close(session);
    if (session.dragging) {
      this.suppressedPointer = session.pointerId;
      this.events.end(session.target, event);
    }
  };

  private handlePointerCancel = (event: PointerEvent): void => {
    if (event.pointerId === this.session?.pointerId) {
      this.cancel();
    }
  };

  private handleLostCapture = (event: PointerEvent): void => {
    if (event.target === this.surface) {
      this.handlePointerCancel(event);
    }
  };

  private handleKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      this.cancel();
    }
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  };

  private handleClick = (event: MouseEvent): void => {
    if (this.suppressedPointer === undefined || event.detail === 0
      || ('pointerId' in event && event.pointerId !== this.suppressedPointer)) {
      return;
    }
    this.suppressedPointer = undefined;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
}
