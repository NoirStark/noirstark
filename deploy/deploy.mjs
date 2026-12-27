// NoirStark · deploy script. Works against a local devnet, Sepolia, mainnet, or any Starknet
// network reachable through STARKNET_RPC (node deploy/deploy.mjs <name>).
//   node deploy/deploy.mjs devnet            (uses the first predeployed devnet account)
//   node deploy/deploy.mjs sepolia           (uses the sncast account "noir-owner")
// Declares and deploys MockERC20 x2, MockOracle, MockPool, NoirAnonymizer, NoirSettlement,
// registers the pair, mints test balances into the mock pool, and writes deployments/<network>.json.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { RpcProvider, Account, json, CallData, hash, shortString } from 'starknet';
import { priceToX128 } from '../sdk/typedData.js';

const network = process.argv[2] ?? 'devnet';
const ROOT = new URL('..', import.meta.url).pathname;
const E18 = 10n ** 18n;

const cfg = {
  devnet: { nodeUrl: process.env.DEVNET_RPC ?? 'http://127.0.0.1:5050/rpc', chain: 'SN_SEPOLIA' },
  sepolia: { nodeUrl: process.env.STARKNET_RPC ?? 'https://starknet-sepolia.drpc.org', chain: 'SN_SEPOLIA' },
  // mainnet: real STRK/USDC and the Ekubo oracle extension; only NoirSettlement (public settlement) is deployed.
  mainnet: { nodeUrl: process.env.STARKNET_RPC ?? 'https://starknet-rpc.publicnode.com', chain: 'SN_MAIN', real: {
    base: '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d', // STRK
    quote: '0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8', // USDC
    oracle: '0x005e470ff654d834983a46b8f29dfa99963d5044b993cb7b9c92243a69dab38f', // Ekubo oracle extension
  } },
}[network] ?? (process.env.STARKNET_RPC ? { nodeUrl: process.env.STARKNET_RPC, chain: null } : null);
// Any other name is a Starknet network reached through STARKNET_RPC (a future L1 testnet, say):
// the chain id is asked from the node, the deployer is the sncast account "noir-owner" under
// that name, mocks are deployed as on Sepolia, and deployments/<name>.json is written.
if (!cfg) throw new Error('network must be devnet, sepolia, mainnet, or any name with STARKNET_RPC set');
if (!cfg.chain) { const r = await (await fetch(cfg.nodeUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'starknet_chainId', params: [] }) })).json(); cfg.chain = shortString.decodeShortString(r.result); console.log(`chain from RPC: ${cfg.chain}`); }

async function deployer(provider) {
  if (network === 'devnet') {
    const r = await (await fetch(cfg.nodeUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'devnet_getPredeployedAccounts', params: [] }) })).json();
    const accts = r.result; const a = accts[0];
    return { account: new Account({ provider, address: a.address, signer: a.private_key }), operator: accts[1], trader: accts[2] };
  }
  const file = `${process.env.HOME}/.starknet_accounts/starknet_open_zeppelin_accounts.json`;
  const all = JSON.parse(readFileSync(file, 'utf8'));
  const a = network === 'mainnet' ? (all['alpha-mainnet']?.['noir-owner'] ?? all['mainnet']?.['noir-owner']) : network === 'sepolia' ? (all['alpha-sepolia']?.['noir-owner'] ?? all['sepolia']?.['noir-owner']) : all[network]?.['noir-owner'];
  if (!a) throw new Error('sncast account noir-owner not found in ' + file);
  if (!a.deployed) throw new Error(`noir-owner is not deployed on ${network} yet: fund it and run sncast account deploy`);
  return { account: new Account({ provider, address: a.address, signer: a.private_key }), operator: null, trader: null };
}

function artifact(name) {
  const base = `${ROOT}contracts/target/dev/noirstark_${name}`;
  return { contract: json.parse(readFileSync(`${base}.contract_class.json`, 'utf8')), casm: json.parse(readFileSync(`${base}.compiled_contract_class.json`, 'utf8')) };
}

async function declare(account, provider, name) {
  const art = artifact(name);
  const res = await account.declareIfNot(art);
  if (res.transaction_hash) await provider.waitForTransaction(res.transaction_hash);
  console.log(`declared ${name.padEnd(18)} ${res.class_hash}`);
  return res.class_hash;
}

async function deploy(account, provider, classHash, calldata, label) {
  const res = await account.deployContract({ classHash, constructorCalldata: calldata });
  await provider.waitForTransaction(res.transaction_hash);
  console.log(`deployed ${label.padEnd(18)} ${res.contract_address}`);
  return res.contract_address;
}

