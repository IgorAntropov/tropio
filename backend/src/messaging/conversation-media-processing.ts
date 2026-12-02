import { execFile } from 'node:child_process';
import {
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';
import { BffProblem } from '../http/bff-problem.js';

type Kind = 'voice' | 'video';
type Container = 'mov' | 'matroska';
type Track = { codec_type?: string; codec_name?: string; width?: number; height?: number };
type Probe = { format?: { duration?: string }; streams?: Track[] };

export const conversationMediaLimits = {
  voice: { maxBytes: 16 * 1024 * 1024, durationMs: 180_000 },
  video: { maxBytes: 48 * 1024 * 1024, durationMs: 60_000 },
} as const;

const waveSampleRate = 8000;
const waveBands = 32;
const maxInputPixels = 1920 * 1080;
const probeOptions = [
  '-protocol_whitelist', 'file',
  '-max_alloc', String(64 * 1024 * 1024),
  '-probesize', String(8 * 1024 * 1024),
  '-analyzeduration', '5000000',
  '-max_pixels', String(2304 * 1216),
];
const execution = promisify(execFile);
const concurrentLimit = 2;
let active = 0;

function invalid(): never {
  throw new BffProblem('INVALID_REQUEST');
}

async function run(tool: 'ffmpeg' | 'ffprobe', args: string[], maxBuffer: number, timeout: number) {
  try {
    const { stdout } = await execution(tool, args, {
      encoding: 'buffer',
      env: { LANG: 'C', PATH: process.env.PATH },
      killSignal: 'SIGKILL',
      maxBuffer,
      timeout,
    });
    return stdout;
  }
  catch (error) {
    const { code, signal, stderr } = error as { code?: string | number; signal?: string; stderr?: Buffer };
    const diagnostic = stderr?.toString('utf8') ?? '';
    if (signal || code === 'ENOENT' || code === 'EACCES'
      || /unknown encoder|encoder.*not found|unrecognized option|error while loading shared libraries/iu.test(diagnostic)) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    invalid();
  }
}

function mp4Input(bytes: Buffer) {
  return bytes.length >= 16
    && bytes.toString('latin1', 4, 8) === 'ftyp'
    && bytes.readUInt32BE(0) >= 16
    && bytes.readUInt32BE(0) <= bytes.length;
}

function ebmlSize(bytes: Buffer, offset: number, end: number) {
  const prefix = bytes[offset] ?? 0;
  const width = Math.clz32(prefix) - 23;
  if (width < 1 || width > 8 || offset + width > end) {
    return;
  }
  let value = prefix & (0xff >> width);
  for (let index = 1; index < width; index++) {
    value = value * 256 + bytes[offset + index]!;
  }
  if (Number.isSafeInteger(value) && value !== 2 ** (7 * width) - 1) {
    return { value, offset: offset + width };
  }
}

function webmInput(bytes: Buffer) {
  if (bytes.length < 8 || bytes.readUInt32BE(0) !== 0x1a45dfa3) {
    return false;
  }
  const header = ebmlSize(bytes, 4, bytes.length);
  if (!header || header.offset + header.value > Math.min(bytes.length, 1024)) {
    return false;
  }
  const end = header.offset + header.value;
  let offset = header.offset;
  while (offset < end) {
    const idWidth = Math.clz32(bytes[offset]!) - 23;
    if (idWidth < 1 || idWidth > 4 || offset + idWidth >= end) {
      return false;
    }
    const id = bytes.readUIntBE(offset, idWidth);
    const element = ebmlSize(bytes, offset + idWidth, end);
    if (!element || element.offset + element.value > end) {
      return false;
    }
    offset = element.offset + element.value;
    if (id === 0x4282) {
      return element.value === 4 && bytes.toString('latin1', element.offset, offset) === 'webm';
    }
  }
  return false;
}

function inputFormat(kind: Kind, bytes: Buffer, contentType: string): Container {
  const mime = contentType.split(';', 1)[0]?.trim().toLowerCase();
  const mediaType = kind === 'voice' ? 'audio' : 'video';
  if (mime === mediaType + '/mp4' && mp4Input(bytes)) {
    return 'mov';
  }
  if (mime === mediaType + '/webm' && webmInput(bytes)) {
    return 'matroska';
  }
  return invalid();
}

function sourceOptions(container: Container, path: string) {
  return [
    ...probeOptions,
    '-format_whitelist', container,
    '-f', container,
    ...(container === 'mov' ? ['-enable_drefs', '0', '-use_absolute_path', '0'] : []),
    '-i', path,
  ];
}

async function inspect(container: Container, path: string) {
  const bytes = await run('ffprobe', [
    '-v', 'error',
    ...sourceOptions(container, path),
    '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height',
    '-of', 'json',
  ], 64 * 1024, 10_000);
  try {
    return JSON.parse(bytes.toString('utf8')) as Probe;
  }
  catch {
    return invalid();
  }
}

function validateTracks(info: Probe, kind: Kind, container: Container) {
  const streams = info.streams ?? [];
  const voice = streams.find(track => track.codec_type === 'audio');
  const video = streams.find(track => track.codec_type === 'video');
  const audioCodec = container === 'mov' ? ['aac', 'opus'] : ['opus', 'vorbis'];
  const videoCodec = container === 'mov' ? ['h264', 'hevc', 'av1'] : ['vp8', 'vp9', 'av1'];
  if (!voice?.codec_name || !audioCodec.includes(voice.codec_name) || streams.length !== (kind === 'voice' ? 1 : 2)) {
    invalid();
  }
  if (kind === 'video' && (!video?.codec_name || !videoCodec.includes(video.codec_name) || !video.width || !video.height
    || video.width * video.height > maxInputPixels || Math.max(video.width, video.height) > 1920)) {
    invalid();
  }
}

function waveform(pcm: Buffer) {
  const sampleCount = Math.floor(pcm.length / 2);
  if (!sampleCount) {
    return invalid();
  }
  const peaks = Array.from({ length: waveBands }, () => 0);
  for (let sample = 0; sample < sampleCount; sample++) {
    const band = Math.floor(sample * waveBands / sampleCount);
    peaks[band] = Math.max(peaks[band]!, Math.abs(pcm.readInt16LE(sample * 2)));
  }
  const max = Math.max(1, ...peaks);
  return peaks.map(peak => Math.round(100 * peak / max));
}

async function normalize(kind: Kind, container: Container, path: string, output: string) {
  const maxSeconds = conversationMediaLimits[kind].durationMs / 1000;
  const guard = String(maxSeconds + 0.25);
  const audio = [
    '-map', '0:a:0',
    '-c:a', 'aac', '-ac', '1', '-ar', '48000', '-b:a', '64k',
  ];
  const video = kind === 'video'
    ? [
        '-map', '0:v:0',
        '-vf', 'crop=min(iw\\,ih):min(iw\\,ih),scale=480:480:flags=bilinear,setsar=1,fps=25',
        '-c:v', 'libx264', '-profile:v', 'baseline', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
        '-crf', '25', '-maxrate', '1800k', '-bufsize', '3600k',
      ]
    : [];
  const wave = kind === 'voice'
    ? [
        '-map', '0:a:0', '-t', guard, '-ac', '1', '-ar', String(waveSampleRate), '-f', 's16le', 'pipe:1',
      ]
    : [];

  return run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror',
    '-filter_threads', '1', '-threads', '1',
    ...sourceOptions(container, path),
    ...video, ...audio, '-threads', '1', '-t', guard,
    '-map_metadata', '-1', '-map_metadata:s', '-1', '-map_chapters', '-1',
    '-fs', String(conversationMediaLimits[kind].maxBytes + 1),
    '-movflags', '+faststart', output,
    ...wave,
  ], 64 * 1024 + Math.ceil(2 * waveSampleRate * (kind === 'voice' ? maxSeconds + 1 : 0)), 45_000);
}

