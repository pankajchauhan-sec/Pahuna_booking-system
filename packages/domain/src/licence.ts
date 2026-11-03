/**
 * Offline edition activation keys: PHN-XXXX-XXXX-XXXX-XXXX.
 * 32-character alphabet without 0/O and 1/I (easy to read out on a phone call); the 16th character is a checksum,
 * so a typo is caught on the activation screen before any network call. Keys are random; the server stores a hash.
 */
export const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function keyCheckChar(body15: string): string {
  let s = 0;
  for (let i = 0; i < body15.length; i++) s += (i + 1) * KEY_ALPHABET.indexOf(body15[i]!);
  return KEY_ALPHABET[s % 32]!;
}

/** Strip the PHN prefix, dashes and spaces; upper-case; drop characters not in the alphabet. */
export const keyBody = (input: string) =>
  [...input.toUpperCase().replace(/^\s*PHN-?/, '')].filter(c => KEY_ALPHABET.includes(c)).join('');

export const formatKey = (body: string) => (body ? `PHN-${body.match(/.{1,4}/g)!.join('-')}` : '');

export function isValidKey(input: string): boolean {
  const b = keyBody(input);
  return b.length === 16 && keyCheckChar(b.slice(0, 15)) === b[15];
}

/** New random key. `randomBytes` is injected so this stays pure (pass crypto.randomBytes on the server). */
export function generateKey(randomBytes: (n: number) => Uint8Array): string {
  const bytes = randomBytes(15);
  const body = [...bytes].map(b => KEY_ALPHABET[b % 32]).join('');
  return formatKey(body + keyCheckChar(body));
}
