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
import sharp from 'sharp';
import { BffProblem } from '../http/bff-problem.js';
import {
  imageType,
  isImage,
} from '../http/image-format.js';
import type { ImageType } from '../http/image-format.js';
import {
  conversationAttachmentContentTypes,
  conversationAttachmentLimits,
  conversationAttachmentVideoDurationMs,
} from './conversation-attachment-policy.js';
import type { ConversationAttachmentKind } from './conversation-attachment-policy.js';

type ProcessedAttachment = { bytes: Buffer; contentType: string; durationMs?: number };
type Track = {
  codec_name?: string;
  codec_type?: string;
  width?: number;
  height?: number;
  duration?: string;
  disposition?: { attached_pic?: number };
};
type VideoProbe = { format?: { duration?: string }; streams?: Track[] };

const imageFormats = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' } as const;
const pngEnd = Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
const mp4Brands = /^(?:isom|iso[2-9]|mp4[12]|avc1|av01|hvc1|hev1|M4V |dash|msd[hi]|msix)$/u;
const supportedVideoCodecs = new Set(['h264', 'hevc', 'av1', 'vp9', 'mpeg4']);
const supportedAudioCodecs = new Set(['aac', 'mp3', 'opus', 'ac3', 'eac3', 'alac']);
const maxVideoDimension = 3840;
const maxVideoPixels = 3840 * 2160;
const exec = promisify(execFile);

function invalid(): never {
  throw new BffProblem('INVALID_REQUEST');
}

function completeImage(bytes: Buffer, type: ImageType) {
  if (bytes.length < 12 || !isImage(bytes, type)) {
    return false;
  }
  if (type === 'image/jpeg') {
    return bytes.readUInt16BE(bytes.length - 2) === 0xffd9;
  }
  if (type === 'image/webp') {
    return bytes.readUInt32LE(4) + 8 === bytes.length;
  }
  return bytes.subarray(-pngEnd.length).equals(pngEnd);
}

async function normalizePhoto(bytes: Buffer, mime: string): Promise<ProcessedAttachment> {
  const type = imageType(mime);
  if (!type || !completeImage(bytes, type)) {
    return invalid();
  }
  try {
    const format = imageFormats[type];
    const photo = sharp(bytes, { limitInputPixels: 40_000_000, failOn: 'warning' }).timeout({ seconds: 10 });
    const metadata = await photo.metadata();
    if (metadata.format !== format || (metadata.pages ?? 1) !== 1) {
      return invalid();
    }
    const normalized = await photo.autoOrient()
      .resize({
        width: 1920,
        height: 1920,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .toFormat(format)
      .toBuffer();
    if (normalized.length > conversationAttachmentLimits.photo) {
      return invalid();
    }
    return { bytes: normalized, contentType: type };
  }
  catch {
    return invalid();
  }
}

function hasPdfEnvelope(bytes: Buffer) {
  if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/u.test(bytes.toString('latin1', 0, 10))) {
    return false;
  }
  const tail = bytes.subarray(-4096).toString('latin1');
  const end = /(?:^|[\r\n])startxref[ \t\r\n\f]+(\d{1,10})[ \t\r\n\f]+%%EOF[ \t\r\n\f]*$/u.exec(tail);
  if (!end) {
    return false;
  }
  const offset = Number(end[1]);
  return offset >= 9 && offset < bytes.length - tail.length + end.index
    && /^(?:xref(?=\s)|\d{1,10}[ \t\r\n]+\d{1,5}[ \t\r\n]+obj(?=\s|<))/u.test(bytes.toString('latin1', offset, offset + 64));
}

async function validatePdf(bytes: Buffer) {
  if (!hasPdfEnvelope(bytes)) {
    return invalid();
  }
  const directory = await mkdtemp(join(tmpdir(), 'tropio-chat-attachment-'));
  try {
    const input = join(directory, 'document.pdf');
    await writeFile(input, bytes, { mode: 0o600 });
    const { stdout, stderr } = await exec('pdfinfo', ['-f', '1', '-l', '1', input], {
      encoding: 'utf8',
      env: { LC_ALL: 'C', PATH: process.env.PATH },
      killSignal: 'SIGKILL',
      maxBuffer: 64 * 1024,
      timeout: 5000,
    }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'EACCES') {
        throw new BffProblem('DEPENDENCY_UNAVAILABLE');
      }
      return invalid();
    });
    const summary = stdout.slice(stdout.lastIndexOf('\nPages:') + 1);
    const dimensions = /^Pages:[ \t]+[1-9]\d*[ \t]*\r?\nEncrypted:[^\r\n]*\r?\nPage[ \t]+1[ \t]+size:[ \t]+(\S+)[ \t]+x[ \t]+(\S+)[ \t]+pts[ \t]*(?:\([^\r\n]*\))?[ \t]*\r?\nPage[ \t]+1[ \t]+rot:/u.exec(summary);
    if (!dimensions || stderr.includes('Infinite loop in xref table')
      || [Number(dimensions[1]), Number(dimensions[2])].some(size => !Number.isFinite(size) || size <= 0)) {
      return invalid();
    }
  }
  finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function hasMp4Brand(bytes: Buffer) {
  if (bytes.length < 16 || bytes.toString('latin1', 4, 8) !== 'ftyp') {
    return false;
  }
  const end = bytes.readUInt32BE(0);
  const major = bytes.toString('latin1', 8, 12);
  if (end < 16 || end > Math.min(bytes.length, 4096) || end % 4 !== 0 || major === 'qt  ') {
    return false;
  }
  if (mp4Brands.test(major)) {
    return true;
  }
  for (let offset = 16; offset < end; offset += 4) {
    if (mp4Brands.test(bytes.toString('latin1', offset, offset + 4))) {
      return true;
    }
  }
  return false;
}