export async function processConversationMedia(kind: Kind, bytes: Buffer, contentType: string) {
  const limits = conversationMediaLimits[kind];
  if (!bytes.length || bytes.length > limits.maxBytes) {
    invalid();
  }
  const container = inputFormat(kind, bytes, contentType);
  if (active >= concurrentLimit) {
    throw new BffProblem('DEPENDENCY_UNAVAILABLE', { retryAfter: 1 });
  }
  active++;
  try {
    const directory = await mkdtemp(join(tmpdir(), 'tropio-chat-media-'));
    try {
      const path = join(directory, 'capture');
      const output = join(directory, kind === 'voice' ? 'recording.m4a' : 'recording.mp4');
      await writeFile(path, bytes, { mode: 0o600 });
      const input = await inspect(container, path);
      validateTracks(input, kind, container);
      const declared = Number(input.format?.duration);
      if (Number.isFinite(declared) && (declared <= 0 || declared * 1000 > limits.durationMs)) {
        invalid();
      }
      const pcm = await normalize(kind, container, path, output);
      const info = await inspect('mov', output);
      const durationMs = Math.round(Number(info.format?.duration) * 1000);
      if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > limits.durationMs) {
        invalid();
      }
      validateTracks(info, kind, 'mov');
      const format = kind === 'voice' ? 'audio/mp4' : 'video/mp4';
      if ((await stat(output)).size > limits.maxBytes) {
        invalid();
      }
      return {
        bytes: await readFile(output),
        contentType: format,
        durationMs,
        ...(kind === 'voice' ? { waveform: waveform(pcm) } : {}),
      } as const;
    }
    finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  catch (error) {
    throw error instanceof BffProblem ? error : new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
  finally {
    active--;
  }
}
