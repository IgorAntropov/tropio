import type {
  MapPosition,
  MapTrack,
} from './types';

type TrackAction = (id: string, position: MapPosition) => void;
const doubleClickWindow = 500;

export class TrackClickSequence {
  private pending?: { id: string; key?: string; timer: ReturnType<typeof setTimeout> };

  constructor(private readonly select: TrackAction, private readonly split: TrackAction) {}

  get awaitingClick(): boolean {
    return this.pending !== undefined;
  }

  click(id: string, position: MapPosition, count: number, key?: string): void {
    if (count > 2) {
      return;
    }
    const double = count === 2 && (this.pending?.key ?? this.pending?.id) === (key ?? id);
    this.cancel();
    if (double) {
      this.split(id, position);
      return;
    }
    const timer = setTimeout(() => {
      const selectedId = this.pending?.id ?? id;
      this.pending = undefined;
      this.select(selectedId, position);
    }, doubleClickWindow);
    this.pending = { id, key, timer };
  }

  reconcile(tracks: readonly MapTrack[]): void {
    const pending = this.pending;
    if (!pending) {
      return;
    }
    const target = pending.key && tracks.find(track => track.doubleClick && track.doubleClickKey === pending.key);
    if (target) {
      pending.id = target.id;
      return;
    }
    this.cancel();
  }

  cancel(): void {
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending = undefined;
    }
  }
}
