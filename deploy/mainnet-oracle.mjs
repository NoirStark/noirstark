// Deploy PragmaOracle on mainnet, register STRK/USDC feeds, redeploy NoirSettlement on it.
import { readFileSync, writeFileSync } from 'node:fs';
import { RpcProvider, Account, CallData, hash, shortString } from 'starknet';
const ROOT = new URL('..', import.meta.url).pathname;
const RPC = process.env.STARKNET_RPC ?? 'https://starknet-rpc.publicnode.com';
const PRAGMA = '0x2a85bd616f912537c50a49a4076db02c00b29b2cdc8a197ce92ed1837fa875b';
const PRAGMA_ORACLE_CLASS = '0x1445798678f20c68c13cd8fc7189a4661e3b3a75aae1673d53d6a607f0c7526';
const dep = JSON.parse(readFileSync(`${ROOT}deployments/mainnet.json`, 'utf8'));
const accts = JSON.parse(readFileSync(`${process.env.HOME}/.starknet_accounts/starknet_open_zeppelin_accounts.json`, 'utf8'))['alpha-mainnet'];
const provider = new RpcProvider({ nodeUrl: RPC });
const owner = new Account({ provider, address: accts['noir-owner'].address, signer: accts['noir-owner'].private_key });
const operator = accts['noir-operator'].address;
const { base: STRK, quote: USDC } = dep.contracts;
const wait = async (tx) => { await provider.waitForTransaction(tx.transaction_hash); return tx.transaction_hash; };

// 1. oracle adapter: max age 1 h, at least 3 sources
const o = await owner.deployContract({ classHash: PRAGMA_ORACLE_CLASS, constructorCalldata: CallData.compile({ owner: owner.address, pragma: PRAGMA, max_age: 3600, min_sources: 3 }) });
await wait(o); const oracle = o.contract_address; console.log('PragmaOracle', oracle);
console.log('feeds tx', await wait(await owner.execute([
  { contractAddress: oracle, entrypoint: 'register_feed', calldata: [STRK, shortString.encodeShortString('STRK/USD'), '18'] },
  { contractAddress: oracle, entrypoint: 'register_feed', calldata: [USDC, shortString.encodeShortString('USDC/USD'), '6'] },
])));
const px = await provider.callContract({ contractAddress: oracle, entrypoint: 'get_price_x128_over_last', calldata: [STRK, USDC, '60'] });
const x = BigInt(px[0]) + (BigInt(px[1]) << 128n);
console.log('oracle STRK/USDC =', Number(x * 10n ** 12n * 10n ** 8n / (1n << 128n)) / 1e8, 'USDC per STRK');

// 2. NoirSettlement on the new oracle, operator = noir-operator
const s = await owner.deployContract({ classHash: dep.classes.NoirSettlement, constructorCalldata: CallData.compile({ owner: owner.address, operator, oracle, treasury: owner.address, max_deviation_bps: 50, oracle_period: 60, fee_bps: 0 }) });
await wait(s); const settlement = s.contract_address; console.log('NoirSettlement', settlement);
console.log('pair tx', await wait(await owner.execute([{ contractAddress: settlement, entrypoint: 'register_pair', calldata: [STRK, USDC] }])));
const mid = await provider.callContract({ contractAddress: settlement, entrypoint: 'reference_mid_x128', calldata: [dep.pair.id] });
console.log('settlement reference mid ok:', BigInt(mid[0]) > 0n);

dep.contracts.oracle = oracle; dep.contracts.settlement = settlement; dep.contracts.settlement_v0_ekubo = s.contract_address === settlement ? dep.contracts.settlement_v0_ekubo ?? '0x7e116f33efabef31b375df7a08b85fab9ddae379c5d770cf0f4596546a2649d' : dep.contracts.settlement;
dep.classes.PragmaOracle = PRAGMA_ORACLE_CLASS; dep.operator = operator; dep.oracleKind = 'pragma'; dep.at = new Date().toISOString();
writeFileSync(`${ROOT}deployments/mainnet.json`, JSON.stringify(dep, null, 2)); console.log('wrote deployments/mainnet.json');
