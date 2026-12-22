import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commitOf, waitOf, newDraw, verifyDraw } from '../lib/draw.js';

test('commitment is sha256 of the seed', () => {
  assert.equal(commitOf('0x' + '00'.repeat(32)), '0x66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925');
});
test('wait is deterministic and inside the band', () => {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 500; i++) {
    const d = newDraw(60_000, 15_000);
    assert.equal(d.commit, commitOf(d.seed));
    assert.equal(d.waitMs, waitOf(d.seed, 60_000, 15_000));
    assert.ok(d.waitMs >= 45_000 && d.waitMs <= 75_000);
    lo = Math.min(lo, d.waitMs); hi = Math.max(hi, d.waitMs);
  }
  assert.ok(lo < 60_000 && hi > 60_000, 'draws fall on both sides of the period');
  assert.equal(waitOf('0x' + '11'.repeat(32), 60_000, 0), 60_000);
});
test('a revealed draw verifies, a moved close does not', () => {
  const d = newDraw(60_000, 15_000);
  const r = { ...d, openedAt: 1_000_000, closedAt: 1_000_000 + d.waitMs + 1200 };
  assert.ok(verifyDraw(r, 60_000, 15_000));
  assert.ok(!verifyDraw({ ...r, closedAt: r.closedAt + 20_000 }, 60_000, 15_000));
  assert.ok(!verifyDraw({ ...r, seed: '0x' + 'ab'.repeat(32) }, 60_000, 15_000));
  assert.ok(!verifyDraw({ ...r, waitMs: r.waitMs + 1 }, 60_000, 15_000));
});
