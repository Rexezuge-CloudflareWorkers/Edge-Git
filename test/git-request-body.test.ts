import { describe, expect, it } from 'vitest';
import { BadRequestError, UnsupportedMediaTypeError } from '@rexezuge/errors';
import { readGitBody } from '@/workers/routes/RouteInput';

// `git` gzips a fetch request over 1 KiB and keeps the media type, so the route has to inflate it itself.

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function post(body: BodyInit | null, headers: Record<string, string> = {}): Request {
  return new Request('https://git.example.com/a/b/git-upload-pack', { method: 'POST', body, headers });
}

const read = async (request: Request, maxBytes: number): Promise<Uint8Array> => (await readGitBody(request, maxBytes)) as Uint8Array;
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe('readGitBody', () => {
  it('returns an unencoded body as is, with or without an explicit identity coding', async () => {
    expect(text(await read(post('0000'), 1024))).toBe('0000');
    expect(text(await read(post('0000', { 'Content-Encoding': 'identity' }), 1024))).toBe('0000');
  });

  it.each(['gzip', 'GZIP', 'x-gzip'])('inflates a %s body', async (coding) => {
    const payload = new TextEncoder().encode('0014command=ls-refs\n00010000'.repeat(100));
    const out = await read(post((await gzip(payload)) as BodyInit, { 'Content-Encoding': coding }), 1_000_000);
    expect(out).toEqual(payload);
  });

  it('answers an empty gzip request with an empty body', async () => {
    expect((await read(new Request('https://x/a', { method: 'POST', headers: { 'Content-Encoding': 'gzip' } }), 10)).byteLength).toBe(0);
  });

  it('answers null past the ceiling so the caller answers 413, for an inflated body (a gzip bomb) and a plain one', async () => {
    const bomb = await gzip(new Uint8Array(8 * 1024 * 1024));
    expect(bomb.byteLength).toBeLessThan(64 * 1024);
    expect(await readGitBody(post(bomb as BodyInit, { 'Content-Encoding': 'gzip' }), 1024)).toBeNull();
    expect(await readGitBody(post('x'.repeat(2048)), 1024)).toBeNull();
    // The ceiling is inclusive: a body of exactly `maxBytes` is read whole.
    expect((await readGitBody(post('x'.repeat(1024)), 1024))?.byteLength).toBe(1024);
  });

  it('refuses a body that is not gzip with 400 and a coding that is not gzip with 415', async () => {
    await expect(read(post('not gzip at all', { 'Content-Encoding': 'gzip' }), 1024)).rejects.toBeInstanceOf(BadRequestError);
    const truncated = (await gzip(new TextEncoder().encode('0000'.repeat(500)))).slice(0, 14);
    await expect(read(post(truncated as BodyInit, { 'Content-Encoding': 'gzip' }), 1024)).rejects.toBeInstanceOf(BadRequestError);
    await expect(read(post('x', { 'Content-Encoding': 'br' }), 1024)).rejects.toBeInstanceOf(UnsupportedMediaTypeError);
  });
});
