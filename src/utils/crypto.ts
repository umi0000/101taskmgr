const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

// Cloudflare Workers Web Crypto caps PBKDF2 iterations at 100,000 (~1.5ms native CPU).
const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_KEY_BITS = 256;

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') +
    '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export function randomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

export async function sha256Base64Url(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(input));
  return bytesToBase64Url(new Uint8Array(digest));
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  // Use Workers native crypto.subtle.timingSafeEqual when available
  const subtleWithTimingSafe = crypto.subtle as SubtleCrypto & {
    timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean;
  };
  if (typeof subtleWithTimingSafe.timingSafeEqual === 'function') {
    return subtleWithTimingSafe.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations: PBKDF2_ITERATIONS,
    },
    keyMaterial,
    PBKDF2_KEY_BITS,
  );
  return `pbkdf2:${PBKDF2_ITERATIONS}:${bytesToBase64Url(salt)}:${bytesToBase64Url(new Uint8Array(derived))}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1000 || iterations > PBKDF2_ITERATIONS) {
    return false;
  }

  let salt: Uint8Array;
  let expected: Uint8Array;
  try {
    salt = base64UrlToBytes(parts[2]!);
    expected = base64UrlToBytes(parts[3]!);
  } catch {
    return false;
  }

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations,
    },
    keyMaterial,
    expected.length * 8,
  );
  return constantTimeEqual(new Uint8Array(derived), expected);
}

export async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export interface AccessJwtPayload {
  sub: string;
  role: 'admin' | 'user';
  perm: number;
  setup?: boolean;
  iat: number;
  exp: number;
}

const JWT_HEADER_B64 = bytesToBase64Url(textEncoder.encode('{"alg":"HS256","typ":"JWT"}'));

export async function signAccessJwt(
  payload: Omit<AccessJwtPayload, 'iat' | 'exp'>,
  hmacKey: CryptoKey,
  ttlSeconds: number,
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload: AccessJwtPayload = {
    ...payload,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const payloadB64 = bytesToBase64Url(textEncoder.encode(JSON.stringify(fullPayload)));
  const signingInput = `${JWT_HEADER_B64}.${payloadB64}`;
  const sig = await crypto.subtle.sign('HMAC', hmacKey, textEncoder.encode(signingInput));
  return `${signingInput}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

export async function verifyAccessJwt(
  token: string,
  hmacKey: CryptoKey,
): Promise<AccessJwtPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
  if (headerB64 !== JWT_HEADER_B64) return null;

  let sigBytes: Uint8Array;
  try {
    sigBytes = base64UrlToBytes(sigB64);
  } catch {
    return null;
  }

  const valid = await crypto.subtle.verify(
    'HMAC',
    hmacKey,
    sigBytes,
    textEncoder.encode(`${headerB64}.${payloadB64}`),
  );
  if (!valid) return null;

  try {
    const payload = JSON.parse(
      textDecoder.decode(base64UrlToBytes(payloadB64)),
    ) as Partial<AccessJwtPayload>;
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      typeof payload.sub !== 'string' ||
      (payload.role !== 'admin' && payload.role !== 'user') ||
      typeof payload.perm !== 'number' ||
      typeof payload.exp !== 'number' ||
      payload.exp <= nowSec
    ) {
      return null;
    }
    return payload as AccessJwtPayload;
  } catch {
    return null;
  }
}

/**
 * Signs an arbitrary JSON object (e.g., OIDC state/PKCE cookie) with HMAC-SHA256.
 */
export async function signStatePayload<T extends Record<string, unknown>>(
  data: T,
  hmacKey: CryptoKey,
): Promise<string> {
  const body = bytesToBase64Url(textEncoder.encode(JSON.stringify(data)));
  const sig = await crypto.subtle.sign('HMAC', hmacKey, textEncoder.encode(body));
  return `${body}.${bytesToBase64Url(new Uint8Array(sig))}`;
}

export async function verifyStatePayload<T>(
  signed: string,
  hmacKey: CryptoKey,
): Promise<T | null> {
  const dot = signed.indexOf('.');
  if (dot <= 0) return null;
  const body = signed.slice(0, dot);
  const sigB64 = signed.slice(dot + 1);
  let sigBytes: Uint8Array;
  try {
    sigBytes = base64UrlToBytes(sigB64);
  } catch {
    return null;
  }
  const ok = await crypto.subtle.verify('HMAC', hmacKey, sigBytes, textEncoder.encode(body));
  if (!ok) return null;
  try {
    return JSON.parse(textDecoder.decode(base64UrlToBytes(body))) as T;
  } catch {
    return null;
  }
}

export function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 4) return '••••';
  return `••••${secret.slice(-4)}`;
}
