// Register more feeds on PragmaOracle and more pairs on NoirSettlement (mainnet).
import { readFileSync, writeFileSync } from 'node:fs';
import { RpcProvider, Account, hash, shortString } from 'starknet';
const ROOT = new URL('..', import.meta.url).pathname;
const RPC = process.env.STARKNET_RPC ?? 'https://starknet-rpc.publicnode.com';
const dep = JSON.parse(readFileSync(`${ROOT}deployments/mainnet.json`, 'utf8'));
const a = JSON.parse(readFileSync(`${process.env.HOME}/.starknet_accounts/starknet_open_zeppelin_accounts.json`, 'utf8'))['alpha-mainnet']['noir-owner'];
const provider = new RpcProvider({ nodeUrl: RPC });
const owner = new Account({ provider, address: a.address, signer: a.private_key });
const TOK = {
  STRK: { address: dep.contracts.base, decimals: 18, feed: 'STRK/USD' },
  USDC: { address: dep.contracts.quote, decimals: 6, feed: 'USDC/USD' },
  ETH:  { address: '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7', decimals: 18, feed: 'ETH/USD' },
  WBTC: { address: '0x03fe2b97c1fd336e750087d68b9b867997fd64a2661ff3ca5a7c771641e8e7ac', decimals: 8, feed: 'WBTC/USD' },
  USDT: { address: '0x068f5c6a61780768455de69077e07e89787839bf8166decfbf92b645209c0fb8', decimals: 6, feed: 'USDT/USD' },
};
const NEW_PAIRS = JSON.parse(process.env.NEW_PAIRS ?? '[["ETH","USDC"],["WBTC","USDC"],["STRK","ETH"]]');
const ORDER = JSON.parse(process.env.ORDER ?? 'null');
const { oracle, settlement } = dep.contracts;
const calls = [];
for (const t of (process.env.NEW_FEEDS ? JSON.parse(process.env.NEW_FEEDS) : ['ETH', 'WBTC'])) calls.push({ contractAddress: oracle, entrypoint: 'register_feed', calldata: [TOK[t].address, shortString.encodeShortString(TOK[t].feed), String(TOK[t].decimals)] });
for (const [b, q] of NEW_PAIRS) calls.push({ contractAddress: settlement, entrypoint: 'register_pair', calldata: [TOK[b].address, TOK[q].address] });
let tx = { transaction_hash: dep.pairsTx };
if (calls.length) { tx = await owner.execute(calls); await provider.waitForTransaction(tx.transaction_hash); console.log('feeds + pairs tx', tx.transaction_hash); }
const pairs = [];
for (const [b, q] of (ORDER ?? [['STRK', 'USDC'], ...NEW_PAIRS])) {
  const id = hash.computePoseidonHashOnElements([shortString.encodeShortString('NoirStark.pair'), TOK[b].address, TOK[q].address]);
  const mid = await provider.callContract({ contractAddress: settlement, entrypoint: 'reference_mid_x128', calldata: [id] });
  const x = BigInt(mid[0]) + (BigInt(mid[1]) << 128n);
  const px = Number(x * 10n ** BigInt(TOK[b].decimals) * 10n ** 8n / 10n ** BigInt(TOK[q].decimals) / (1n << 128n)) / 1e8;
  console.log(`${b}/${q}`.padEnd(10), 'id', id.slice(0, 12) + '…', 'mid', px, q, 'per', b);
  pairs.push({ symbol: `${b}/${q}`, id, base: { symbol: b, address: TOK[b].address, decimals: TOK[b].decimals }, quote: { symbol: q, address: TOK[q].address, decimals: TOK[q].decimals }, refSizeBase: b === 'WBTC' ? '0.01' : b === 'ETH' ? '0.1' : '1000', minFillBase: b === 'WBTC' ? '0.0001' : b === 'ETH' ? '0.001' : '1', demoPrice: ({'STRK/USDC':'0.055','ETH/USDC':'1448','WBTC/USDC':'47840','STRK/ETH':'0.0000381','STRK/WBTC':'0.00000115','STRK/USDT':'0.062','ETH/USDT':'1608','WBTC/USDT':'50180'})[`${b}/${q}`] });
}
dep.pairs = pairs; dep.tokens = TOK; if (calls.length) dep.pairsTxs = [...(dep.pairsTxs ?? [dep.pairsTx]), tx.transaction_hash]; dep.pairsTx = tx.transaction_hash; dep.at = new Date().toISOString();
writeFileSync(`${ROOT}deployments/mainnet.json`, JSON.stringify(dep, null, 2));
console.log('wrote deployments/mainnet.json with', pairs.length, 'pairs');
