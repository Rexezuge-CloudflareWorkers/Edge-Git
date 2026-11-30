import { SELF, env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { setupIntegrationTest, asSpa } from '../helpers/setup';

const USER = 'test@example.com';
const OWNER = 'test';
const REPO = 'push-live';

type TestEnv = Record<string, unknown> & { DB: D1Database };

function api(path: string, init?: RequestInit): Promise<Response> {
  return SELF.fetch(`http://localhost${path}`, asSpa(init));
}

function json(init?: RequestInit): RequestInit {
  return { ...init, headers: { 'Content-Type': 'application/json', ...init?.headers } };
}

function b64(text: string): string {
  return btoa(text);
}

describe('git push lifecycle on real D1+DO', () => {
  beforeAll(async () => {
    await setupIntegrationTest(env as unknown as TestEnv, USER);
    const created = await api('/user/repos', json({ method: 'POST', body: JSON.stringify({ name: REPO }) }));
    expect([200, 201]).toContain(created.status);
    const seeded = await api(
      `/user/repos/${OWNER}/${REPO}/contents`,
      json({
        method: 'POST',
        body: JSON.stringify({ branch: 'main', path: 'README.md', contentBase64: b64('hello push-live'), message: 'Init' }),
      }),
    );
    expect([200, 201]).toContain(seeded.status);
  });

  it('advertises upload-pack refs and answers a small fetch', async () => {
    const refs = await api(`/${OWNER}/${REPO}/info/refs?service=git-upload-pack`);
    expect(refs.status).toBe(200);
    const text = await refs.text();
    expect(text.length).toBeGreaterThan(0);

    const fetch = await api(`/${OWNER}/${REPO}/git-upload-pack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-git-upload-pack-request' },
      body: '0000',
    });
    expect([200, 400]).toContain(fetch.status);
  });

  it('guards the git POSTs by exact content type, and inflates a gzip fetch request like git sends it', async () => {
    const upload = (headers: Record<string, string>, body: BodyInit) =>
      api(`/${OWNER}/${REPO}/git-upload-pack`, { method: 'POST', headers, body });
    const receive = (headers: Record<string, string>) =>
      api(`/${OWNER}/${REPO}/git-receive-pack`, { method: 'POST', headers, body: '0000' });

    for (const type of ['application/json', 'text/plain', 'application/x-git-receive-pack-request']) {
      expect((await upload({ 'Content-Type': type }, '0000')).status, type).toBe(415);
    }
    for (const type of ['application/json', 'application/x-git-upload-pack-request']) {
      expect((await receive({ 'Content-Type': type })).status, type).toBe(415);
    }

    // `git` sends `Content-Encoding: gzip` for a fetch request over 1 KiB; the same request must answer as the plain one.
    const request = '0014command=ls-refs\n00010000';
    const headers = { 'Content-Type': 'application/x-git-upload-pack-request' };
    const plain = await upload(headers, request);
    const zipped = new Uint8Array(
      await new Response(new Blob([request]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(),
    );
    const gzipped = await upload({ ...headers, 'Content-Encoding': 'gzip' }, zipped);
    expect(gzipped.status).toBe(plain.status);
    expect(await gzipped.text()).toBe(await plain.text());
    expect((await upload({ ...headers, 'Content-Encoding': 'gzip' }, 'not gzip')).status).toBe(400);
  });

  it('rejects anon pushes and oversized authed packs', async () => {
    const anonPush = await api(`/${OWNER}/${REPO}/git-receive-pack`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-git-receive-pack-request' },
      body: 'x',
    });
    expect(anonPush.status).toBe(401);

    const minted = (await (
      await api('/user/tokens', json({ method: 'POST', body: JSON.stringify({ name: 'push-live-probe' }) }))
    ).json()) as { token: string };
    expect(typeof minted.token).toBe('string');

    const bigPush = await api(`/${OWNER}/${REPO}/git-receive-pack`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${minted.token}`,
        'Content-Length': String(60 * 1024 * 1024),
        'Content-Type': 'application/x-git-receive-pack-request',
      },
      body: 'x',
    });
    expect(bigPush.status).toBe(413);
  });

  it('enforces requirePr protection on web writes to main', async () => {
    const ruled = await api(
      `/user/repos/${OWNER}/${REPO}/rules`,
      json({ method: 'POST', body: JSON.stringify({ pattern: 'main', requirePr: true }) }),
    );
    expect([200, 201]).toContain(ruled.status);

    const blocked = await api(
      `/user/repos/${OWNER}/${REPO}/contents`,
      json({
        method: 'POST',
        body: JSON.stringify({ branch: 'main', path: 'direct.txt', contentBase64: b64('nope'), message: 'Direct' }),
      }),
    );
    expect(blocked.status).toBe(403);
  });
});
