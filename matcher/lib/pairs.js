import { readFileSync } from 'node:fs';
import { hash } from 'starknet';

/** DEPLOYMENT=deployments/devnet.json → pairs come from a deployment file instead of pairs.json */
export function loadPairs(path = new URL('../pairs.json', import.meta.url)) {
  if (process.env.DEPLOYMENT) {
    const d = JSON.parse(readFileSync(process.env.DEPLOYMENT, 'utf8'));
    const network = { mainnet: 'SN_MAIN', sepolia: 'SN_SEPOLIA', devnet: 'SN_SEPOLIA' }[d.network] ?? d.network; // any Starknet network: its own short string
    if (Array.isArray(d.pairs) && d.pairs.length) {
      return d.pairs.map((p) => ({ ...p, network, demoPrice: p.demoPrice ?? '1' }));
    }
    const base = { symbol: 'STRK', address: d.pair.base, decimals: d.pair.baseDecimals }, quote = { symbol: 'USDC', address: d.pair.quote, decimals: d.pair.quoteDecimals };
    return [{ symbol: d.pair.symbol, base, quote, id: d.pair.id, network, demoPrice: '0.066', refSizeBase: '1000', minFillBase: '1' }];
  }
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