function sourceArgs(path: string) {
  return [
    '-protocol_whitelist', 'file',
    '-format_whitelist', 'mov',
    '-max_alloc', String(64 * 1024 * 1024),
    '-probesize', String(8 * 1024 * 1024),
    '-analyzeduration', '5000000',
    '-max_streams', '8',
    '-max_pixels', '9000000',
    '-threads', '1',
    '-enable_drefs', '0',
    '-use_absolute_path', '0',
    '-f', 'mov',
    '-i', path,
  ];
}

async function runVideoTool(tool: 'ffmpeg' | 'ffprobe', args: string[], timeout: number) {
  try {
    const { stdout } = await exec(tool, args, {
      encoding: 'utf8',
      env: { LANG: 'C', PATH: process.env.PATH },
      killSignal: 'SIGKILL',
      maxBuffer: 128 * 1024,
      timeout,
    });
    return stdout;
  }
  catch (error) {
    const { code, signal, stderr } = error as { code?: string | number; signal?: string; stderr?: string };
    if (signal || code === 'ENOENT' || code === 'EACCES'
      || /unknown encoder|encoder.*not found|unrecognized option|error while loading shared libraries/iu.test(stderr ?? '')) {
      throw new BffProblem('DEPENDENCY_UNAVAILABLE');
    }
    return invalid();
  }
}

async function probeVideo(path: string) {
  const result = await runVideoTool('ffprobe', [
    '-v', 'error',
    ...sourceArgs(path),
    '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height,duration:stream_disposition=attached_pic',
    '-of', 'json',
  ], 10_000);
  try {
    return JSON.parse(result) as VideoProbe;
  }
  catch {
    return invalid();
  }
}

function validateVideo(info: VideoProbe) {
  const streams = info.streams ?? [];
  const videos = streams.filter(track => track.codec_type === 'video' && track.disposition?.attached_pic !== 1);
  const audios = streams.filter(track => track.codec_type === 'audio');
  const [video] = videos;
  const [audio] = audios;
  if (videos.length !== 1 || audios.length > 1 || !supportedVideoCodecs.has(video?.codec_name ?? '')
    || !video?.width || !video.height || video.width * video.height > maxVideoPixels
    || Math.max(video.width, video.height) > maxVideoDimension
    || (audio && !supportedAudioCodecs.has(audio.codec_name ?? ''))) {
    return invalid();
  }

  const durations = [info.format?.duration, video.duration, audio?.duration].map(Number).filter(Number.isFinite);
  if (!durations.length || durations.some(duration => duration <= 0 || duration * 1000 > conversationAttachmentVideoDurationMs)) {
    return invalid();
  }
  return { video, audio, durationMs: Math.max(1, Math.round(Math.max(...durations) * 1000)) };
}

async function normalizeVideo(bytes: Buffer): Promise<ProcessedAttachment> {
  if (!hasMp4Brand(bytes)) {
    return invalid();
  }
  const directory = await mkdtemp(join(tmpdir(), 'tropio-chat-attachment-'));
  try {
    const input = join(directory, 'input.mp4');
    const output = join(directory, 'video.mp4');
    await writeFile(input, bytes, { mode: 0o600 });
    const inputInfo = validateVideo(await probeVideo(input));
    const guard = String(conversationAttachmentVideoDurationMs / 1000 + 0.25);
    await runVideoTool('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror',
      '-filter_threads', '1',
      ...sourceArgs(input),
      '-map', '0:V:0',
      ...(inputInfo.audio ? ['-map', '0:a:0', '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '96k'] : []),
      '-vf', 'scale=w=\'min(iw,1280)\':h=\'min(ih,1280)\':force_original_aspect_ratio=decrease:force_divisible_by=2',
      '-c:v', 'libx264', '-profile:v', 'baseline', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
      '-crf', '24', '-maxrate', '2800k', '-bufsize', '5600k', '-fpsmax', '30',
      '-threads', '1', '-t', guard,
      '-map_metadata', '-1', '-map_metadata:s', '-1', '-map_chapters', '-1',
      '-fs', String(conversationAttachmentLimits.video + 1), '-movflags', '+faststart', output,
    ], 60_000);
    const { size } = await stat(output);
    const saved = validateVideo(await probeVideo(output));
    if (size > conversationAttachmentLimits.video || saved.video.codec_name !== 'h264'
      || (inputInfo.audio ? saved.audio?.codec_name !== 'aac' : Boolean(saved.audio))
      || saved.durationMs + 250 < inputInfo.durationMs) {
      return invalid();
    }
    return { bytes: await readFile(output), contentType: 'video/mp4', durationMs: saved.durationMs };
  }
  finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function processConversationAttachment(
  kind: ConversationAttachmentKind,
  bytes: Buffer,
  contentType: string,
): Promise<ProcessedAttachment> {
  const mime = contentType.split(';', 1)[0]!.trim().toLowerCase();
  const allowed: readonly string[] = conversationAttachmentContentTypes[kind];
  if (!bytes.length || bytes.length > conversationAttachmentLimits[kind] || !allowed.includes(mime)) {
    return invalid();
  }
  if (kind === 'photo') {
    return normalizePhoto(bytes, mime);
  }
  try {
    if (kind === 'pdf') {
      await validatePdf(bytes);
      return { bytes, contentType: mime };
    }
    return await normalizeVideo(bytes);
  }
  catch (error) {
    throw error instanceof BffProblem ? error : new BffProblem('DEPENDENCY_UNAVAILABLE');
  }
}
