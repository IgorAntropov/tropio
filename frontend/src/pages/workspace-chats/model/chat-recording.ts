import {
  ref,
  shallowRef,
} from 'vue';

export type ChatRecordingKind = 'voice' | 'video';
export type ChatCamera = 'user' | 'environment';
export type CapturedChatRecording = { kind: ChatRecordingKind; blob: Blob; durationMs: number };
export type RecordingIssue = 'unsupported' | 'permission' | 'interrupted' | 'limit' | 'empty';
type RecordingPhase = 'idle' | 'requesting' | 'holding' | 'locked' | 'paused' | 'finishing' | 'preview';
type Recorder = Pick<MediaRecorder, 'addEventListener' | 'mimeType' | 'pause' | 'resume' | 'start' | 'state' | 'stop'>;

export type RecorderEnvironment = {
  capture: (kind: ChatRecordingKind, camera: ChatCamera) => Promise<MediaStream>;
  build: (kind: ChatRecordingKind, stream: MediaStream) => Recorder;
  now: () => number;
  url: (blob: Blob) => string;
  revoke: (url: string) => void;
};

type Session = {
  kind: ChatRecordingKind;
  locked: boolean;
  elapsed: number;
  resumedAt?: number;
  abort: AbortController;
  deadline?: ReturnType<typeof setTimeout>;
  timer?: ReturnType<typeof setInterval>;
  finishTimer?: ReturnType<typeof setTimeout>;
  recorder?: Recorder;
  stream?: MediaStream;
  intent?: 'send' | 'preview';
  chunks: Blob[];
};

