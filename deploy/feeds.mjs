// Which Pragma feeds would the adapter accept today? Reads the adapter's limits from its storage,
// then asks Pragma's own contract for each feed. Nothing is signed, nothing is sent.
//   node deploy/feeds.mjs                       → the feeds behind the live pairs
//   node deploy/feeds.mjs USDT/USD WSTETH/USD   → candidates for new pairs
import { readFileSync } from 'node:fs';
import { RpcProvider, hash, shortString } from 'starknet';
const ROOT = new URL('..', import.meta.url).pathname;
const dep = JSON.parse(readFileSync(`${ROOT}deployments/${process.env.DEPLOYMENT_NAME ?? 'mainnet'}.json`, 'utf8'));
const p = new RpcProvider({ nodeUrl: process.env.STARKNET_RPC ?? dep.nodeUrl });
const adapter = dep.contracts.oracle;
const [pragma] = await p.callContract({ contractAddress: adapter, entrypoint: 'pragma' });
const slot = async (name) => (await (await fetch(p.channel.nodeUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'starknet_getStorageAt', params: [adapter, hash.getSelectorFromName(name), 'latest'] }) })).json()).result;
const maxAge = Number(BigInt(await slot('max_age'))), minSources = Number(BigInt(await slot('min_sources')));
console.log(`adapter ${adapter}\npragma  ${pragma}\nlimits  ≥ ${minSources} sources, ≤ ${maxAge} s old\n`);
const feeds = process.argv.slice(2).length ? process.argv.slice(2) : Object.values(dep.tokens ?? {}).map((t) => t.feed);
const now = Math.floor(Date.now() / 1000);
let pass = 0;
for (const f of feeds) {
  try {
    const r = await p.callContract({ contractAddress: pragma, entrypoint: 'get_data_median', calldata: ['0x0', shortString.encodeShortString(f)] });
    const price = Number(BigInt(r[0])) / 10 ** Number(BigInt(r[1])), age = now - Number(BigInt(r[2])), n = Number(BigInt(r[3]));
    const ok = price > 0 && n >= minSources && age <= maxAge; pass += ok;
    console.log(`${f.padEnd(12)} ${ok ? 'pass' : 'FAIL'}  price ${price ? price.toPrecision(6) : '0'}  sources ${n}  age ${age} s${price ? '' : '  (no data)'}`);
  } catch (e) { console.log(`${f.padEnd(12)} FAIL  ${String(e.message).split('\n')[0].slice(0, 70)}`); }
}
console.log(`\n${pass} / ${feeds.length} feeds would be accepted by the adapter right now`);
