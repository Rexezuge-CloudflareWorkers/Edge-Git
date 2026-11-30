import { KEY_BYTES } from '@rexezuge/d1';

/**
 * Key issuance for the AES-GCM envelope columns.
 *
 * The envelope itself is the kit's (`EncryptedDAO.seal` / `open` over `@rexezuge/d1`'s `encryptSecret` /
 * `decryptSecret`: WebCrypto key import, a random IV per call, a typed `AesGcmKeyError` on a wrong key or tampered
 * ciphertext). What stays here is key *issuance*, which the kit deliberately does not ship: it is the operator-facing
 * path (and the one test suites mint keys with), not encryption.
 *
 * @returns A base64 AES-GCM-256 key, for a Secrets Store binding.
 */
export async function generateAESGCMKey(): Promise<string> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: KEY_BYTES * 8 }, true, ['encrypt', 'decrypt']);
  const exported = await crypto.subtle.exportKey('raw', key);
  const bytes = new Uint8Array(exported);
  let binary = '';
  for (const byte of bytes) binary += String.fromCodePoint(byte);
  return btoa(binary);
}
