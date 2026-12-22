import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Book } from '../lib/book.js';

const o = (id, hash, expiry = 9999999999) => ({ id, hash, receivedAt: 0, pair: '0x1', intent: { side: 0, maxSize: '10', expiry }, viewKey: 'k' + id, remaining: 10n, fills: [] });
test('a second envelope with the same intent hash is refused', () => {
  const b = new Book();
  b.add(o('a', '0xh1'));
  assert.throws(() => b.add(o('b', '0xh1')), /duplicate/);
  assert.equal(b.orders.size, 1);
  b.add(o('c', '0xh2'));
  assert.equal(b.orders.size, 2);
});
test('a swept intent frees its hash', () => {
  const b = new Book();
  b.add(o('a', '0xh1', 1000));
  b.sweep(1000 + 3601);
  assert.equal(b.orders.size, 0);
  b.add(o('b', '0xh1'));
  assert.equal(b.orders.size, 1);
});
