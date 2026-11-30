import { encryptSecret } from '@rexezuge/d1';

/**
 * An AES-GCM envelope in the `encrypted_*` / `*_iv` column shape the encrypted DAOs store, sealed with the kit's
 * `encryptSecret`: what a suite seeds a fake table with so the DAO's `open` has something real to decrypt.
 */
async function encryptData(data: string, keyBase64: string): Promise<{ encrypted: string; iv: string }> {
  const { ciphertext, iv } = await encryptSecret(data, keyBase64);
  return { encrypted: ciphertext, iv };
}

export { encryptData };