const maxDuration = { voice: 180_000, video: 60_000 };
const encodingHeadroomMs = 150;
const mimeTypes = {
  voice: ['audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm'],
  video: ['video/webm;codecs=vp8,opus', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm'],
};

function releaseStream(stream: MediaStream | undefined) {
  stream?.getTracks().forEach(track => track.stop());
}

export function recordingGesture(x: number, y: number) {
  if (x <= -64 && Math.abs(x) >= Math.abs(y)) {
    return 'cancel';
  }
  if (y <= -64) {
    return 'lock';
  }
}

export function formatRecordingTime(milliseconds: number) {
  const seconds = Math.floor(Math.max(0, milliseconds) / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export function createChatRecorder(environment: RecorderEnvironment, deliver: (recording: CapturedChatRecording) => boolean) {
  const phase = ref<RecordingPhase>('idle');
  const issue = ref<RecordingIssue>();
  const durationMs = ref(0);
  const stream = shallowRef<MediaStream>();
  const result = shallowRef<CapturedChatRecording & { url: string }>();
  let active: Session | undefined;

  function elapsed(session: Session) {
    return Math.min(maxDuration[session.kind], session.elapsed + (session.resumedAt === undefined
      ? 0
      : Math.max(0, environment.now() - session.resumedAt)));
  }

  function pauseClock(session: Session) {
    session.elapsed = elapsed(session);
    session.resumedAt = undefined;
    durationMs.value = session.elapsed;
    clearTimeout(session.deadline);
    clearInterval(session.timer);
  }

  function retire(session: Session) {
    pauseClock(session);
    clearTimeout(session.finishTimer);
    session.abort.abort();
    releaseStream(session.stream);
    active = undefined;
    stream.value = undefined;
  }

  function clear() {
    if (active) {
      const session = active;
      retire(session);
      if (session.recorder && session.recorder.state !== 'inactive') {
        session.recorder.stop();
      }
    }
    if (result.value) {
      environment.revoke(result.value.url);
      result.value = undefined;
    }
    durationMs.value = 0;
    phase.value = 'idle';
    issue.value = undefined;
  }

  function complete(session: Session) {
    if (active !== session) {
      return;
    }
    if (!session.intent) {
      issue.value = 'interrupted';
    }
    retire(session);
    const blob = new Blob(session.chunks, { type: session.recorder?.mimeType || session.chunks[0]?.type });
    if (!blob.size) {
      phase.value = 'idle';
      issue.value ??= 'empty';
      return;
    }
    const recording = { kind: session.kind, durationMs: Math.max(1, Math.round(session.elapsed)), blob };
    if (session.intent === 'send' && deliver(recording)) {
      phase.value = 'idle';
      durationMs.value = 0;
      return;
    }
    result.value = { ...recording, url: environment.url(blob) };
    phase.value = 'preview';
  }

  function finish(intent: 'send' | 'preview', reason?: RecordingIssue) {
    const session = active;
    if (!session) {
      return;
    }
    if (reason) {
      issue.value = reason;
      session.intent = 'preview';
    }
    if (phase.value === 'finishing') {
      return;
    }
    if (!session.recorder) {
      clear();
      issue.value = reason;
      return;
    }
    session.intent = reason ? 'preview' : intent;
    pauseClock(session);
    phase.value = 'finishing';
    if (session.recorder.state === 'inactive') {
      complete(session);
      return;
    }
    session.finishTimer = setTimeout(() => complete(session), 3000);
    session.recorder.stop();
  }

  function startClock(session: Session) {
    session.resumedAt = environment.now();
    session.timer = setInterval(() => {
      durationMs.value = elapsed(session);
    }, 100);
    session.deadline = setTimeout(() => finish('preview', 'limit'), maxDuration[session.kind] - session.elapsed - encodingHeadroomMs);
  }

  async function start(kind: ChatRecordingKind, camera: ChatCamera, locked: boolean) {
    if (phase.value !== 'idle') {
      return;
    }
    issue.value = undefined;
    durationMs.value = 0;
    const session: Session = {
      kind,
      locked,
      elapsed: 0,
      abort: new AbortController(),
      chunks: [],
    };
    active = session;
    phase.value = 'requesting';
    try {
      const source = await environment.capture(kind, camera);
      if (active !== session) {
        releaseStream(source);
        return;
      }
      session.stream = source;
      const recorder = session.recorder = environment.build(kind, source);
      const { signal } = session.abort;
      recorder.addEventListener('dataavailable', (event) => {
        const { data } = event as BlobEvent;
        if (data.size) {
          session.chunks.push(data);
        }
      }, { signal });
      recorder.addEventListener('stop', () => complete(session), { signal });
      recorder.addEventListener('error', () => {
        issue.value = 'interrupted';
        session.intent = 'preview';
        if (phase.value === 'requesting') {
          clear();
          issue.value = 'empty';
          return;
        }
        pauseClock(session);
        clearTimeout(session.finishTimer);
        phase.value = 'finishing';
        session.finishTimer = setTimeout(() => complete(session), 3000);
      }, { signal });
      for (const track of source.getTracks()) {
        track.addEventListener('ended', () => finish('preview', 'interrupted'), { signal });
      }
      recorder.start(250);
      stream.value = source;
      phase.value = session.locked ? 'locked' : 'holding';
      startClock(session);
    }
    catch (error) {
      if (active === session) {
        clear();
        issue.value = error instanceof DOMException && error.name === 'NotSupportedError' ? 'unsupported' : 'permission';
      }
    }
  }

  function release() {
    if (active && !active.locked) {
      if (phase.value === 'requesting') {
        clear();
      }
      else if (phase.value === 'holding') {
        finish('send');
      }
    }
  }

  function lock() {
    if (active && (phase.value === 'requesting' || phase.value === 'holding')) {
      active.locked = true;
      if (phase.value === 'holding') {
        phase.value = 'locked';
      }
      return true;
    }
    return false;
  }

  function togglePause() {
    if (!active?.recorder) {
      return;
    }
    if (phase.value === 'locked' && active.recorder.state === 'recording') {
      active.recorder.pause();
      pauseClock(active);
      phase.value = 'paused';
    }
    else if (phase.value === 'paused' && active.recorder.state === 'paused') {
      active.recorder.resume();
      startClock(active);
      phase.value = 'locked';
    }
  }

  function preview() {
    if (phase.value === 'locked' || phase.value === 'paused') {
      finish('preview');
    }
  }

  function sendPreview() {
    const capture = result.value;
    if (capture && deliver({ kind: capture.kind, durationMs: capture.durationMs, blob: capture.blob })) {
      clear();
    }
  }

  function interrupt() {
    finish('preview', 'interrupted');
  }

  return {
    phase,
    issue,
    durationMs,
    stream,
    result,
    start,
    release,
    lock,
    togglePause,
    preview,
    sendPreview,
    clear,
    interrupt,
  };
}

export const browserRecorderEnvironment: RecorderEnvironment = {
  capture(kind, camera) {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder !== 'function') {
      return Promise.reject(new DOMException('Media capture unavailable', 'NotSupportedError'));
    }
    return navigator.mediaDevices.getUserMedia({
      audio: true,
      video: kind === 'video' && {
        facingMode: { ideal: camera },
        width: { ideal: 480, max: 720 },
        height: { ideal: 480, max: 720 },
        frameRate: { ideal: 24, max: 30 },
      },
    });
  },
  build(kind, stream) {
    const mimeType = mimeTypes[kind].find(candidate => MediaRecorder.isTypeSupported(candidate));
    if (!mimeType) {
      throw new DOMException('Media recording format unavailable', 'NotSupportedError');
    }
    return new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64_000, ...(kind === 'video' && { videoBitsPerSecond: 1_200_000 }) });
  },
  now: () => performance.now(),
  url: blob => URL.createObjectURL(blob),
  revoke: url => URL.revokeObjectURL(url),
};
