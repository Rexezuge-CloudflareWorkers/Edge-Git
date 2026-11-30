import { BadRequestError, UnsupportedMediaTypeError } from '@rexezuge/errors';

/**
The body of a git smart-HTTP POST, with `Content-Encoding` honoured.

`git` compresses a fetch request over 1 KiB (`Content-Encoding: gzip`, the media type stays
`application/x-git-upload-pack-request`), and neither the platform nor the kit inflates a request body, so the pkt-line
parser would see gzip bytes and answer 500. Only `gzip` (and its `x-gzip` alias) and `identity` are admitted; a client
has no reason to send another, and an unknown coding is a 415 rather than a body the parser misreads.

The ceiling applies to the *inflated* size as well: inflation stops once more than `maxBytes` has been produced and
returns what it has, which is over the ceiling, so the caller's own size check answers 413 (a gzip bomb never grows past
`maxBytes` plus one chunk). The count in that message is therefore a lower bound for a compressed request.
*/
async function readGitRequestBody(request: Request, maxBytes: number): Promise<Uint8Array> {
  const encoding = (request.headers.get('Content-Encoding') ?? 'identity').trim().toLowerCase();
  if (encoding === 'identity' || encoding === '') return new Uint8Array(await request.arrayBuffer());
  if (encoding !== 'gzip' && encoding !== 'x-gzip')
    throw new UnsupportedMediaTypeError(`Unsupported Content-Encoding: ${encoding.slice(0, 32)}`);
  // The compressed bytes are already bounded by the kit's per-path body ceiling; it is the inflated size that needs a cap.
  const compressed = new Uint8Array(await request.arrayBuffer());
  if (compressed.byteLength === 0) return compressed;
  // The gzip magic number, checked up front: a body that is not gzip at all is refused without starting the inflater, whose
  // failure the runtime also reports as an unhandled rejection.
  if (compressed[0] !== 0x1f || compressed[1] !== 0x8b) throw new BadRequestError('The request body is not valid gzip.');
  const chunks: Uint8Array[] = [];
  let total = 0;
  const inflater = new DecompressionStream('gzip');
  const writer = inflater.writable.getWriter();
  const reader = inflater.readable.getReader();
  // Writing and reading run side by side (a write only settles once its output is read) and are settled together, so a
  // corrupt stream is one rejection, reported once, whichever end sees it first.
  const feed = async (): Promise<void> => {
    await writer.write(compressed);
    await writer.close();
  };
  const drain = async (): Promise<void> => {
    while (total <= maxBytes) {
      const { done, value } = await reader.read();
      if (done) return;
      chunks.push(value);
      total += value.byteLength;
    }
    await reader.cancel();
  };
  const settled = await Promise.allSettled([feed(), drain()]);
  if (total <= maxBytes && settled.some((result) => result.status === 'rejected')) {
    throw new BadRequestError('The request body is not valid gzip.');
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export { readGitRequestBody };
