import {
  execFileSync,
  spawnSync,
} from 'node:child_process';
import {
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';
import { processConversationMedia } from '../src/messaging/conversation-media-processing.js';

const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ffprobe = spawnSync('ffprobe', ['-version']).status === 0;

describe.runIf(ffmpeg && ffprobe)('Messaging media processing', { timeout: 30_000 }, () => {
  let directory: string;
  let voice: Buffer;
  let video: Buffer;

  function record(name: string, args: string[]) {
    const path = join(directory, name);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args, path]);
    return readFile(path);
  }

  async function inspect(name: string, bytes: Buffer) {
    const path = join(directory, name);
    await writeFile(path, bytes);
    return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', path], { encoding: 'utf8' })) as {
      streams: { codec_name: string; width?: number; height?: number }[];
    };
  }

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'tropio-media-test-'));
    voice = await record('voice.webm', [
      '-f', 'lavfi', '-i', 'sine=frequency=350:duration=1',
      '-c:a', 'libopus', '-live', '1',
    ]);
    video = await record('video.mp4', [
      '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=10:d=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:v', 'libx264', '-c:a', 'aac', '-metadata', 'title=Камера',
    ]);
  });

  afterAll(async () => {
    if (directory) {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it('normalizes browser WebM voice with no declared duration and produces a bounded waveform', async () => {
    const result = await processConversationMedia('voice', voice, 'audio/webm;codecs=opus');
    expect(result.contentType).toBe('audio/mp4');
    expect(result.durationMs).toBeGreaterThanOrEqual(990);
    expect(result.durationMs).toBeLessThan(1100);
    expect(result.waveform).toHaveLength(32);
    expect(result.waveform?.every(value => Number.isInteger(value) && value >= 0 && value <= 100)).toBe(true);
    expect(result.waveform?.some(value => value > 0)).toBe(true);
    const normalized = await inspect('voice-output.m4a', result.bytes);
    expect(normalized.streams.map(track => track.codec_name)).toEqual(['aac']);
  });

  it('normalizes an MP4 to square H.264 and AAC with the index before the media payload', async () => {
    const result = await processConversationMedia('video', video, 'video/mp4');
    expect(result.contentType).toBe('video/mp4');
    expect(result.waveform).toBeUndefined();
    const normalized = await inspect('video-output.mp4', result.bytes);
    expect(normalized.streams).toEqual([
      expect.objectContaining({ codec_name: 'h264', width: 480, height: 480 }),
      expect.objectContaining({ codec_name: 'aac' }),
    ]);
    const index = result.bytes.indexOf('moov');
    expect(index).toBeGreaterThan(0);
    expect(index).toBeLessThan(result.bytes.indexOf('mdat'));
  });

  it('normalizes a browser WebM with VP8 video and Opus audio', async () => {
    const round = await record('video.webm', [
      '-f', 'lavfi', '-i', 'testsrc2=s=240x320:r=20:d=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:v', 'libvpx', '-c:a', 'libopus', '-live', '1',
    ]);
    const result = await processConversationMedia('video', round, 'video/webm;codecs=vp8,opus');
    expect(result.durationMs).toBeGreaterThanOrEqual(990);
    expect(result.durationMs).toBeLessThan(1100);
    expect((await inspect('webm-output.mp4', result.bytes)).streams).toEqual([
      expect.objectContaining({ codec_name: 'h264', width: 480, height: 480 }),
      expect.objectContaining({ codec_name: 'aac' }),
    ]);
  });

  it('rejects spoofed MIME, wrong track combinations, malformed files and oversize inputs', async () => {
    const matroska = await record('voice.mka', [
      '-f', 'lavfi', '-i', 'sine=frequency=350:duration=1', '-c:a', 'libopus',
    ]);
    const multiTrack = await record('multiple.webm', [
      '-f', 'lavfi', '-i', 'sine=frequency=350:duration=1',
      '-map', '0:a', '-map', '0:a', '-c:a', 'libopus',
    ]);
    for (const [kind, bytes, type] of [
      ['voice', voice, 'audio/mp4'],
      ['video', voice, 'video/webm'],
      ['voice', video, 'audio/mp4'],
      ['voice', matroska, 'audio/webm'],
      ['voice', multiTrack, 'audio/webm'],
      ['voice', Buffer.from('not a recording'), 'audio/webm'],
      ['voice', Buffer.alloc(16 * 1024 * 1024 + 1), 'audio/mp4'],
    ] as const) {
      await expect(processConversationMedia(kind, bytes, type)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    }
  });

  it('rejects clips past the voice and video limits', async () => {
    const overVoice = await record('long-voice.m4a', [
      '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '181', '-c:a', 'aac',
    ]);
    await expect(processConversationMedia('voice', overVoice, 'audio/mp4')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    const overLiveVoice = await record('long-live-voice.webm', [
      '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '181', '-c:a', 'libopus', '-live', '1',
    ]);
    await expect(processConversationMedia('voice', overLiveVoice, 'audio/webm')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    const overVideo = await record('long-video.mp4', [
      '-f', 'lavfi', '-i', 'color=black:s=16x16:r=1:d=61',
      '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '61', '-c:v', 'libx264', '-c:a', 'aac',
    ]);
    await expect(processConversationMedia('video', overVideo, 'video/mp4')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  });
});
