// Switch the protocol fee on and route it to a dedicated, public treasury account (mainnet).
//   node deploy/mainnet-fee.mjs                (FEE_BPS=10 by default, cap is 30)
// 1. creates a fresh OpenZeppelin account "noir-treasury" (saved next to the other keys)
// 2. noir-owner sends it 3 STRK and deploys it
// 3. noir-owner calls set_treasury(treasury) + set_risk(50, 60, FEE_BPS) on NoirSettlement
// 4. writes treasury + fee into deployments/mainnet.json
import { readFileSync, writeFileSync } from 'node:fs';
import { RpcProvider, Account, ec, hash, CallData, stark } from 'starknet';

const ROOT = new URL('..', import.meta.url).pathname;
const KEYS = `${process.env.HOME}/.starknet_accounts/starknet_open_zeppelin_accounts.json`;
const all = JSON.parse(readFileSync(KEYS, 'utf8'));
const dep = JSON.parse(readFileSync(`${ROOT}deployments/mainnet.json`, 'utf8'));
const provider = new RpcProvider({ nodeUrl: process.env.STARKNET_RPC ?? dep.nodeUrl });
const o = all['alpha-mainnet']['noir-owner'];
const owner = new Account({ provider, address: o.address, signer: o.private_key });
const { settlement } = dep.contracts;
const STRK = '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d';
const FEE_BPS = Number(process.env.FEE_BPS ?? '10');
if (FEE_BPS > 30) throw new Error('fee cap is 30 bps');
const log = (...a) => console.log('[fee]', ...a);
const u256 = (v) => ['0x' + (v & ((1n << 128n) - 1n)).toString(16), '0x' + (v >> 128n).toString(16)];

// 1. treasury account (same OZ class as the other accounts)
let t = all['alpha-mainnet']['noir-treasury'];
if (!t) {
  const privateKey = stark.randomAddress();
  const publicKey = ec.starkCurve.getStarkKey(privateKey);
  const salt = publicKey;
  const address = hash.calculateContractAddressFromHash(salt, o.class_hash, CallData.compile({ publicKey }), 0);
  t = { address, class_hash: o.class_hash, deployed: false, legacy: false, private_key: privateKey, public_key: publicKey, salt, type: 'open_zeppelin' };
  all['alpha-mainnet']['noir-treasury'] = t;
  writeFileSync(KEYS, JSON.stringify(all, null, 2));
  log('created treasury keypair, saved as noir-treasury');
}
log('treasury address', t.address);

// 2. fund + deploy
if (!t.deployed) {
  const bal = await provider.callContract({ contractAddress: STRK, entrypoint: 'balanceOf', calldata: [t.address] });
  if (BigInt(bal[0]) < 2n * 10n ** 18n) {
    const tx = await owner.execute({ contractAddress: STRK, entrypoint: 'transfer', calldata: [t.address, ...u256(3n * 10n ** 18n)] });
    await provider.waitForTransaction(tx.transaction_hash); log('funded with 3 STRK', tx.transaction_hash);
  }
  const treasury = new Account({ provider, address: t.address, signer: t.private_key });
  const d = await treasury.deployAccount({ classHash: t.class_hash, constructorCalldata: CallData.compile({ publicKey: t.public_key }), addressSalt: t.salt });
  await provider.waitForTransaction(d.transaction_hash);
  if (d.contract_address.toLowerCase() !== t.address.toLowerCase()) throw new Error('address mismatch');
  t.deployed = true; all['alpha-mainnet']['noir-treasury'] = t; writeFileSync(KEYS, JSON.stringify(all, null, 2));
  log('treasury account deployed', d.transaction_hash);
}

// 3. point the contract at it and switch the fee on
const tx = await owner.execute([
  { contractAddress: settlement, entrypoint: 'set_treasury', calldata: [t.address] },
  { contractAddress: settlement, entrypoint: 'set_risk', calldata: ['50', '60', String(FEE_BPS)] },
]);
await provider.waitForTransaction(tx.transaction_hash);
log('fee + treasury set', tx.transaction_hash);
const risk = await provider.callContract({ contractAddress: settlement, entrypoint: 'risk', calldata: [] });
const tre = await provider.callContract({ contractAddress: settlement, entrypoint: 'treasury', calldata: [] }).catch(() => ['?']);
log('risk now (band bps, period s, fee bps):', risk.map((x) => BigInt(x).toString()).join(', '), '· treasury on chain', tre[0]);

// 4. record
dep.treasury = t.address; dep.feeBps = FEE_BPS; dep.feeTx = tx.transaction_hash; dep.at = new Date().toISOString();
writeFileSync(`${ROOT}deployments/mainnet.json`, JSON.stringify(dep, null, 2));
log('DONE · treasury', t.address, '· fee', FEE_BPS, 'bps · tx', tx.transaction_hash);
