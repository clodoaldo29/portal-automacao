// Passwords, tokens and hashes with WebCrypto (the same in the Worker and in Node for the tests).

const enc = new TextEncoder();

export const b64url = (b: ArrayBuffer | Uint8Array) => {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = '';
  for (const x of u) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const fromB64url = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

/** Random value for a link or a session (256 bits). */
export const token = () => b64url(crypto.getRandomValues(new Uint8Array(32)));

/** SHA-256 in hex: what the database keeps of a link or a session (a leaked table opens nothing). */
export async function sha256(s: string) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return [...h].map(x => x.toString(16).padStart(2, '0')).join('');
}

/** PBKDF2 iterations: 100 000 is the most the Workers runtime allows. */
export const ITERATIONS = 100_000;

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number, pepper: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  // the secret SESSION_KEY on top (pepper): the database alone is not enough to try passwords against
  const mac = await crypto.subtle.importKey('raw', enc.encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', mac, bits));
}

/** Stored form of a password: pbkdf2$<iterations>$<salt>$<hash>. */
export async function hashPassword(password: string, pepper: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${b64url(salt)}$${b64url(await derive(password, salt, ITERATIONS, pepper))}`;
}

export async function checkPassword(password: string, stored: string | null | undefined, pepper: string) {
  const [kind, it, salt, hash] = (stored || '').split('$');
  if (kind !== 'pbkdf2' || !salt || !hash) return false;
  const got = await derive(password, fromB64url(salt), Number(it), pepper);
  const want = fromB64url(hash);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
  return diff === 0;
}
