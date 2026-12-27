import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rpcChainId, chainName, chainIdOf } from '../lib/chain.js';

test('chain ids round-trip through names and unknown networks are taken literally', () => {
  assert.equal(chainIdOf('mainnet'), '0x534e5f4d41494e');
  assert.equal(chainIdOf('sepolia'), '0x534e5f5345504f4c4941');
  assert.equal(chainIdOf('devnet'), chainIdOf('sepolia'));
  assert.equal(chainName(chainIdOf('mainnet')), 'SN_MAIN');
  assert.equal(chainName(chainIdOf('SN_L1_TEST')), 'SN_L1_TEST');
});
test('the chain id is read from the node, normalised, and a failure is loud', async () => {
  const fetchImpl = async () => ({ json: async () => ({ jsonrpc: '2.0', id: 1, result: '0x0534e5f4d41494e' }) });
  assert.equal(await rpcChainId('http://x', { fetchImpl }), '0x534e5f4d41494e');
  const bad = async () => ({ json: async () => ({ error: { code: -32601, message: 'nope' } }) });
  await assert.rejects(rpcChainId('http://x', { fetchImpl: bad }), /starknet_chainId failed/);
});
