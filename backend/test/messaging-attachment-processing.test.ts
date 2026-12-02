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
import sharp from 'sharp';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from 'vitest';
import {
  conversationAttachmentLimits,
  conversationAttachmentTotalLimit,
} from '../src/messaging/conversation-attachment-policy.js';
import { processConversationAttachment } from '../src/messaging/conversation-attachment-processing.js';

function document(stream: boolean, catalog = '<< /Type /Catalog /Pages 2 0 R >>', pages = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>') {
  let contents = stream ? '%PDF-1.5\n' : '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, value] of [
    catalog,
    pages,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] >>',
  ].entries()) {
    offsets.push(contents.length);
    contents += `${index + 1} 0 obj\n${value}\nendobj\n`;
  }
  const xref = contents.length;
  if (stream) {
    const table = Buffer.alloc(5 * 7);
    table.writeUInt16BE(65535, 5);
    for (const [index, offset] of [...offsets, xref].entries()) {
      if (index > 0) {
        table[index * 7] = 1;
        table.writeUInt32BE(offset, index * 7 + 1);
      }
    }
    contents += '4 0 obj\n<< /Type /XRef /Size 5 /Root 1 0 R /W [1 4 2] /Length 35 >>\nstream\n';
    contents += table.toString('latin1') + '\nendstream\nendobj\n';
  }
  else {
    contents += 'xref\n0 4\n0000000000 65535 f \n';
    for (const offset of offsets.slice(1)) {
      contents += `${String(offset).padStart(10, '0')} 00000 n \n`;
    }
    contents += 'trailer\n<< /Size 4 /Root 1 0 R >>\n';
  }
  return Buffer.from(contents + `startxref\n${xref}\n%%EOF\n`, 'latin1');
}

function revisedDocument(stream: boolean, previous = document(stream), title = 'Updated') {
  const contents = previous.toString('latin1');
  const previousXref = Number(/startxref\n(\d+)\n%%EOF\n$/u.exec(contents)![1]);
  const infoId = stream ? 5 : 4;
  const xrefId = infoId + 1;
  const size = stream ? xrefId + 1 : infoId + 1;
  const info = `${infoId} 0 obj\n<< /Title (${title}) >>\nendobj\n`;
  const xref = contents.length + info.length;
  const fields = `/Size ${size} /Root 1 0 R /Info ${infoId} 0 R /Prev ${previousXref}`;
  let section: string;
  if (stream) {
    const table = Buffer.alloc(14);
    table[0] = 1;
    table.writeUInt32BE(contents.length, 1);
    table[7] = 1;
    table.writeUInt32BE(xref, 8);
    section = `${xrefId} 0 obj\n<< /Type /XRef ${fields} /W [1 4 2] /Index [${infoId} 2] /Length 14 >>\nstream\n`
      + table.toString('latin1') + '\nendstream\nendobj\n';
  }
  else {
    section = `xref\n${infoId} 1\n${String(contents.length).padStart(10, '0')} 00000 n \ntrailer\n<< ${fields} >>\n`;
  }
  return Buffer.from(contents + info + section + `startxref\n${xref}\n%%EOF\n`, 'latin1');
}

