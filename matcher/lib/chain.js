// Chain identity comes from the RPC, not from a constant. The matcher asks the node it settles
// through for starknet_chainId at startup, refuses to run if the pairs file was written for
// another chain, and serves the answer in /v1/pubkey. The same code runs against mainnet,
// Sepolia, a devnet or any future Starknet network, Starknet L1 included: point STARKNET_RPC
// at it and the chain id follows.
import { shortString } from 'starknet';

/** 0x-hex chain id from a Starknet JSON-RPC node (starknet_chainId). */
export async function rpcChainId(url, { fetchImpl = fetch } = {}) {
  const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'starknet_chainId', params: [] }) });
  const j = await r.json();
  if (!j.result) throw new Error(`starknet_chainId failed: ${JSON.stringify(j.error ?? j)}`);
  return '0x' + BigInt(j.result).toString(16);
}

/** The short string behind a chain id ('SN_MAIN', 'SN_SEPOLIA', …); the hex itself if it does not decode. */
export function chainName(hex) {
  try { return shortString.decodeShortString(hex); } catch { return String(hex); }
}

/** Chain id a deployment or pairs file declares. Known names map, anything else is taken as the chain's own short string. */
export function chainIdOf(network) {
  const name = { mainnet: 'SN_MAIN', sepolia: 'SN_SEPOLIA', devnet: 'SN_SEPOLIA' }[network] ?? network ?? 'SN_MAIN';
  return '0x' + BigInt(shortString.encodeShortString(name)).toString(16);
}
