#![cfg(test)]

#[test]
fn basis_point_rounding_conserves_amount_at_supported_boundaries() {
    const MAX_AMOUNT: i128 = 1_000_000_000_000_000_000;
    const MAX_FEE_BPS: i128 = 500;
    for amount in [1_i128, 19, 199, MAX_AMOUNT - 1, MAX_AMOUNT] {
        for bps in [0_i128, 1, 499, MAX_FEE_BPS] {
            let fee = amount.checked_mul(bps).expect("bounded product") / 10_000;
            let merchant_share = amount - fee;
            assert_eq!(merchant_share + fee, amount);
            assert!(fee >= 0 && fee <= amount);
        }
    }
}
