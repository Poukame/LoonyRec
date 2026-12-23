import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';

/**
 * Parses a `Range: bytes=…` header for a file of `size` bytes.
 * null = no header (serve the whole file), 'invalid' = malformed, multiple ranges or not satisfiable.
 */
export function parseByteRange(header: string | null, size: number): { start: number; end: number } | null | 'invalid' {
  if (header === null) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'invalid';
  let start: number;
  let end: number;
  if (m[1] === '') { // suffix: the last N bytes
    const n = Number(m[2]);
    if (n === 0) return 'invalid';
    start = Math.max(size - n, 0);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

/** Serves one local mp4 with byte-range support (the <video> element needs it to seek). */
export async function serveVideo(path: string, rangeHeader: string | null): Promise<Response> {
  const size = await stat(path).then((s) => s.size, () => -1);
  if (size < 0) return new Response('not found', { status: 404 });
  const headers: Record<string, string> = {
    'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes',
    // The editor passes the sound through Web Audio (volume above 100 %): without this it would be silenced.
    'Access-Control-Allow-Origin': '*',
  };
  if (size === 0) return new Response(null, { status: 200, headers: { ...headers, 'Content-Length': '0' } });
  const range = parseByteRange(rangeHeader, size);
  if (range === 'invalid') return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
  const { start, end } = range ?? { start: 0, end: size - 1 };
  headers['Content-Length'] = String(end - start + 1);
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  const body = Readable.toWeb(createReadStream(path, { start, end })) as unknown as ReadableStream;
  return new Response(body, { status: range ? 206 : 200, headers });
}
