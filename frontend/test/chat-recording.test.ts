import {
  afterEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  createChatRecorder,
  type RecorderEnvironment,
  recordingGesture,
} from '../src/pages/workspace-chats/model/chat-recording';

class Track extends EventTarget {
  stop = vi.fn();
}

class Recorder extends EventTarget {
  state: RecordingState = 'inactive';
  mimeType = 'audio/webm';

  start() {
    this.state = 'recording';
  }

  pause() {
    this.state = 'paused';
  }

  resume() {
    this.state = 'recording';
  }

  stop() {
    this.state = 'inactive';
    this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: new Blob(['recording'], { type: this.mimeType }) }));
    this.dispatchEvent(new Event('stop'));
  }
}

function setup() {
  const recorder = new Recorder();
  const track = new Track();
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const capture = vi.fn<RecorderEnvironment['capture']>().mockResolvedValue(stream);
  const deliver = vi.fn().mockReturnValue(true);
  const url = vi.fn().mockReturnValue('blob:preview');
  const revoke = vi.fn();
  const recording = createChatRecorder({
    capture,
    build: () => recorder,
    now: Date.now,
    url,
    revoke,
  }, deliver);
  return {
    recording,
    capture,
    recorder,
    track,
    stream,
    deliver,
    url,
    revoke,
  };
}

afterEach(() => vi.useRealTimers());

describe('chat recording', () => {
  it('distinguishes cancel and lock from a small movement', () => {
    expect(recordingGesture(-85, -12)).toBe('cancel');
    expect(recordingGesture(-12, -85)).toBe('lock');
    expect(recordingGesture(-30, -30)).toBeUndefined();
  });

  it('stops late permission results after the pointer has been released', async () => {
    const { recording, capture, stream, track, deliver } = setup();
    let grant!: (value: MediaStream) => void;
    capture.mockImplementation(() => new Promise(resolve => grant = resolve));
    const requested = recording.start('voice', 'user', false);
    recording.release();
    grant(stream);
    await requested;
    expect(track.stop).toHaveBeenCalledOnce();
    expect(deliver).not.toHaveBeenCalled();
    expect(recording.phase.value).toBe('idle');
  });

  it('sends an ordinary released recording once and never creates a preview URL for it', async () => {
    vi.useFakeTimers();
    const { recording, track, deliver, url } = setup();
    await recording.start('voice', 'user', false);
    vi.advanceTimersByTime(900);
    recording.release();
    expect(deliver.mock.calls[0]?.[0]).toMatchObject({ kind: 'voice', durationMs: 900, blob: expect.any(Blob) });
    expect(recording.phase.value).toBe('idle');
    expect(track.stop).toHaveBeenCalledOnce();
    expect(url).not.toHaveBeenCalled();
  });

  it('sends a locked recording directly and excludes time spent paused', async () => {
    vi.useFakeTimers();
    const { recording, recorder, deliver, url } = setup();
    await recording.start('video', 'environment', false);
    vi.advanceTimersByTime(1000);
    recording.lock();
    recording.release();
    expect(recording.phase.value).toBe('locked');
    recording.togglePause();
    expect(recorder.state).toBe('paused');
    vi.advanceTimersByTime(5000);
    recording.togglePause();
    vi.advanceTimersByTime(1000);
    recording.send();
    recording.send();
    expect(deliver.mock.calls[0]?.[0]).toMatchObject({ kind: 'video', durationMs: 2000, blob: expect.any(Blob) });
    expect(deliver).toHaveBeenCalledOnce();
    expect(recording.phase.value).toBe('idle');
    expect(url).not.toHaveBeenCalled();
  });

  it('keeps an interrupted or limited fragment for manual review', async () => {
    vi.useFakeTimers();
    const { recording, deliver, track, revoke } = setup();
    await recording.start('video', 'user', false);
    vi.advanceTimersByTime(60_000);
    expect(recording.phase.value).toBe('preview');
    expect(recording.issue.value).toBe('limit');
    expect(recording.result.value?.durationMs).toBeGreaterThan(59_000);
    expect(recording.result.value?.durationMs).toBeLessThanOrEqual(60_000);
    expect(deliver).not.toHaveBeenCalled();
    recording.send();
    expect(deliver).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledWith('blob:preview');
    deliver.mockClear();
    await recording.start('voice', 'user', false);
    vi.advanceTimersByTime(1700);
    track.dispatchEvent(new Event('ended'));
    expect(recording.issue.value).toBe('interrupted');
    expect(recording.result.value?.durationMs).toBe(1700);
    expect(deliver).not.toHaveBeenCalled();
    recording.clear();
  });

  it('drops cancelled tracks and recorded data without sending or exposing a preview', async () => {
    const { recording, deliver, track, url } = setup();
    await recording.start('voice', 'user', false);
    recording.clear();
    recording.release();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(url).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
    expect(recording.phase.value).toBe('idle');
  });

  it('preserves a normal release in preview if sending is temporarily unavailable', async () => {
    const { recording, deliver } = setup();
    deliver.mockReturnValueOnce(false);
    await recording.start('voice', 'user', false);
    recording.release();
    expect(recording.phase.value).toBe('preview');
    expect(recording.result.value?.blob.size).toBeGreaterThan(0);
    recording.clear();
  });
});
