use noirstark::math::{fee_amount, quote_amount, within_band, x128};

#[test]
fn quote_amount_at_par() {
    // price 1.0 → quote == size
    assert_eq!(quote_amount(1_000_000, x128()), 1_000_000);
}

#[test]
fn quote_amount_half() {
    let half = x128() / 2;
    assert_eq!(quote_amount(1_000_000, half), 500_000);
}

#[test]
fn quote_amount_rounds_down() {
    let third = x128() / 3;
    assert_eq!(quote_amount(10, third), 3);
}

#[test]
fn band_accepts_inside() {
    let mid = x128();
    let px = mid + mid / 1000; // +10 bps
    assert!(within_band(px, mid, 50));
    assert!(within_band(mid - mid / 1000, mid, 50));
    assert!(within_band(mid, mid, 0));
}

#[test]
fn band_rejects_outside() {
    let mid = x128();
    let px = mid + mid / 100; // +100 bps
    assert!(!within_band(px, mid, 50));
    assert!(!within_band(px, 0, 50));
}

#[test]
fn fee_math() {
    assert_eq!(fee_amount(1_000_000, 10), 1_000);
    assert_eq!(fee_amount(1_000_000, 0), 0);
    assert_eq!(fee_amount(999, 10), 0);
}