const provider = new RpcProvider({ nodeUrl: cfg.nodeUrl });
const { account, operator, trader } = await deployer(provider);
console.log(`network ${network} · deployer ${account.address}`);

const classes = {};
if (network === 'mainnet') {
  classes.NoirSettlement = await declare(account, provider, 'NoirSettlement');
  const { base, quote, oracle } = cfg.real;
  const owner = account.address, operatorAddr = process.env.OPERATOR_ADDRESS ?? owner;
  const settlement = await deploy(account, provider, classes.NoirSettlement, CallData.compile({ owner, operator: operatorAddr, oracle, treasury: owner, max_deviation_bps: 50, oracle_period: 60, fee_bps: 0 }), 'NoirSettlement');
  const tx = await account.execute([{ contractAddress: settlement, entrypoint: 'register_pair', calldata: [base, quote] }]);
  await provider.waitForTransaction(tx.transaction_hash);
  const pairId = hash.computePoseidonHashOnElements([shortString.encodeShortString('NoirStark.pair'), base, quote]);
  console.log(`pair registered ${pairId} · tx ${tx.transaction_hash}`);
  const out = { network, nodeUrl: cfg.nodeUrl, deployer: owner, operator: operatorAddr, classes, contracts: { base, quote, oracle, settlement }, pair: { id: pairId, symbol: 'STRK/USDC', base, quote, baseDecimals: 18, quoteDecimals: 6 }, at: new Date().toISOString() };
  mkdirSync(`${ROOT}deployments`, { recursive: true });
  writeFileSync(`${ROOT}deployments/${network}.json`, JSON.stringify(out, null, 2));
  console.log(`wrote deployments/${network}.json`);
  process.exit(0);
}
for (const n of ['MockERC20', 'MockOracle', 'MockPool', 'NoirAnonymizer', 'NoirSettlement']) classes[n] = await declare(account, provider, n);

// pair: STRK/USDC stand-ins with a live-looking mid (0.066 USDC per STRK, 18/6 decimals)
const mid = priceToX128('0.066', 18, 6);
const base = await deploy(account, provider, classes.MockERC20, [], 'base (STRK mock)');
const quote = await deploy(account, provider, classes.MockERC20, [], 'quote (USDC mock)');
const oracle = await deploy(account, provider, classes.MockOracle, CallData.compile({ price: { low: mid & ((1n << 128n) - 1n), high: mid >> 128n } }), 'oracle');
const pool = await deploy(account, provider, classes.MockPool, [], 'mock STRK20 pool');
const operatorAddr = process.env.OPERATOR_ADDRESS ?? operator?.address ?? account.address;
const owner = account.address;
const anonymizer = await deploy(account, provider, classes.NoirAnonymizer, CallData.compile({ owner, operator: operatorAddr, pool, oracle, max_deviation_bps: 50, oracle_period: 60, fee_bps: 0 }), 'NoirAnonymizer');
const settlement = await deploy(account, provider, classes.NoirSettlement, CallData.compile({ owner, operator: operatorAddr, oracle, treasury: owner, max_deviation_bps: 50, oracle_period: 60, fee_bps: 0 }), 'NoirSettlement');

// register the pair on both, fund the mock pool
const calls = [
  { contractAddress: anonymizer, entrypoint: 'register_pair', calldata: [base, quote] },
  { contractAddress: settlement, entrypoint: 'register_pair', calldata: [base, quote] },
  { contractAddress: base, entrypoint: 'mint', calldata: CallData.compile({ to: pool, amount: { low: 1_000_000n * E18, high: 0n } }) },
  { contractAddress: quote, entrypoint: 'mint', calldata: CallData.compile({ to: pool, amount: { low: 1_000_000n * 10n ** 6n, high: 0n } }) },
];
const tx = await account.execute(calls);
await provider.waitForTransaction(tx.transaction_hash);
const pairId = hash.computePoseidonHashOnElements([shortString.encodeShortString('NoirStark.pair'), base, quote]);
console.log(`pair registered ${pairId} · pool funded · tx ${tx.transaction_hash}`);

const out = { network, nodeUrl: cfg.nodeUrl, deployer: account.address, operator: operatorAddr, classes, contracts: { base, quote, oracle, pool, anonymizer, settlement }, pair: { id: pairId, symbol: 'STRK/USDC', base, quote, baseDecimals: 18, quoteDecimals: 6, midX128: mid.toString() }, operatorKey: operator?.private_key ?? null, trader: trader ? { address: trader.address, privateKey: trader.private_key } : null, at: new Date().toISOString() };
mkdirSync(`${ROOT}deployments`, { recursive: true });
writeFileSync(`${ROOT}deployments/${network}.json`, JSON.stringify(out, null, 2));
console.log(`wrote deployments/${network}.json`);
