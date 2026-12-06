import { readFileSync } from 'node:fs';
import { hash } from 'starknet';

export function loadPairs(path = new URL('../pairs.json', import.meta.url)) {
  const cfg = JSON.parse(readFileSync(path, 'utf8'));
  return cfg.pairs.map((p) => {
    const base = { symbol: p.base, ...cfg.tokens[p.base] }, quote = { symbol: p.quote, ...cfg.tokens[p.quote] };
    return { ...p, base, quote, id: pairId(base.address, quote.address), network: cfg.network };
  });
}

/** poseidon('NoirStark.pair', base, quote) — same as contracts/src/hashing.cairo */
export function pairId(base, quote) {
  const tag = '0x' + Buffer.from('NoirStark.pair').toString('hex');
  return hash.computePoseidonHashOnElements([tag, base, quote]);
}
