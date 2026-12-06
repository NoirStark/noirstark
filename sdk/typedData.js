// NoirStark · SNIP-12 (revision 1) typed data for a trading intent.
// The Cairo side (contracts/src/hashing.cairo) must produce the same message hash.
export const DOMAIN_NAME = 'NoirStark';
export const DOMAIN_VERSION = '1';

export const INTENT_TYPES = {
  StarknetDomain: [
    { name: 'name', type: 'shortstring' },
    { name: 'version', type: 'shortstring' },
    { name: 'chainId', type: 'shortstring' },
    { name: 'revision', type: 'shortstring' },
  ],
  Intent: [
    { name: 'trader', type: 'ContractAddress' },
    { name: 'pair', type: 'felt' },
    { name: 'side', type: 'u128' },
    { name: 'maxSize', type: 'u256' },
    { name: 'limitPxX128', type: 'u256' },
    { name: 'expiry', type: 'timestamp' },
    { name: 'nonce', type: 'felt' },
  ],
};

export const SIDE = { BUY: 0, SELL: 1 };

/** Build the typed data a wallet signs (`account.signMessage(typedData)`). */
export function intentTypedData(intent, chainId) {
  return {
    types: INTENT_TYPES,
    primaryType: 'Intent',
    domain: { name: DOMAIN_NAME, version: DOMAIN_VERSION, chainId, revision: '1' },
    message: {
      trader: intent.trader,
      pair: intent.pair,
      side: String(intent.side),
      maxSize: u256Parts(intent.maxSize),
      limitPxX128: u256Parts(intent.limitPxX128),
      expiry: String(intent.expiry),
      nonce: intent.nonce,
    },
  };
}

export const X128 = 1n << 128n;

/** SNIP-12 encodes u256 as the struct {low, high}. */
export function u256Parts(v) {
  const b = BigInt(v);
  return { low: (b & (X128 - 1n)).toString(), high: (b >> 128n).toString() };
}

/** decimal price (quote per base) → Q128.128 BigInt, accounting for token decimals. */
export function priceToX128(price, baseDecimals, quoteDecimals) {
  // price is a decimal string like "0.0642"; we keep 18 digits of precision.
  const [ip, fp = ''] = String(price).split('.');
  const scaled = BigInt(ip + fp.padEnd(18, '0').slice(0, 18)); // price * 1e18
  const shift = BigInt(quoteDecimals) - BigInt(baseDecimals);
  let num = scaled * X128;
  let den = 10n ** 18n;
  if (shift >= 0n) num *= 10n ** shift; else den *= 10n ** -shift;
  return num / den;
}

export function x128ToPrice(px, baseDecimals, quoteDecimals, digits = 8) {
  const shift = BigInt(baseDecimals) - BigInt(quoteDecimals);
  let num = BigInt(px) * 10n ** 18n;
  let den = X128;
  if (shift >= 0n) num *= 10n ** shift; else den *= 10n ** -shift;
  const d = BigInt(digits);
  // round half up at `digits` decimals
  const v = (num / den + 5n * 10n ** (17n - d)) / 10n ** (18n - d); // price * 10^digits
  const s = v.toString().padStart(digits + 1, '0');
  return digits === 0 ? s : s.slice(0, -digits) + '.' + s.slice(-digits);
}

export function quoteAmount(size, priceX128) {
  return (BigInt(size) * BigInt(priceX128)) >> 128n;
}
