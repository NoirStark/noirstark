// NoirStark · settlement. Builds the settle_batch call and, when an operator key is
// configured, sends it and keeps nothing on disk. Without one it runs dry: the batch
// JSON is written to data/ so it can be replayed with sncast / starkli.
import { mkdirSync, writeFileSync } from 'node:fs';
import { Account, RpcProvider } from 'starknet';
import { encodeSettleBatch } from '../../sdk/calldata.js';
import { encodeSettleSealedBatch } from '../../sdk/sealed.js';

export function buildSettleCall(settlementAddress, batchId, fills, mode = 'strk20') {
  const calldata = mode === 'strk20' ? encodeSettleSealedBatch(batchId, fills) : encodeSettleBatch(batchId, fills);
  return { contractAddress: settlementAddress, entrypoint: 'settle_batch', calldata };
}

export async function settle({ batchId, fills, mode = 'strk20', env = process.env, dataDir = new URL('../data/', import.meta.url) }) {
  const call = buildSettleCall(env.SETTLEMENT_ADDRESS ?? '0x0', batchId, fills, mode);
  if (!env.OPERATOR_PRIVATE_KEY || !env.OPERATOR_ADDRESS || !env.SETTLEMENT_ADDRESS) {
    // dry run only: the call is kept so it can be replayed by hand. On chain, nothing is written.
    mkdirSync(dataDir, { recursive: true });
    const file = new URL(`batch-${batchId.replace(/^0x/, '')}.json`, dataDir);
    writeFileSync(file, JSON.stringify({ batchId, fills: fills.map(publicView), call }, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
    return { mode: 'dry-run', file: file.pathname, calldataLen: call.calldata.length };
  }
  const provider = new RpcProvider({ nodeUrl: env.STARKNET_RPC });
  const account = new Account({ provider, address: env.OPERATOR_ADDRESS, signer: env.OPERATOR_PRIVATE_KEY });
  const tx = await account.execute(call);
  await provider.waitForTransaction(tx.transaction_hash);
  return { mode: 'onchain', txHash: tx.transaction_hash };
}

/** What a dry run is allowed to keep on disk next to the call: ids and sizes. */
function publicView(f) {
  return { buyId: f.buyId, sellId: f.sellId, size: f.size.toString(), priceX128: f.priceX128.toString(), pair: f.buy.pair };
}
