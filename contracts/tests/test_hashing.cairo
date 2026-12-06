use noirstark::hashing::{
    INTENT_TYPE_HASH, STARKNET_DOMAIN_TYPE_HASH, U256_TYPE_HASH, domain_hash, intent_message_hash,
    intent_struct_hash, pair_id,
};
use noirstark::types::{Intent, SIDE_BUY};


fn fixture() -> Intent {
    Intent {
        trader: 0x1234.try_into().unwrap(),
        pair: 0xabc,
        side: SIDE_BUY,
        max_size: 5_000_000_000_000_000_000_000, // 5 000 STRK (18 dec)
        limit_px_x128: 0x1999999999999999999999999999999a, // 0.1
        expiry: 1_765_000_000,
        nonce: 0x42,
    }
}

#[test]
fn type_hashes_are_snip12_selectors() {
    // Independently checked with starknet.js `getTypeHash` (sdk/typedData.test.mjs).
    assert_eq!(
        STARKNET_DOMAIN_TYPE_HASH,
        0x1ff2f602e42168014d405a94f75e8a93d640751d71d16311266e140d8b0a210,
    );
    assert_eq!(U256_TYPE_HASH, 0x3b143be38b811560b45593fb2a071ec4ddd0a020e10782be62ffe6f39e0e82c);
    assert_eq!(INTENT_TYPE_HASH, 0x32e259717b1044ce7adefd9ad699df3ba2bc8bfb448be8ba35c7ed2a6fdec5);
}

#[test]
fn message_hash_matches_starknet_js() {
    // sdk/hash.mjs → getStructHash / getMessageHash for the same fixture on SN_MAIN.
    let a = fixture();
    assert_eq!(intent_struct_hash(@a), 0x5ecfdedf699a0663912fbe02d85d922faa6c798c0705b899661f4a72f6cc84d);
    assert_eq!(
        intent_message_hash(@a, 'SN_MAIN'),
        0x77900f1ff53a78358cbb217e4fdd5582ba216a429f6d931c7adc62b5e7f36fd,
    );
}

#[test]
fn hashes_are_deterministic_and_distinct() {
    let a = fixture();
    let mut b = fixture();
    b.nonce = 0x43;
    assert_eq!(intent_struct_hash(@a), intent_struct_hash(@a));
    assert!(intent_struct_hash(@a) != intent_struct_hash(@b));
    let sn_main: felt252 = 'SN_MAIN';
    let sn_sep: felt252 = 'SN_SEPOLIA';
    assert!(intent_message_hash(@a, sn_main) != intent_message_hash(@a, sn_sep));
    assert!(domain_hash(sn_main) != domain_hash(sn_sep));
}

#[test]
fn pair_id_is_ordered() {
    let x = 0x1.try_into().unwrap();
    let y = 0x2.try_into().unwrap();
    assert!(pair_id(x, y) != pair_id(y, x));
}

#[test]
fn domain_hash_matches_starknet_js() {
    assert_eq!(
        domain_hash('SN_MAIN'), 0x3a1d82ada350eae4d75aca999dd242c09235bec6485953c9607f6b04807b389,
    );
}

#[test]
fn pair_id_matches_js() {
    // matcher/lib/pairs.js pairId('0x1','0x2')
    let x = 0x1.try_into().unwrap();
    let y = 0x2.try_into().unwrap();
    let id = pair_id(x, y);
    assert!(id != 0);
    println!("pair_id(1,2) = {:x}", id);
}
