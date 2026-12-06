//! Fixed point helpers. Prices are Q128.128: `quote = base * px >> 128`.
use core::num::traits::WideMul;

const X128: u256 = 0x100000000000000000000000000000000; // 2^128

/// quote amount owed for `size` base units at `price_x128`. Rounds down.
pub fn quote_amount(size: u256, price_x128: u256) -> u256 {
    let wide = size.wide_mul(price_x128);
    // wide = limb3·2^384 + limb2·2^256 + limb1·2^128 + limb0; >>128 keeps limb1, limb2.
    assert(wide.limb3 == 0, 'NOIR: quote overflow');
    u256 { low: wide.limb1, high: wide.limb2 }
}

/// true when |px - mid| ≤ mid · bps / 10_000.
pub fn within_band(px: u256, mid: u256, bps: u16) -> bool {
    if mid == 0 {
        return false;
    }
    let diff = if px > mid {
        px - mid
    } else {
        mid - px
    };
    let bps256: u256 = bps.into();
    let lhs = diff.wide_mul(10_000_u256);
    let rhs = mid.wide_mul(bps256);
    // compare u512 limb by limb, most significant first
    if lhs.limb3 != rhs.limb3 {
        return lhs.limb3 < rhs.limb3;
    }
    if lhs.limb2 != rhs.limb2 {
        return lhs.limb2 < rhs.limb2;
    }
    if lhs.limb1 != rhs.limb1 {
        return lhs.limb1 < rhs.limb1;
    }
    lhs.limb0 <= rhs.limb0
}

/// fee = amount · bps / 10_000, rounds down.
pub fn fee_amount(amount: u256, bps: u16) -> u256 {
    if bps == 0 {
        return 0;
    }
    let bps256: u256 = bps.into();
    let wide = amount.wide_mul(bps256);
    assert(wide.limb2 == 0 && wide.limb3 == 0, 'NOIR: fee overflow');
    let prod = u256 { low: wide.limb0, high: wide.limb1 };
    prod / 10_000_u256
}

pub fn x128() -> u256 {
    X128
}
