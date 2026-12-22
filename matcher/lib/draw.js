// Committed draw: the second a batch closes is drawn from a seed the matcher commits to
// BEFORE the window opens. The commitment (sha256 of the seed) is served while the window
// is open; the seed is revealed after the close. Anyone can recompute the wait from the
// seed and compare it with the time between closes, so the matcher cannot move the close
// after seeing an order arrive.
import { createHash, randomBytes } from 'node:crypto';

const hex = (b) => '0x' + Buffer.from(b).toString('hex');
const sha = (...parts) => { const h = createHash('sha256'); for (const p of parts) h.update(p); return h.digest(); };
const bytes = (seedHex) => Buffer.from(seedHex.replace(/^0x/, ''), 'hex');

/** sha256(seed) */
export function commitOf(seedHex) { return hex(sha(bytes(seedHex))); }

/** Wait in ms, derived from the seed: batchMs + u mod (2·jitter+1) − jitter, u = first 8 bytes of sha256(seed ‖ "wait"). */
export function waitOf(seedHex, batchMs, jitterMs) {
  if (!(jitterMs > 0)) return batchMs;
  const u = sha(bytes(seedHex), 'wait').subarray(0, 8).readBigUInt64BE();
  return batchMs + Number(u % BigInt(2 * jitterMs + 1)) - jitterMs;
}

/** A fresh draw: 32 random bytes, its commitment and the wait it encodes. */
export function newDraw(batchMs, jitterMs) {
  const seed = hex(randomBytes(32));
  return { seed, commit: commitOf(seed), waitMs: waitOf(seed, batchMs, jitterMs) };
}

/** True when a revealed draw is consistent: commitment, wait, and the observed close within `tolMs` of openedAt + waitMs. */
export function verifyDraw(d, batchMs, jitterMs, tolMs = 5000) {
  if (!d || commitOf(d.seed) !== d.commit) return false;
  if (waitOf(d.seed, batchMs, jitterMs) !== d.waitMs) return false;
  return Math.abs(d.closedAt - d.openedAt - d.waitMs) <= tolMs;
}