describe('Messaging attachment processing', () => {
  it('uses the agreed decimal byte limits', () => {
    expect(conversationAttachmentLimits).toEqual({ photo: 10_000_000, pdf: 20_000_000, video: 50_000_000 });
    expect(conversationAttachmentTotalLimit).toBe(100_000_000);
  });

  it.each(['jpeg', 'png', 'webp'] as const)('normalizes %s without changing its type or carrying EXIF orientation', async (format) => {
    const original = await sharp({
      create: {
        width: 20,
        height: 12,
        channels: 3,
        background: '#61a58a',
      },
    }).toFormat(format).withMetadata({ orientation: 6 }).toBuffer();
    const mime = `image/${format}`;
    const result = await processConversationAttachment('photo', original, mime);
    expect(result.contentType).toBe(mime);
    const image = await sharp(result.bytes).metadata();
    expect(image).toMatchObject({ format, width: 12, height: 20 });
    expect(image.exif).toBeUndefined();
    expect(image.orientation).toBeUndefined();
  });

  it('rejects spoofed, incomplete and oversized photos', async () => {
    const original = await sharp({
      create: {
        width: 4,
        height: 4,
        channels: 3,
        background: '#61a58a',
      },
    }).png().toBuffer();
    for (const [bytes, type] of [
      [original, 'image/jpeg'],
      [original.subarray(0, original.length - 8), 'image/png'],
      [Buffer.alloc(10_000_001), 'image/png'],
    ] as const) {
      await expect(processConversationAttachment('photo', bytes, type)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    }
  });

  it.each([false, true])('accepts a PDF with the original bytes using an xref stream: %s', async (stream) => {
    const original = document(stream);
    const result = await processConversationAttachment('pdf', original, 'application/pdf');
    expect(result).toEqual({ bytes: original, contentType: 'application/pdf' });
  });

  it.each([false, true])('accepts a PDF with the catalog object in a previous xref section using a stream: %s', async (stream) => {
    const original = revisedDocument(stream);
    await expect(processConversationAttachment('pdf', original, 'application/pdf')).resolves.toEqual({
      bytes: original,
      contentType: 'application/pdf',
    });
  });

  it('accepts a linearized PDF whose first-page trailer points forward to the main xref', async () => {
    const header = '%PDF-1.4\n4 0 obj\n<< /Linearized 1 >>\nendobj\n';
    const base = document(false).toString('latin1');
    const objects = base.slice(base.indexOf('1 0 obj'), base.indexOf('xref'));
    const section = 'xref\n4 1\n0000000009 00000 n \ntrailer\n<< /Size 5 /Root 1 0 R /Prev ';
    const firstTrailerEnd = ' >>\nstartxref\n0\n%%EOF\n';
    const mainOffset = header.length + section.length + 10 + firstTrailerEnd.length + objects.length;
    const main = 'xref\n0 4\n0000000000 65535 f \n' + [1, 2, 3].map((id) => {
      const offset = mainOffset - objects.length + objects.indexOf(`${id} 0 obj`);
      return `${String(offset).padStart(10, '0')} 00000 n \n`;
    }).join('') + `trailer\n<< /Size 5 >>\nstartxref\n${header.length}\n%%EOF\n`;
    const bytes = Buffer.from(header + section + String(mainOffset).padStart(10, '0') + firstTrailerEnd + objects + main, 'latin1');
    await expect(processConversationAttachment('pdf', bytes, 'application/pdf')).resolves.toEqual({
      bytes,
      contentType: 'application/pdf',
    });
  });

  it.each([false, true])('rejects a PDF without a top-level catalog reference with xref stream: %s', async (stream) => {
    for (const replacement of ['', '/Root 0 0 R', '/Info << /Root 1 0 R >>', '/Info (fake /Root 1 0 R)', '%/Root 1 0 R\n']) {
      const invalid = Buffer.from(document(stream).toString('latin1').replace('/Root 1 0 R', replacement), 'latin1');
      await expect(processConversationAttachment('pdf', invalid, 'application/pdf')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    }
  });

  it.each([false, true])('rejects a PDF without a readable page with xref stream: %s', async (stream) => {
    const catalog = '<< /Type /Catalog /Pages 2 0 R >>';
    const unresolvedRoot = Buffer.from(document(stream).toString('latin1').replace('/Root 1 0 R', '/Root 99 0 R'), 'latin1');
    for (const invalid of [
      unresolvedRoot,
      document(stream, '123'),
      document(stream, '<< /Type /Catalog >>'),
      document(stream, '<< /Type /Catalog /Pages 99 0 R >>'),
      document(stream, catalog, '<< /Type /Pages /Kids [99 0 R] /Count 1 >>'),
      document(stream, catalog, '<< /Type /Pages /Kids [] /Count 1 >>'),
    ]) {
      await expect(processConversationAttachment('pdf', invalid, 'application/pdf')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    }
  });

  it('uses the PDF page dimensions rather than page-like text in file metadata', async () => {
    const catalog = '<< /Type /Catalog /Pages 2 0 R >>';
    const noPages = document(false, catalog, '<< /Type /Pages /Kids [] /Count 1 >>');
    const title = 'Title\nPages: 1\nEncrypted: no\nPage 1 size: 200 x 300 pts\nPage 1 rot: 0';
    await expect(processConversationAttachment('pdf', revisedDocument(false, noPages, title), 'application/pdf')).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
  });

  it('rejects a looping Prev offset and an incremental PDF without a catalog in any trailer', async () => {
    const original = revisedDocument(false).toString('latin1');
    const finalXref = /startxref\n(\d+)\n%%EOF\n$/u.exec(original)![1];
    const previous = Buffer.from(document(false).toString('latin1').replace('/Root 1 0 R', ''), 'latin1');
    const withoutCatalog = revisedDocument(false, previous).toString('latin1').replace('/Root 1 0 R', '');
    for (const invalid of [
      Buffer.from(withoutCatalog, 'latin1'),
      Buffer.from(original.replace(/\/Prev \d+/u, `/Prev ${finalXref}`), 'latin1'),
    ]) {
      await expect(processConversationAttachment('pdf', invalid, 'application/pdf')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    }
  });

  it('accepts the Grove meeting PDF fixture', async () => {
    const original = await readFile(new URL('../../fixtures/demo/media/grove-meeting.pdf', import.meta.url));
    await expect(processConversationAttachment('pdf', original, 'application/pdf')).resolves.toEqual({
      bytes: original,
      contentType: 'application/pdf',
    });
  });

  it('rejects disguised and malformed PDF files', async () => {
    const original = document(false);
    for (const bytes of [
      Buffer.from('%PDF-1.4\n<html>not a PDF</html>\n%%EOF'),
      Buffer.from(original.toString('latin1').replace(/startxref\n\d+/, 'startxref\n999999'), 'latin1'),
      Buffer.concat([original, Buffer.from('<html>trailing payload</html>')]),
    ]) {
      await expect(processConversationAttachment('pdf', bytes, 'application/pdf')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    }
    await expect(processConversationAttachment('pdf', original, 'image/png')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  });
});

const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
const ffprobe = spawnSync('ffprobe', ['-version']).status === 0;

describe.runIf(ffmpeg && ffprobe)('Messaging MP4 attachment processing', () => {
  let directory: string;

  async function record(name: string, args: string[]) {
    const path = join(directory, name);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args, path]);
    return readFile(path);
  }

  async function inspect(name: string, bytes: Buffer) {
    const path = join(directory, name);
    await writeFile(path, bytes);
    return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path], { encoding: 'utf8' })) as {
      streams: { codec_name: string; width?: number; height?: number; display_aspect_ratio?: string }[];
      format: { tags?: Record<string, string> };
    };
  }

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'tropio-chat-attachment-test-'));
  });

  afterAll(async () => {
    if (directory) {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it('normalizes wide MP4 video to H.264 with AAC, keeps its ratio and places the index first', async () => {
    const original = await record('wide.mp4', [
      '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=10:d=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-vf', 'setsar=2/1', '-c:v', 'mpeg4', '-c:a', 'aac',
      '-metadata', 'location=+56.4880+084.9510/',
    ]);
    const result = await processConversationAttachment('video', original, 'video/mp4');
    const normalized = await inspect('wide-normalized.mp4', result.bytes);
    expect(result).toMatchObject({ contentType: 'video/mp4', durationMs: expect.any(Number) });
    expect(normalized.streams).toEqual([
      expect.objectContaining({ codec_name: 'h264', display_aspect_ratio: '8:3' }),
      expect.objectContaining({ codec_name: 'aac' }),
    ]);
    expect(normalized.format.tags?.location).toBeUndefined();
    expect(result.bytes.indexOf('moov')).toBeGreaterThan(0);
    expect(result.bytes.indexOf('moov')).toBeLessThan(result.bytes.indexOf('mdat'));
  });

  it('keeps portrait video playable without requiring a sound track', async () => {
    const original = await record('portrait.mp4', [
      '-f', 'lavfi', '-i', 'testsrc2=s=240x320:r=10:d=1', '-c:v', 'libx264',
    ]);
    const result = await processConversationAttachment('video', original, 'video/mp4');
    expect((await inspect('portrait-normalized.mp4', result.bytes)).streams).toEqual([
      expect.objectContaining({ codec_name: 'h264', width: 240, height: 320 }),
    ]);
  });

  it('rejects overlong video and an audio-only MP4', async () => {
    const long = await record('long.mp4', [
      '-f', 'lavfi', '-i', 'color=black:s=16x16:r=1:d=121', '-c:v', 'libx264',
    ]);
    const audio = await record('audio.m4a', [
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac',
    ]);
    for (const bytes of [long, audio, Buffer.from('not an MP4')]) {
      await expect(processConversationAttachment('video', bytes, 'video/mp4')).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    }
  });

  it('accepts video exactly at the two-minute duration limit', async () => {
    const original = await record('two-minutes.mp4', [
      '-f', 'lavfi', '-i', 'color=black:s=16x16:r=1:d=120', '-c:v', 'libx264',
    ]);
    const result = await processConversationAttachment('video', original, 'video/mp4');
    expect(result.durationMs).toBe(120_000);
  });
});
