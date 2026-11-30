import { describe, expect, it } from 'vitest';
import { BadRequestError, UnsupportedMediaTypeError } from '@rexezuge/errors';
import { readGitRequestBody } from '@/workers/routes/GitRequestBody';

// `git` gzips a fetch request over 1 KiB and keeps the media type, so the route has to inflate it itself.

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function post(body: BodyInit | null, headers: Record<string, string> = {}): Request {
  return new Request('https://git.example.com/a/b/git-upload-pack', { method: 'POST', body, headers });
}

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe('readGitRequestBody', () => {
  it('returns an unencoded body as is, with or without an explicit identity coding', async () => {
    expect(text(await readGitRequestBody(post('0000'), 1024))).toBe('0000');
    expect(text(await readGitRequestBody(post('0000', { 'Content-Encoding': 'identity' }), 1024))).toBe('0000');
  });

  it.each(['gzip', 'GZIP', 'x-gzip'])('inflates a %s body', async (coding) => {
    const payload = new TextEncoder().encode('0014command=ls-refs\n00010000'.repeat(100));
    const out = await readGitRequestBody(post((await gzip(payload)) as BodyInit, { 'Content-Encoding': coding }), 1_000_000);
    expect(out).toEqual(payload);
  });

  it('answers an empty gzip request with an empty body', async () => {
    expect(
      (await readGitRequestBody(new Request('https://x/a', { method: 'POST', headers: { 'Content-Encoding': 'gzip' } }), 10)).byteLength,
    ).toBe(0);
  });

  it('stops inflating past the ceiling so the caller answers 413 (a gzip bomb stays small)', async () => {
    const bomb = await gzip(new Uint8Array(8 * 1024 * 1024));
    expect(bomb.byteLength).toBeLessThan(64 * 1024);
    const out = await readGitRequestBody(post(bomb as BodyInit, { 'Content-Encoding': 'gzip' }), 1024);
    expect(out.byteLength).toBeGreaterThan(1024);
    expect(out.byteLength).toBeLessThan(8 * 1024 * 1024);
  });

  it('refuses a body that is not gzip with 400 and a coding that is not gzip with 415', async () => {
    await expect(readGitRequestBody(post('not gzip at all', { 'Content-Encoding': 'gzip' }), 1024)).rejects.toBeInstanceOf(BadRequestError);
    const truncated = (await gzip(new TextEncoder().encode('0000'.repeat(500)))).slice(0, 14);
    await expect(readGitRequestBody(post(truncated as BodyInit, { 'Content-Encoding': 'gzip' }), 1024)).rejects.toBeInstanceOf(
      BadRequestError,
    );
    await expect(readGitRequestBody(post('x', { 'Content-Encoding': 'br' }), 1024)).rejects.toBeInstanceOf(UnsupportedMediaTypeError);
  });
});
