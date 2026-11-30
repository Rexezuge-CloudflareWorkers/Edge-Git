import { decryptSecret, encryptSecret } from '@rexezuge/d1';
import { describe, expect, it } from 'vitest';
import { generateAESGCMKey } from '@edge-git/backend-data/crypto';

// The envelope itself is the kit's (`EncryptedDAO.seal` / `open` over `encryptSecret` / `decryptSecret`, tested there).
// What this repo owns is key issuance, and that a key it issues is one the envelope accepts.
describe('AES-GCM key issuance', () => {
  it('issues distinct base64 keys of exactly 32 bytes', async () => {
    const [a, b] = [await generateAESGCMKey(), await generateAESGCMKey()];
    expect(a).not.toBe(b);
    expect(atob(a)).toHaveLength(32);
  });

  it('issues keys the kit envelope round-trips, with a fresh IV per call', async () => {
    const key = await generateAESGCMKey();
    const first = await encryptSecret('whsec_unicode-✓', key);
    const second = await encryptSecret('whsec_unicode-✓', key);
    expect(first.ciphertext).not.toBe(second.ciphertext);
    await expect(decryptSecret(first, key)).resolves.toBe('whsec_unicode-✓');
  });

  it('fails closed with another key: per-feature keys never open each other', async () => {
    const webhookKey = await generateAESGCMKey();
    const mirrorKey = await generateAESGCMKey();
    const sealed = await encryptSecret('https://example.com/repo.git', webhookKey);
    await expect(decryptSecret(sealed, mirrorKey)).rejects.toThrow();
  });
});
