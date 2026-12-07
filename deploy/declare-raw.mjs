// Declare NoirSettlement on mainnet with explicit resource bounds (no fee estimation),
// for RPC nodes whose local compiler cannot handle the Sierra version yet.
//   STARKNET_RPC=... node deploy/declare-raw.mjs [NoirSettlement]
import { readFileSync } from 'node:fs';
import { RpcProvider, Account, json } from 'starknet';
const ROOT = new URL('..', import.meta.url).pathname;
const name = process.argv[2] ?? 'NoirSettlement';
const nodeUrl = process.env.STARKNET_RPC ?? 'https://starknet-rpc.publicnode.com';
const provider = new RpcProvider({ nodeUrl });
const all = JSON.parse(readFileSync(`${process.env.HOME}/.starknet_accounts/starknet_open_zeppelin_accounts.json`, 'utf8'));
const a = all['alpha-mainnet']['noir-owner'];
const account = new Account({ provider, address: a.address, signer: a.private_key });
const base = `${ROOT}contracts/target/dev/noirstark_${name}`;
const contract = json.parse(readFileSync(`${base}.contract_class.json`, 'utf8'));
const casm = json.parse(readFileSync(`${base}.compiled_contract_class.json`, 'utf8'));

const blk = await provider.getBlock('latest');
const l2p = BigInt(blk.l2_gas_price.price_in_fri), l1p = BigInt(blk.l1_gas_price.price_in_fri), l1dp = BigInt(blk.l1_data_gas_price.price_in_fri);
const CAP = BigInt(process.env.CAP_STRK ?? 60) * 10n ** 18n; // hard cap in STRK for this declare
const bump = (p) => (p * 15n) / 10n; // +50 % price headroom
const bounds = {
  l2_gas: { max_amount: CAP / 2n / bump(l2p), max_price_per_unit: bump(l2p) },
  l1_gas: { max_amount: 0n, max_price_per_unit: bump(l1p) },
  l1_data_gas: { max_amount: CAP / 4n / bump(l1dp), max_price_per_unit: bump(l1dp) },
};
console.log('prices (fri)', { l2: l2p.toString(), l1: l1p.toString(), l1data: l1dp.toString() });
console.log('bounds', JSON.stringify(bounds, (_, v) => typeof v === 'bigint' ? v.toString() : v));
const res = await account.declare({ contract, casm }, { resourceBounds: bounds, skipValidate: true });
console.log('declare tx', res.transaction_hash, 'class', res.class_hash);
const rec = await provider.waitForTransaction(res.transaction_hash);
console.log('status', rec.execution_status ?? rec.finality_status, 'fee', rec.actual_fee);
