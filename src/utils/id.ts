// Crockford Base32 alphabet for lexicographically sortable ULIDs
const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

let lastTime = 0;
let lastRandom: Uint8Array = new Uint8Array(10);

function incrementRandom(bytes: Uint8Array): void {
  for (let i = bytes.length - 1; i >= 0; i--) {
    const val = bytes[i]!;
    if (val < 255) {
      bytes[i] = val + 1;
      return;
    }
    bytes[i] = 0;
  }
}

/**
 * Generates a 26-character monotonic ULID using Web Crypto.
 * Monotonic ordering improves SQLite/D1 B-Tree locality and cursor pagination.
 */
export function generateUlid(nowMs: number = Date.now()): string {
  const timeChars = new Array<string>(10);
  let t = nowMs;
  for (let i = 9; i >= 0; i--) {
    timeChars[i] = ENCODING[t % 32]!;
    t = Math.floor(t / 32);
  }

  let randBytes: Uint8Array;
  if (nowMs === lastTime) {
    randBytes = new Uint8Array(lastRandom);
    incrementRandom(randBytes);
  } else {
    randBytes = new Uint8Array(10);
    crypto.getRandomValues(randBytes);
    lastTime = nowMs;
  }
  lastRandom = randBytes;

  // Encode 80 random bits (10 bytes) into 16 Base32 chars (5 bits each)
  const randChars = new Array<string>(16);
  let buffer = 0;
  let bitsLeft = 0;
  let idx = 0;
  for (let i = 0; i < 10; i++) {
    buffer = (buffer << 8) | randBytes[i]!;
    bitsLeft += 8;
    while (bitsLeft >= 5) {
      bitsLeft -= 5;
      randChars[idx++] = ENCODING[(buffer >>> bitsLeft) & 31]!;
    }
  }

  return timeChars.join('') + randChars.join('');
}
